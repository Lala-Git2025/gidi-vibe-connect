/**
 * Gidi News: everything the news pipeline does that is not specific to a
 * runtime. Three consumers:
 *
 *   supabase/functions/news-ingest   Deno, run by pg_cron every 30 minutes
 *   scripts/lagos-news-agent.js      Node, the manual fallback for the above
 *   scripts/gidi-news-editor-agent.js Node, drains a briefing backlog by hand
 *
 * Same rule as lagos-corridors.js and lagos-traffic.js: plain ESM, `fetch`,
 * `URL` and `Date` only. No `require`, no `process`, no `node:` imports, no
 * Deno globals, and no HTML or XML parser import (neither cheerio nor
 * deno-dom resolves in the other runtime). Feeds and pages are read with the
 * regular expressions below, which is enough for the documents these sources
 * publish and costs almost no CPU inside an edge function.
 *
 * ── Where stories come from (2026-12-13) ────────────────────────────────────
 *
 * RSS and Atom feeds, not scraped article listings. A feed is what a
 * publisher provides for exactly this, it carries the real publish time, and
 * it does not break when the site is redesigned. The page scraper this
 * replaced had 14 sources configured and, in the week before, only 5 of them
 * produced a single story; BellaNaija, NotJustOK, Information Nigeria, 36NG,
 * Pulse's Lagos page and Instablog9ja all returned nothing, silently.
 *
 * Every request names itself (BOT_UA). The old scraper sent a desktop-Chrome
 * User-Agent and, on a 403, retried through a headless browser with a stealth
 * plugin. A site that refuses an honest bot has answered; these did, and are
 * left out rather than worked around (checked 2026-12-13, all 403 to BOT_UA):
 * Instablog9ja, The Guardian, Vanguard, TheCable, TechCabal.
 *
 * Pulse publishes no feed. Its entertainment and lifestyle pages list stories
 * with plain links, robots.txt allows them, and each link ends in its publish
 * time, so LISTINGS reads those two pages and nothing else on the site.
 */

export const BOT_UA = 'GidiConnectNewsBot/1.0 (+https://www.gidiconnect.com)';

export const HTTP_HEADERS = {
  'User-Agent': BOT_UA,
  Accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/html;q=0.8, */*;q=0.5',
  'Accept-Language': 'en-NG,en;q=0.9',
};

/**
 * `scope: 'all'` keeps every story; `scope: 'lagos'` keeps only stories whose
 * headline or summary names Lagos or a part of it (isLagosText), the same rule
 * the old scraper applied to its general-news sources. `category` is the
 * legacy coarse label stored on the row; the app shows the editor's
 * `gidi_category` once a story is briefed.
 */
export const FEEDS = [
  { name: 'Premium Times',    url: 'https://www.premiumtimesng.com/tag/lagos/feed', scope: 'all',   category: 'general' },
  { name: 'BellaNaija',       url: 'https://www.bellanaija.com/feed',             scope: 'all',   category: 'entertainment' },
  { name: 'NotJustOK',        url: 'https://notjustok.com/feed',                  scope: 'all',   category: 'entertainment' },
  { name: 'Linda Ikeji Blog', url: 'https://www.lindaikejisblog.com/feed',        scope: 'lagos', category: 'general' },
  { name: 'The Punch',        url: 'https://punchng.com/feed',                    scope: 'lagos', category: 'general' },
  { name: 'Legit.ng',         url: 'https://www.legit.ng/rss/all.rss',            scope: 'lagos', category: 'general' },
  { name: 'Info Nigeria',     url: 'https://www.informationng.com/feed',          scope: 'lagos', category: 'general' },
  { name: '36NG',             url: 'https://36ng.ng/feed',                        scope: 'lagos', category: 'general' },
  { name: 'Nairametrics',     url: 'https://nairametrics.com/feed',               scope: 'lagos', category: 'business' },
  { name: 'BusinessDay',      url: 'https://businessday.ng/feed',                 scope: 'lagos', category: 'business' },
];

export const LISTINGS = [
  { name: 'Pulse Nigeria', url: 'https://www.pulse.ng/entertainment', scope: 'all', category: 'entertainment' },
  { name: 'Pulse Nigeria', url: 'https://www.pulse.ng/lifestyle',     scope: 'all', category: 'lifestyle' },
];

/** Stories older than this are not inserted. Matches the app's longest window. */
export const LOOKBACK_HOURS = 72;
/** Newest stories taken from one source in one run. */
export const PER_SOURCE_CAP = 15;

// ── Text ────────────────────────────────────────────────────────────────────

const NAMED_ENTITIES = {
  '&quot;': '"', '&apos;': "'", '&lt;': '<', '&gt;': '>', '&nbsp;': ' ',
  '&rsquo;': '’', '&lsquo;': '‘', '&rdquo;': '”', '&ldquo;': '“',
  '&ndash;': '–', '&mdash;': '—', '&hellip;': '…', '&naira;': '₦',
};

const codePoint = (n) => {
  try { return String.fromCodePoint(n); } catch { return ''; }
};

/** Numeric and common named entities; `&amp;` last so "&amp;#8217;" is not decoded twice. */
export const decodeEntities = (s) =>
  String(s ?? '')
    .replace(/&#(\d+);/g, (_, n) => codePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
    .replace(/&[a-z]+;/gi, (m) => NAMED_ENTITIES[m.toLowerCase()] ?? m)
    .replace(/&amp;/g, '&');

const unwrapCdata = (s) => String(s ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');

/** Markup as markup: CDATA unwrapped, and entity-escaped HTML ("&lt;p&gt;") turned back into tags. */
const asHtml = (raw) => {
  const s = unwrapCdata(raw);
  return /&lt;[a-z/]/i.test(s) && !/<[a-z/]/i.test(s) ? decodeEntities(s) : s;
};

/** Plain text from a fragment of HTML or feed markup. */
export const textOf = (raw) =>
  decodeEntities(
    asHtml(raw)
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>|<\/p>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Feed boilerplate that is not part of the story: "Read More: <link>", WordPress's "The post … appeared first on …". */
const stripBoilerplate = (s) =>
  s
    .replace(/\s*Read More:?\s*https?:\/\/\S+\s*$/i, '')
    .replace(/\s*The post .{1,300}? appeared first on .{1,80}?\.?\s*$/i, '')
    .replace(/\s*\[(?:…|\.\.\.)\]\s*$/, '…')
    .trim();

/** A real story picture, not the publisher's logo or a stock placeholder. */
export const usableImage = (url) =>
  url && /^https?:\/\//i.test(url) && !/logo|placeholder|default[-_]?image|gravatar|avatar|blank\.(gif|png)/i.test(url)
    ? url
    : null;

// ── Lagos filter ────────────────────────────────────────────────────────────

// Lagos, its areas and the institutions only Lagos has. "VI" is left out: as
// a bare word it is a Roman numeral as often as it is Victoria Island.
const LAGOS_WORDS = [
  'lagos', 'lagosians?', 'eko', 'lekki', 'ikoyi', 'victoria island', 'oniru', 'ikeja', 'yaba', 'surulere',
  'ajah', 'festac', 'apapa', 'ikorodu', 'epe', 'badagry', 'agege', 'oshodi', 'mushin', 'maryland', 'gbagada',
  'magodo', 'ogudu', 'ilupeju', 'isolo', 'somolu', 'shomolu', 'bariga', 'obalende', 'isale eko', 'marina',
  'third mainland', 'eko atlantic', 'sanwo-?olu', 'lastma', 'lamata', 'lasg', 'lasepa', 'lagbus', 'brt',
];
const LAGOS_RE = new RegExp(`\\b(${LAGOS_WORDS.join('|')})\\b`, 'i');

export const isLagosText = (text) => LAGOS_RE.test(String(text ?? ''));

// ── URLs and dates ──────────────────────────────────────────────────────────

/**
 * The URL a story is stored under: tracking parameters and the fragment
 * removed. Punch's feed appends `?utm_source=rss…`, which would otherwise make
 * every Punch story a different URL from the same story found any other way,
 * and `external_url` is the table's unique key.
 */
export const canonicalUrl = (raw) => {
  try {
    const u = new URL(String(raw).trim());
    for (const key of [...u.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$)/i.test(key)) u.searchParams.delete(key);
    }
    u.hash = '';
    return u.toString().replace(/\?$/, '');
  } catch {
    return null;
  }
};

const parseDate = (raw) => {
  const ms = Date.parse(textOf(raw));
  return Number.isNaN(ms) ? null : ms;
};

/** True when a publish time is real, not in the future, and inside the lookback. */
export const isFresh = (ms, now = Date.now(), lookbackHours = LOOKBACK_HOURS) =>
  ms != null && ms <= now + 15 * 60_000 && ms >= now - lookbackHours * 3_600_000;

// ── Feeds ───────────────────────────────────────────────────────────────────

const tagContent = (block, name) => {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? m[1] : null;
};

const attr = (block, tag, name) => {
  const m = block.match(new RegExp(`<${tag}\\b[^>]*\\b${name}=["']([^"']+)["']`, 'i'));
  return m ? decodeEntities(m[1]) : null;
};

const firstImg = (html) => {
  const m = asHtml(html ?? '').match(/<img\b[^>]*\bsrc=["']([^"']+)["']/i);
  return m ? decodeEntities(m[1]) : null;
};

const atomLink = (block) => {
  const links = block.match(/<link\b[^>]*>/gi) ?? [];
  const pick = links.find((l) => /rel=["']alternate["']/i.test(l)) ?? links.find((l) => !/rel=/i.test(l));
  const m = pick?.match(/href=["']([^"']+)["']/i);
  return m ? decodeEntities(m[1]) : null;
};

/**
 * Items from an RSS 2.0 or Atom document:
 * `{ title, url, publishedMs, summary, imageUrl, body }`. `body` is the full
 * text when the feed carries it (content:encoded), which spares the editor a
 * page fetch.
 */
export const parseFeed = (xml) => {
  const blocks = String(xml ?? '').match(/<item\b[\s\S]*?<\/item>|<entry\b[\s\S]*?<\/entry>/gi) ?? [];
  return blocks.map((block) => {
    const isAtom = /^<entry/i.test(block);
    const rawLink = isAtom ? atomLink(block) : textOf(tagContent(block, 'link') ?? '') || textOf(tagContent(block, 'guid') ?? '');
    const description = tagContent(block, 'description') ?? tagContent(block, 'summary') ?? '';
    const content = tagContent(block, 'content:encoded') ?? (isAtom ? tagContent(block, 'content') : null) ?? '';
    const published =
      tagContent(block, 'pubDate') ?? tagContent(block, 'published') ??
      tagContent(block, 'dc:date') ?? tagContent(block, 'updated');

    const enclosure = /<enclosure\b[^>]*type=["']image/i.test(block) || /<enclosure\b[^>]*\.(jpe?g|png|webp)/i.test(block)
      ? attr(block, 'enclosure', 'url')
      : null;

    const summaryText = stripBoilerplate(textOf(description) || textOf(content));
    const bodyText = textOf(content);

    return {
      title: textOf(tagContent(block, 'title') ?? ''),
      url: rawLink ? canonicalUrl(rawLink) : null,
      publishedMs: published ? parseDate(published) : null,
      summary: summaryText ? clip(summaryText, 280) : null,
      imageUrl: usableImage(enclosure) ?? usableImage(attr(block, 'media:content', 'url')) ??
        usableImage(attr(block, 'media:thumbnail', 'url')) ?? usableImage(firstImg(content)) ??
        usableImage(firstImg(description)),
      body: bodyText.length > 200 ? bodyText.slice(0, 5000) : null,
    };
  });
};

// ── Pulse listing pages ─────────────────────────────────────────────────────

/**
 * Story links from a Pulse section page. Pulse ends every story URL with its
 * publish time in UTC, `…-20261211155344` plus a few more digits, checked
 * against the site's own sitemap `lastmod`. So the date comes from the link
 * and no article page is fetched to find it.
 */
export const parsePulseListing = (html) => {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["'](https:\/\/www\.pulse\.ng\/(?:story|articles)\/[^"'#?]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  for (const m of String(html ?? '').matchAll(re)) {
    const url = canonicalUrl(m[1]);
    const title = textOf(m[2]);
    if (!url || title.length < 25 || seen.has(url)) continue;
    seen.add(url);
    const stamp = url.match(/-(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\d*\/?$/);
    const publishedMs = stamp
      ? Date.parse(`${stamp[1]}-${stamp[2]}-${stamp[3]}T${stamp[4]}:${stamp[5]}:${stamp[6]}Z`)
      : null;
    out.push({ title, url, publishedMs: Number.isNaN(publishedMs) ? null : publishedMs, summary: null, imageUrl: null, body: null });
  }
  return out;
};

/**
 * What a source run keeps: real, fresh, in scope, newest first, capped. An
 * item with no publish time is dropped, as the old scraper did: a story that
 * cannot be dated cannot be placed in a feed sorted by time.
 */
export const selectItems = (items, source, now = Date.now()) =>
  items
    .filter((i) => i.url && i.title && isFresh(i.publishedMs, now))
    .filter((i) => source.scope === 'all' || isLagosText(`${i.title} ${i.summary ?? ''}`))
    .sort((a, b) => b.publishedMs - a.publishedMs)
    .slice(0, PER_SOURCE_CAP);

/** The `news` row for an item. Briefing fields stay null for the editor. */
export const toNewsRow = (item, source) => ({
  title: clip(item.title, 200),
  summary: item.summary,
  category: source.category,
  external_url: item.url,
  featured_image_url: item.imageUrl,
  publish_date: new Date(item.publishedMs).toISOString(),
  is_active: true,
  source: source.name,
});

// ── Article pages (for briefs) ──────────────────────────────────────────────

const metaContent = (html, key) => {
  const a = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']+)["']`, 'i'));
  const b = html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${key}["']`, 'i'));
  const v = a?.[1] ?? b?.[1];
  return v ? decodeEntities(v) : null;
};

/**
 * The readable text of an article page: every paragraph of real length,
 * joined, with navigation, scripts and asides removed first. Crude next to a
 * DOM parser and deliberately so (see the header): the brief only needs the
 * facts, and an empty result just means a shorter brief from the headline.
 */
export const articleFromHtml = (html) => {
  const doc = String(html ?? '')
    .replace(/<(script|style|nav|header|footer|aside|form|noscript)\b[\s\S]*?<\/\1>/gi, ' ');
  const paragraphs = [...doc.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map((m) => textOf(m[1]))
    .filter((p) => p.length > 40);
  const body = paragraphs.join(' ').slice(0, 5000);
  return {
    body: body.length > 200 ? body : null,
    ogImage: usableImage(metaContent(doc, 'og:image')),
  };
};

// ── Editor (Gemini) ─────────────────────────────────────────────────────────

// Pinned to a lite model on purpose: 'gemini-flash-latest' once resolved to a
// model whose free tier allowed 20 requests, and a run briefed 3 stories of
// 60. A retirement shows up as a loud 404 rather than a silent slide.
export const DEFAULT_MODEL = 'gemini-3.1-flash-lite';

export const CATEGORIES = ['nightlife', 'food-drink', 'music', 'events', 'culture', 'city', 'traffic', 'business', 'sport', 'politics', 'other'];

export const BRIEF_SCHEMA = {
  type: 'object',
  properties: {
    gidi_headline: {
      type: 'string',
      description: 'Under 90 characters. Specific and plain. Sentence case. No clickbait, no question headlines, no ALL CAPS, no exclamation marks.',
    },
    brief: {
      type: 'string',
      description: '3-5 sentences, 60-120 words, that let someone skip the article. Facts from the source only. If the source text is thin, 2 sentences is fine.',
    },
    category: { type: 'string', enum: CATEGORIES },
    relevance: {
      type: 'integer',
      description: '0-100: how much a Lagos going-out audience — bars, restaurants, clubs, beach clubs, concerts, culture — cares about this story.',
    },
    tags: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 5 lowercase tags: neighbourhoods, venues, artists, genres. e.g. "lekki", "afrobeats", "eko atlantic".',
    },
    is_lagos: { type: 'boolean', description: 'True if the story is about Lagos or happens in Lagos.' },
  },
  required: ['gidi_headline', 'brief', 'category', 'relevance', 'tags', 'is_lagos'],
};

export const SYSTEM_PROMPT = `You are the editor of Gidi News, the news feed inside Gidi Connect — an app for going out in Lagos: bars, restaurants, clubs, beach clubs, concerts, events, culture, and the city life around all of it.

You receive a JSON object { title, snippet, body, source } describing a published article, and you return a brief written for Gidi Connect.

Voice:
- Warm, direct, informed. Like a Lagos friend who read the story and is telling you what matters.
- Short sentences. Plain words. British/Nigerian spelling.
- Places are named the way Lagosians say them: "VI", "Lekki Phase 1", "Third Mainland", "Yaba", "Eko Atlantic".
- No emojis. No "In a shocking turn of events". No moralising. No exclamation marks.

Facts:
- Use ONLY what is in the source text. Never add a name, number, date, cause or outcome that is not there. If the body is missing or thin, write a shorter brief from the title and snippet — two sentences is fine. A short brief is always better than an invented detail.
- Do not editorialise about people. Report what was said and by whom.
- If the story is not about Lagos at all, say so through a low relevance score; still write the brief.

Category — pick one:
  nightlife: bars, clubs, lounges, night-time going out
  food-drink: restaurants, cafés, chefs, food culture
  music: artists, releases, concerts, afrobeats, the industry
  events: festivals, fairs, shows, exhibitions, things with a date
  culture: film, fashion, art, celebrity, lifestyle
  city: Lagos itself — infrastructure, government, weather, transport, safety
  traffic: roads and traffic specifically
  business: companies, money, tech, startups
  sport: sport
  politics: elections, parties, national government
  other: none of the above

Relevance rubric (0-100):
  85-100  Lagos nightlife, food, music, events, culture — the reason the app exists
  60-84   Lagos city life that affects a night out: transport, roads, weather, safety, big civic changes
  35-59   Nigerian entertainment/culture not specific to Lagos; Lagos business or politics with a lifestyle angle
  10-34   National politics, crime, and business with no going-out angle
  0-9     Not Lagos, not Nigeria, or not something anyone here would tap`;

/** Transient, worth retrying. Anything else (400, 403 dead key, 404 retired model) fails loudly. */
export const RETRYABLE = new Set([429, 500, 503, 504]);

/** One Gemini call. Throws an Error carrying `.status` on an HTTP failure. */
export const writeBrief = async (input, { apiKey, model = DEFAULT_MODEL, timeoutMs = 45_000 }) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: BRIEF_SCHEMA, temperature: 0.3 },
        }),
      },
    );
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json())?.error?.message ?? ''; } catch { /* body was not JSON */ }
      const err = new Error(`Gemini ${res.status}: ${detail}`.trim());
      err.status = res.status;
      throw err;
    }
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Gemini returned no text');
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
};

/** The columns a brief writes, clamped to what the app and the schema accept. */
export const briefUpdate = (out, { model, bodyFetched, dedupeKey: key, source }) => ({
  gidi_headline: String(out.gidi_headline ?? '').slice(0, 140),
  brief: String(out.brief ?? ''),
  gidi_category: CATEGORIES.includes(out.category) ? out.category : 'other',
  relevance: Math.max(0, Math.min(100, Math.round(Number(out.relevance) || 0))),
  tags: Array.isArray(out.tags) ? out.tags.map((t) => String(t).toLowerCase().trim()).filter(Boolean).slice(0, 5) : [],
  dedupe_key: key || null,
  body_fetched: Boolean(bodyFetched),
  curated_at: new Date().toISOString(),
  curation_model: model,
  source,
});

const STOP = new Set(['the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'as', 'by', 'with', 'from', 'is', 'are', 'was', 'were', 'be', 'has', 'have', 'had', 'that', 'this', 'it', 'its', 'over', 'after', 'amid', 'says', 'say', 'said']);

/**
 * A stable key for "the same story": first eight significant words of the
 * headline. Two outlets' headlines for one event usually share most of those;
 * two different stories almost never do.
 */
export const dedupeKey = (title) =>
  String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP.has(w))
    .slice(0, 8)
    .join(' ');

// Mirrors SOURCE_MAP in the app's NewsScreen so the credit reads the same everywhere.
const SOURCE_BY_HOST = {
  'punchng.com': 'The Punch',
  'premiumtimesng.com': 'Premium Times',
  'bellanaija.com': 'BellaNaija',
  'lindaikejisblog.com': 'Linda Ikeji Blog',
  'pulse.ng': 'Pulse Nigeria',
  'legit.ng': 'Legit.ng',
  'informationng.com': 'Info Nigeria',
  '36ng.ng': '36NG',
  'notjustok.com': 'NotJustOK',
  'nairametrics.com': 'Nairametrics',
  'businessday.ng': 'BusinessDay',
  'vanguardngr.com': 'Vanguard',
  'guardian.ng': 'The Guardian',
  'thecable.ng': 'The Cable',
  'dailypost.ng': 'Daily Post',
  'instablog9ja.com': 'Instablog9ja',
  'thenationonlineng.net': 'The Nation',
  'channelstv.com': 'Channels TV',
  'thisdaylive.com': 'ThisDay',
};

const JUNK_SOURCES = new Set(['AI Agent', 'Unknown Source', 'Lagos News', '', null, undefined]);

// One name per publisher; the old scraper filed some under several.
const SOURCE_ALIASES = {
  'Punch': 'The Punch',
  'Legit.ng Nigeria': 'Legit.ng',
  'Legit.ng Entertainment': 'Legit.ng',
  'Pulse Entertainment': 'Pulse Nigeria',
  'Pulse Nigeria Lagos': 'Pulse Nigeria',
};

export const sourceFor = (row) => {
  if (!JUNK_SOURCES.has(row.source)) return SOURCE_ALIASES[row.source] || row.source;
  try {
    const host = new URL(row.external_url).hostname.replace(/^www\./, '');
    return SOURCE_BY_HOST[host] || host;
  } catch {
    return row.source || null;
  }
};
