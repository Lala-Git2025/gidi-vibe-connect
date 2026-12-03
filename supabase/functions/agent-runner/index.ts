// agent-runner — single entry point for every Claude-as-admin invocation.
//
// Request body:
//   { agent_name: string, input: object, triggered_by?: "cron"|"webhook" }
//
// Callers (verify_jwt is off so pg_net and webhooks can reach it, so the
// function checks for itself, before anything else runs):
//   - pg_cron / pg_net:   x-cron-secret: <TRAFFIC_CRON_SECRET>
//   - Database Webhooks:  apikey: <a secret key> (new sb_secret_ keys), or
//                         Authorization: Bearer <legacy service-role key>
//   - an admin, by hand:  Authorization: Bearer <their access token>, and the
//                         profile's role must be Admin or Super Admin
// Anyone else gets 401. Without this, any stranger could spend the Anthropic
// budget and hand an agent whatever "input" they liked (audit SEC-11).
//
// Required Supabase secrets:
//   SUPABASE_URL, ANTHROPIC_API_KEY; the secret key comes from _shared/keys.ts
//
// Flow:
//   1. Check global kill switch + per-agent enable flag
//   2. Check 24h cost cap
//   3. Insert agent_runs row (status=running)
//   4. Loop: messages.create → execute tools → feed results back → repeat
//   5. Update agent_runs row with final status, cost, duration, transcript

import Anthropic from 'npm:@anthropic-ai/sdk@0.39.0';
import { getAgent } from '../_shared/agents.ts';
import {
  adminClient,
  executeTool,
  getToolDefinitions,
  type ToolName,
} from '../_shared/tools.ts';
import { calcCostUsd } from '../_shared/cost.ts';
import { acceptedSecretKeys } from '../_shared/keys.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

type FlagRow = { enabled: boolean; value: Record<string, unknown> };

async function readFlag(supabase: ReturnType<typeof adminClient>, key: string): Promise<FlagRow | null> {
  const { data } = await supabase
    .from('feature_flags')
    .select('enabled, value')
    .eq('key', key)
    .maybeSingle();
  return (data as FlagRow | null) ?? null;
}

/** Compare secrets without an early exit that leaks how much matched. */
function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

type Caller = 'cron' | 'service' | 'admin';

async function authorize(req: Request, supabase: ReturnType<typeof adminClient>): Promise<Caller | null> {
  const env = (name: string) => Deno.env.get(name)?.trim().replace(/^["']|["']$/g, '') ?? '';

  const cronSecret = env('TRAFFIC_CRON_SECRET');
  if (sameSecret(req.headers.get('x-cron-secret')?.trim() ?? '', cronSecret)) return 'cron';

  const auth = req.headers.get('authorization') ?? '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  // sb_secret_ keys are not JWTs, so a webhook sends them as `apikey`; the
  // legacy service_role key arrives as a Bearer token.
  const apikey = req.headers.get('apikey')?.trim() ?? '';
  const secrets = acceptedSecretKeys();
  if (secrets.some((k) => sameSecret(apikey, k) || sameSecret(token, k))) return 'service';
  if (!token) return null;

  // Otherwise it must be a signed-in admin's access token.
  const { data: userData, error: userErr } = await supabase.auth.getUser(token);
  if (userErr || !userData?.user) return null;
  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  return profile?.role === 'Admin' || profile?.role === 'Super Admin' ? 'admin' : null;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  let supabase;
  try {
    supabase = adminClient();
  } catch (err) {
    return json({ error: String(err) }, 500);
  }

  const caller = await authorize(req, supabase);
  if (!caller) return json({ error: 'unauthorized' }, 401);

  let body: { agent_name?: string; input?: unknown; triggered_by?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: 'Invalid JSON body' }, 400);
  }

  const agentName = body.agent_name;
  const input = (body.input ?? {}) as Record<string, unknown>;
  // Recorded on agent_runs, so it comes from who actually called, not from
  // the body alone: only machine callers may label themselves.
  const triggeredBy =
    caller === 'admin' ? 'admin' : body.triggered_by === 'cron' ? 'cron' : 'webhook';

  if (!agentName) return json({ error: 'agent_name is required' }, 400);

  const agent = getAgent(agentName);
  if (!agent) return json({ error: `Unknown agent: ${agentName}` }, 404);

  const anthropicKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!anthropicKey) return json({ error: 'ANTHROPIC_API_KEY not set' }, 500);

  // ── 1. Kill switches ───────────────────────────────────────────────────
  const master = await readFlag(supabase, 'agents.master_enabled');
  if (!master?.enabled) {
    return json({ error: 'Agents disabled (agents.master_enabled=false)' }, 503);
  }
  const agentFlag = await readFlag(supabase, agent.feature_flag_key);
  if (!agentFlag?.enabled) {
    return json({ error: `Agent disabled (${agent.feature_flag_key}=false)` }, 503);
  }

  // ── 2. 24h cost cap ────────────────────────────────────────────────────
  const costFlag = await readFlag(supabase, 'agents.daily_cost_cap_usd');
  if (costFlag?.enabled) {
    const cap = Number((costFlag.value as { cap?: number }).cap ?? 5);
    const { data: costData } = await supabase.rpc('agent_cost_last_24h');
    const spent = Number(costData ?? 0);
    if (spent >= cap) {
      return json({ error: `Daily cost cap reached: $${spent.toFixed(2)} of $${cap.toFixed(2)}` }, 429);
    }
  }

  // ── 3. Open agent_runs row ─────────────────────────────────────────────
  const startedAt = Date.now();
  const { data: runRow, error: insErr } = await supabase
    .from('agent_runs')
    .insert({
      agent_name: agent.name,
      triggered_by: triggeredBy,
      input,
      status: 'running',
    })
    .select('id')
    .single();
  if (insErr || !runRow) return json({ error: `Could not open run row: ${insErr?.message}` }, 500);
  const runId: string = runRow.id;

  // ── 4. Claude loop ─────────────────────────────────────────────────────
  const client = new Anthropic({ apiKey: anthropicKey });
  const tools = getToolDefinitions(agent.allowed_tools);

  // deno-lint-ignore no-explicit-any
  const messages: any[] = [{ role: 'user', content: JSON.stringify(input) }];
  // deno-lint-ignore no-explicit-any
  const toolCallLog: any[] = [];
  let totalCost = 0;
  let finalOutput: unknown = null;
  let status: 'succeeded' | 'failed' = 'succeeded';
  let errorMsg: string | null = null;

  try {
    for (let iter = 0; iter < agent.max_tool_iterations; iter++) {
      const resp = await client.messages.create({
        model: agent.model,
        max_tokens: 4096,
        // Cache the static system prompt + tool definitions.
        system: [
          {
            type: 'text',
            text: agent.system_prompt,
            cache_control: { type: 'ephemeral' },
          },
        ],
        tools: tools as unknown as Anthropic.Tool[],
        messages,
      });

      totalCost += calcCostUsd(agent.model, resp.usage);

      if (resp.stop_reason === 'end_turn' || resp.stop_reason === 'max_tokens') {
        finalOutput = resp.content;
        break;
      }

      if (resp.stop_reason === 'tool_use') {
        // Append assistant turn verbatim (preserves tool_use blocks).
        messages.push({ role: 'assistant', content: resp.content });

        const toolUses = resp.content.filter(
          (b): b is Anthropic.ToolUseBlock => b.type === 'tool_use',
        );
        const toolResults = [];
        for (const tu of toolUses) {
          const result = await executeTool(
            tu.name,
            tu.input as Record<string, unknown>,
            { runId, agentName: agent.name, supabase },
            agent.allowed_tools as readonly ToolName[],
          );
          toolCallLog.push({ name: tu.name, input: tu.input, result });
          toolResults.push({
            type: 'tool_result' as const,
            tool_use_id: tu.id,
            content: JSON.stringify(result),
            is_error: !result.ok,
          });
        }
        messages.push({ role: 'user', content: toolResults });
        continue;
      }

      // Unknown stop reason — bail.
      errorMsg = `Unexpected stop_reason: ${resp.stop_reason}`;
      status = 'failed';
      finalOutput = resp.content;
      break;
    }

    if (status === 'succeeded' && finalOutput === null) {
      errorMsg = `Hit max_tool_iterations (${agent.max_tool_iterations}) without end_turn`;
      status = 'failed';
    }
  } catch (err) {
    status = 'failed';
    errorMsg = err instanceof Error ? err.message : String(err);
  }

  // ── 5. Close the run row ───────────────────────────────────────────────
  await supabase
    .from('agent_runs')
    .update({
      status,
      output: finalOutput,
      tool_calls: toolCallLog,
      error: errorMsg,
      cost_usd: totalCost,
      duration_ms: Date.now() - startedAt,
      completed_at: new Date().toISOString(),
    })
    .eq('id', runId);

  return json({
    run_id: runId,
    status,
    error: errorMsg,
    cost_usd: totalCost,
    iterations: toolCallLog.length,
    output: finalOutput,
  });
});
