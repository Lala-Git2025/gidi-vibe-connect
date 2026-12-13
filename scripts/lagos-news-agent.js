#!/usr/bin/env node

/**
 * Gidi News: collect stories by hand. The manual twin of the news-ingest edge
 * function, which pg_cron runs every 30 minutes; use this when that function
 * is down or to see what the sources are offering right now.
 *
 * It reads the same feeds and Pulse pages, applies the same Lagos filter and
 * writes the same rows, because all of that lives in
 * supabase/functions/_shared/gidi-news.js. It does not write briefs; run
 * scripts/gidi-news-editor-agent.js afterwards for that.
 *
 * This file used to scrape 14 sites' HTML with a desktop-Chrome User-Agent
 * and retry refusals through a headless browser with a stealth plugin. Only 5
 * of those sites still produced stories, and a site that refuses an honest
 * bot has answered. See the header of _shared/gidi-news.js.
 *
 * Usage:
 *   node scripts/lagos-news-agent.js            # dry run: what would be inserted
 *   node scripts/lagos-news-agent.js --write    # insert
 *
 * Env (from .env): VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import {
  FEEDS,
  LISTINGS,
  HTTP_HEADERS,
  parseFeed,
  parsePulseListing,
  selectItems,
  toNewsRow,
} from '../supabase/functions/_shared/gidi-news.js';

dotenv.config();

const WRITE = process.argv.includes('--write');
const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const fetchText = async (url) => {
  const res = await fetch(url, { headers: HTTP_HEADERS, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
};

async function main() {
  if (WRITE && (!SUPABASE_URL || !SERVICE_KEY)) {
    console.error('Missing env: VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed to write.');
    process.exit(1);
  }

  const sources = [
    ...FEEDS.map((source) => ({ source, parse: parseFeed })),
    ...LISTINGS.map((source) => ({ source, parse: parsePulseListing })),
  ];

  const rowsByUrl = new Map();
  for (const { source, parse } of sources) {
    try {
      const items = parse(await fetchText(source.url));
      const kept = selectItems(items, source);
      console.log(`${source.name.padEnd(18)} ${String(items.length).padStart(3)} found  ${String(kept.length).padStart(3)} kept   ${source.url}`);
      for (const item of kept) if (!rowsByUrl.has(item.url)) rowsByUrl.set(item.url, toNewsRow(item, source));
    } catch (err) {
      console.log(`${source.name.padEnd(18)} FAILED ${err.message}   ${source.url}`);
    }
  }

  const rows = [...rowsByUrl.values()];
  console.log(`\n${rows.length} stories offered.`);

  if (!WRITE) {
    for (const r of rows.slice(0, 15)) console.log(`  ${r.publish_date.slice(0, 16)}  ${r.source.padEnd(16)}  ${r.title.slice(0, 80)}`);
    console.log('\nDry run: nothing written. Re-run with --write to insert.');
    return;
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  // The unique index on external_url makes this skip what is already held,
  // so the count is new stories, not stories offered.
  const { data, error } = await supabase
    .from('news')
    .upsert(rows, { onConflict: 'external_url', ignoreDuplicates: true })
    .select('id');
  if (error) {
    console.error(`Insert failed: ${error.message}`);
    process.exit(1);
  }
  console.log(`${data?.length ?? 0} new stories written.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
