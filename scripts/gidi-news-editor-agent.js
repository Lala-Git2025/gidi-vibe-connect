#!/usr/bin/env node
/**
 * Gidi Connect — news editor agent (Gemini), run by hand.
 *
 * The news-ingest edge function briefs stories as they arrive, a dozen per
 * 30-minute run. This script is for a backlog that is larger than that: after
 * the function has been down, or when the sources are first switched on. It
 * works through unbriefed rows newest first and, for each:
 *
 *   1. Marks cross-source duplicates so one story appears once.
 *   2. Fetches the article page for its text (the table holds a snippet).
 *   3. Asks Gemini for a Gidi headline, a 3-5 sentence brief, a category, a
 *      relevance score and tags, and writes them back. The publisher is
 *      credited on the brief; this is a briefing, not a rewrite.
 *
 * The prompt, schema, duplicate key, page reader and the columns written all
 * come from supabase/functions/_shared/gidi-news.js, the same code the edge
 * function runs, so a story briefed here reads like one briefed there.
 *
 * Usage:
 *   node scripts/gidi-news-editor-agent.js            # brief up to 60 rows
 *   node scripts/gidi-news-editor-agent.js --dry-run  # print, write nothing
 *   NEWS_EDITOR_BATCH=5 node scripts/gidi-news-editor-agent.js
 *
 * Env: GEMINI_API_KEY, VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 * Optional: NEWS_EDITOR_BATCH (60), NEWS_EDITOR_LOOKBACK_HOURS (72), GEMINI_MODEL
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import {
  DEFAULT_MODEL,
  HTTP_HEADERS,
  RETRYABLE,
  articleFromHtml,
  briefUpdate,
  dedupeKey,
  sourceFor,
  writeBrief,
} from '../supabase/functions/_shared/gidi-news.js';

dotenv.config();

const SUPABASE_URL   = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY    = process.env.SUPABASE_SERVICE_ROLE_KEY;
const GEMINI_KEY     = process.env.GEMINI_API_KEY;
const GEMINI_MODEL   = process.env.GEMINI_MODEL || DEFAULT_MODEL;
const BATCH          = Number(process.env.NEWS_EDITOR_BATCH || 60);
const LOOKBACK_HOURS = Number(process.env.NEWS_EDITOR_LOOKBACK_HOURS || 72);
const DRY_RUN        = process.argv.includes('--dry-run');

/** ~13 requests a minute, under the free tier's 15. */
const PACE_MS = 4500;

for (const [name, val] of Object.entries({ GEMINI_API_KEY: GEMINI_KEY, VITE_SUPABASE_URL: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY })) {
  if (!val) { console.error(`Missing env: ${name}`); process.exit(1); }
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Up to four attempts with exponential backoff (4s, 12s, 36s) on a transient
 * failure. Gemini once answered 503 "high demand" 17 times in one run; giving
 * up on the first one let the backlog grow faster than it drained.
 */
async function briefWithRetry(input, label) {
  const MAX_ATTEMPTS = 4;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await writeBrief(input, { apiKey: GEMINI_KEY, model: GEMINI_MODEL, timeoutMs: 60_000 });
    } catch (err) {
      if (!RETRYABLE.has(err.status) || attempt === MAX_ATTEMPTS) {
        console.log(`  !  ${label}\n       ${err.message}`);
        return null;
      }
      const backoff = 4000 * Math.pow(3, attempt - 1);
      console.log(`       ${err.status}: retrying in ${Math.round(backoff / 1000)}s (attempt ${attempt + 1}/${MAX_ATTEMPTS})`);
      await sleep(backoff);
    }
  }
  return null;
}

async function fetchPage(url) {
  try {
    const res = await fetch(url, { headers: HTTP_HEADERS, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return { body: null, ogImage: null };
    return articleFromHtml(await res.text());
  } catch {
    return { body: null, ogImage: null };
  }
}

async function main() {
  const since = new Date(Date.now() - LOOKBACK_HOURS * 3600_000).toISOString();
  const { data: rows, error } = await supabase
    .from('news')
    .select('id, title, summary, external_url, featured_image_url, source, publish_date')
    .is('curated_at', null)
    .eq('is_active', true)
    .not('external_url', 'is', null)
    .gte('publish_date', since)
    .order('publish_date', { ascending: false })
    .limit(BATCH);
  if (error) throw error;

  if (!rows.length) {
    console.log('Nothing to curate.');
    return;
  }
  console.log(`${DRY_RUN ? 'DRY RUN' : 'CURATING'}: ${rows.length} row(s), lookback ${LOOKBACK_HOURS}h\n`);

  const stats = { briefed: 0, duplicates: 0, bodyMissing: 0, failed: 0 };
  const seenKeys = new Map();

  for (const row of rows) {
    const key = dedupeKey(row.title);
    const label = `${row.title.slice(0, 70)}${row.title.length > 70 ? '…' : ''}`;

    let keeper = seenKeys.get(key) || null;
    if (!keeper && key) {
      const { data: prior } = await supabase
        .from('news')
        .select('id')
        .eq('dedupe_key', key)
        .is('duplicate_of', null)
        .not('curated_at', 'is', null)
        .neq('id', row.id)
        .limit(1);
      keeper = prior?.[0]?.id || null;
    }
    if (keeper) {
      stats.duplicates++;
      console.log(`  =  ${label}\n       duplicate of ${keeper}`);
      if (!DRY_RUN) {
        await supabase.from('news').update({
          dedupe_key: key, duplicate_of: keeper, is_active: false, curated_at: new Date().toISOString(),
        }).eq('id', row.id);
      }
      continue;
    }
    if (key) seenKeys.set(key, row.id);

    const { body, ogImage } = await fetchPage(row.external_url);
    if (!body) stats.bodyMissing++;

    const out = await briefWithRetry(
      { title: row.title, snippet: row.summary || '', body: body || '', source: sourceFor(row) },
      label,
    );
    if (!out) {
      stats.failed++;
      await sleep(PACE_MS);
      continue;
    }

    const update = briefUpdate(out, { model: GEMINI_MODEL, bodyFetched: Boolean(body), dedupeKey: key, source: sourceFor(row) });
    if (!row.featured_image_url && ogImage) update.featured_image_url = ogImage;
    stats.briefed++;
    console.log(`  ✓  ${label}\n       → "${update.gidi_headline}"  [${update.gidi_category} · ${update.relevance}${body ? '' : ' · from snippet'}]`);

    if (!DRY_RUN) {
      const { error: upErr } = await supabase.from('news').update(update).eq('id', row.id);
      if (upErr) { stats.failed++; console.log(`       WRITE FAILED: ${upErr.message}`); }
    }
    await sleep(PACE_MS);
  }

  console.log(`\n${'─'.repeat(60)}`);
  console.log(`briefed      ${stats.briefed}`);
  console.log(`duplicates   ${stats.duplicates}`);
  console.log(`no body      ${stats.bodyMissing}  (briefed from title + snippet)`);
  console.log(`failed       ${stats.failed}`);
  if (DRY_RUN) console.log('\nDry run: nothing written.');
}

main().catch((err) => { console.error(err); process.exit(1); });
