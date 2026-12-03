// The project's API keys, as the Edge Functions environment provides them.
//
// Supabase is retiring the JWT-based `anon` and `service_role` keys: they stop
// working at the end of 2026, and this project's service_role key leaked
// (audit SEC-01). Their replacements reach every function as two JSON
// objects keyed by the name the key has in Settings > API Keys:
//
//   SUPABASE_PUBLISHABLE_KEYS  {"default": "sb_publishable_..."}
//   SUPABASE_SECRET_KEYS       {"default": "sb_secret_...", "github-actions": ...}
//
// While the legacy keys are still switched on, both sets exist, so each
// reader prefers the new key and falls back to the legacy one. That makes
// this safe to deploy before, during and after the switch.
//
// Functions use the key named `default`. Other secret keys (one per backend,
// such as `github-actions` and `this-mac`) exist so a leak forces replacing
// only that one; they are accepted from callers but never used here.
//
// Deno only (reads Deno.env). The runtime-agnostic modules in this folder
// (lagos-corridors.js, lagos-traffic.js) must not import it.

const clean = (v: string | undefined): string | undefined =>
  v?.trim().replace(/^["']|["']$/g, '') || undefined;

/** Parse a SUPABASE_*_KEYS variable into name -> key. Empty when absent. */
function keyMap(envName: string): Record<string, string> {
  const raw = clean(Deno.env.get(envName));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1] !== ''),
    );
  } catch {
    return {};
  }
}

/** Key with full access (bypasses RLS). Never send it to a client. */
export function secretKey(): string | undefined {
  return keyMap('SUPABASE_SECRET_KEYS')['default'] ?? clean(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
}

/** Low-privilege key, for a client that acts as the calling user. */
export function publishableKey(): string | undefined {
  return keyMap('SUPABASE_PUBLISHABLE_KEYS')['default'] ?? clean(Deno.env.get('SUPABASE_ANON_KEY'));
}

/**
 * Every key a trusted backend caller might present: each named secret key,
 * plus the legacy service_role key for as long as it is still switched on.
 */
export function acceptedSecretKeys(): string[] {
  const keys = Object.values(keyMap('SUPABASE_SECRET_KEYS'));
  const legacy = clean(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'));
  if (legacy) keys.push(legacy);
  return keys;
}
