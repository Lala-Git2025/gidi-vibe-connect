/**
 * news-ingest: Gidi News, driven by pg_cron every 30 minutes.
 *
 * ── Why this replaced the GitHub workflow ──────────────────────────────────
 *
 * news-agent.yml asked GitHub for a run every hour. Its last 30 scheduled
 * runs (to 2026-12-13) landed 7 to 16 hours apart, two or three a day, the
 * same free-tier throttling that moved both traffic jobs to pg_cron. Stories
 * arrived in lumps about half a day apart, so the app's 24-hour feed held 5
 * of them. pg_cron fires inside the database when it says it will.
 *
 * ── One run ─────────────────────────────────────────────────────────────────
 *
 *   1. Read every feed and Pulse listing in _shared/gidi-news.js, in parallel.
 *   2. Insert the new stories (the unique index on external_url skips any
 *      already held, so a re-run writes nothing twice).
 *   3. Brief up to EDITOR_BATCH unbriefed stories, newest first, inside the
 *      time budget. A story usually lands and is briefed in the same run; any
 *      left over are picked up 30 minutes later. Until then the app shows the
 *      publisher's snippet with "Gidi's brief is on its way".
 *
 * Parsing, the Lagos filter, the prompt and the row shapes all live in
 * _shared/gidi-news.js, shared with the Node scripts, so this function and a
 * manual run cannot treat the same story differently.
 *
 * ── Auth ────────────────────────────────────────────────────────────────────
 *
 * Deployed with --no-verify-jwt so pg_net can call it, and gated on the same
 * x-cron-secret as the traffic functions (TRAFFIC_CRON_SECRET, read from
 * Vault by the cron command). Anything without it gets 401 before a single
 * fetch or Gemini call.
 */

import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.56.0';
import { secretKey } from '../_shared/keys.ts';
import {
  FEEDS,
  LISTINGS,
  LOOKBACK_HOURS,
  HTTP_HEADERS,
  DEFAULT_MODEL,
  RETRYABLE,
  parseFeed,
  parsePulseListing,
  selectItems,
  toNewsRow,
  articleFromHtml,
  writeBrief,
  briefUpdate,
  dedupeKey,
  sourceFor,
} from '../_shared/gidi-news.js';

/** Briefs attempted per run. 48 runs a day × 12 is far above the ~100 new stories a day. */
const EDITOR_BATCH = 12;
/** No new brief is started after this much of the run has gone. pg_net waits 150 s. */
const TIME_BUDGET_MS = 100_000;
/** Between Gemini calls: the free tier is per minute as well as per day. */
const PACE_MS = 4_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const fetchText = async (url: string, timeoutMs = 15_000): Promise<string> => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: HTTP_HEADERS, signal: controller.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
};

type Item = ReturnType<typeof parseFeed>[number];
type Source = { name: string; url: string; scope: string; category: string };

serve(async (req: Request) => {
  const started = Date.now();
  const env = (name: string) => Deno.env.get(name)?.trim().replace(/^["']|["']$/g, '') || undefined;

  const expected = env('TRAFFIC_CRON_SECRET') ?? '';
  const presented = req.headers.get('x-cron-secret')?.trim() ?? '';
  if (!expected || presented !== expected) {
    return new Response(JSON.stringify({ error: 'unauthorized' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const geminiKey = env('GEMINI_API_KEY');
  const supabaseUrl = env('SUPABASE_URL');
  const serviceKey = secretKey();
  const model = env('GEMINI_MODEL') ?? DEFAULT_MODEL;
  const missing = [!supabaseUrl && 'SUPABASE_URL', !serviceKey && 'secret key'].filter(Boolean);
  if (missing.length) {
    return new Response(JSON.stringify({ error: `missing env: ${missing.join(', ')}` }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(supabaseUrl!, serviceKey!, { auth: { persistSession: false } });
  const failures: string[] = [];

  // ── 1. Collect ────────────────────────────────────────────────────────────
  const now = Date.now();
  const sources: Array<{ source: Source; kind: 'feed' | 'listing' }> = [
    ...FEEDS.map((source: Source) => ({ source, kind: 'feed' as const })),
    ...LISTINGS.map((source: Source) => ({ source, kind: 'listing' as const })),
  ];
  const settled = await Promise.allSettled(
    sources.map(async ({ source, kind }) => {
      const text = await fetchText(source.url);
      const items: Item[] = kind === 'feed' ? parseFeed(text) : parsePulseListing(text);
      return { source, found: items.length, kept: selectItems(items, source, now) as Item[] };
    }),
  );

  const perSource: Array<Record<string, unknown>> = [];
  const rowsByUrl = new Map<string, Record<string, unknown>>();
  const bodies = new Map<string, string>();
  settled.forEach((result, i) => {
    const { source } = sources[i];
    if (result.status === 'rejected') {
      // One source failing is a line in the report, not a failed run. A source
      // that fails every run is a source to replace; the report names it.
      perSource.push({ source: source.name, url: source.url, error: String(result.reason?.message ?? result.reason) });
      failures.push(`${source.url}: ${result.reason?.message ?? result.reason}`);
      return;
    }
    const { found, kept } = result.value;
    perSource.push({ source: source.name, url: source.url, found, kept: kept.length });
    for (const item of kept) {
      if (!item.url || rowsByUrl.has(item.url)) continue;
      rowsByUrl.set(item.url, toNewsRow(item, source));
      if (item.body) bodies.set(item.url, item.body);
    }
  });

  // ── 2. Insert ─────────────────────────────────────────────────────────────
  let inserted = 0;
  if (rowsByUrl.size > 0) {
    const { data, error } = await supabase
      .from('news')
      .upsert([...rowsByUrl.values()], { onConflict: 'external_url', ignoreDuplicates: true })
      .select('id');
    if (error) failures.push(`insert: ${error.message}`);
    else inserted = data?.length ?? 0;
  }

  // ── 3. Brief ──────────────────────────────────────────────────────────────
  const stats = { briefed: 0, duplicates: 0, from_snippet: 0, failed: 0, left_for_next_run: 0 };
  if (!geminiKey) {
    failures.push('GEMINI_API_KEY is not set: stories were saved but not briefed');
  } else {
    const since = new Date(now - LOOKBACK_HOURS * 3_600_000).toISOString();
    const { data: queue, error } = await supabase
      .from('news')
      .select('id, title, summary, external_url, featured_image_url, source, publish_date')
      .is('curated_at', null)
      .eq('is_active', true)
      .not('external_url', 'is', null)
      .gte('publish_date', since)
      .order('publish_date', { ascending: false })
      .limit(EDITOR_BATCH);
    if (error) failures.push(`editor queue: ${error.message}`);

    const seenKeys = new Map<string, string>();
    for (const [index, row] of (queue ?? []).entries()) {
      if (Date.now() - started > TIME_BUDGET_MS) {
        stats.left_for_next_run = (queue ?? []).length - index;
        break;
      }
      const key = dedupeKey(row.title);

      // Same story from another outlet, already briefed: keep one.
      let keeper = (key && seenKeys.get(key)) || null;
      if (!keeper && key) {
        const { data: prior } = await supabase
          .from('news')
          .select('id')
          .eq('dedupe_key', key)
          .is('duplicate_of', null)
          .not('curated_at', 'is', null)
          .neq('id', row.id)
          .limit(1);
        keeper = prior?.[0]?.id ?? null;
      }
      if (keeper) {
        stats.duplicates++;
        await supabase.from('news').update({
          dedupe_key: key, duplicate_of: keeper, is_active: false, curated_at: new Date().toISOString(),
        }).eq('id', row.id);
        continue;
      }
      if (key) seenKeys.set(key, row.id);

      // The feed's own full text when it had one; otherwise, or when the
      // story still has no picture, the article page.
      let body = bodies.get(row.external_url) ?? null;
      let ogImage: string | null = null;
      if (!body || !row.featured_image_url) {
        try {
          const page = articleFromHtml(await fetchText(row.external_url));
          body = body ?? page.body;
          ogImage = page.ogImage;
        } catch {
          // A page that will not load still gets a brief, from the headline and snippet.
        }
      }
      if (!body) stats.from_snippet++;

      let out: Record<string, unknown> | null = null;
      for (let attempt = 1; attempt <= 2 && !out; attempt++) {
        try {
          out = await writeBrief(
            { title: row.title, snippet: row.summary ?? '', body: body ?? '', source: sourceFor(row) },
            { apiKey: geminiKey, model },
          );
        } catch (err) {
          const status = (err as { status?: number }).status;
          if (attempt === 2 || !status || !RETRYABLE.has(status)) {
            failures.push(`brief "${row.title.slice(0, 50)}": ${(err as Error).message}`);
            break;
          }
          await sleep(6_000);
        }
      }
      if (!out) {
        stats.failed++;
        await sleep(PACE_MS);
        continue;
      }

      const update: Record<string, unknown> = briefUpdate(out, {
        model, bodyFetched: Boolean(body), dedupeKey: key, source: sourceFor(row),
      });
      if (!row.featured_image_url && ogImage) update.featured_image_url = ogImage;
      const { error: upErr } = await supabase.from('news').update(update).eq('id', row.id);
      if (upErr) {
        stats.failed++;
        failures.push(`write brief: ${upErr.message}`);
      } else {
        stats.briefed++;
      }
      await sleep(PACE_MS);
    }
  }

  const report = {
    model,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    offered: rowsByUrl.size,
    inserted,
    ...stats,
    sources: perSource,
    failures,
  };
  // 207 when something needs looking at but the run still did useful work.
  return new Response(JSON.stringify(report, null, 2), {
    status: failures.length === 0 ? 200 : 207,
    headers: { 'Content-Type': 'application/json' },
  });
});
