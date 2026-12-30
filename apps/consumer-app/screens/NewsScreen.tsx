import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  StyleSheet, Text, View, ScrollView, TouchableOpacity,
  Image, ActivityIndicator, RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useTheme } from '../contexts/ThemeContext';
import { LoadError } from '../components/LoadError';
import { supabase } from '../config/supabase';
import { Ionicons } from '@expo/vector-icons';
import { NewsReader } from '../components/NewsReader';
import { useTabBarSpace } from '../lib/useTabBarSpace';
import { useRenderWindow } from '../lib/renderWindow';
import { formatLagos } from '../lib/lagosTime';
import { useOnReconnect } from '../lib/useConnectivity';

// ─── Types ────────────────────────────────────────────────────────────────────

interface NewsItem {
  id: string;
  /** Gidi's headline once the editor agent has run; the original until then. */
  title: string;
  summary: string;
  /** Always a key from GIDI_CATEGORIES. */
  category: string;
  brief?: string | null;
  relevance?: number | null;
  external_url?: string;
  featured_image_url?: string;
  publish_date: string;
  source?: string;
}

// ─── Categories ───────────────────────────────────────────────────────────────
// The taxonomy the editor agent writes. The old per-source categories were
// wrong often enough that a Wike/APC story sat under "nightlife"; the client
// keyword heuristic below is now only a fallback for rows the agent has not
// reached yet, and its output is mapped into this list.

const GIDI_CATEGORIES: { key: string; label: string }[] = [
  { key: 'All',        label: 'All' },
  { key: 'nightlife',  label: 'Nightlife' },
  { key: 'food-drink', label: 'Food & Drink' },
  { key: 'music',      label: 'Music' },
  { key: 'events',     label: 'Events' },
  { key: 'culture',    label: 'Culture' },
  { key: 'city',       label: 'City' },
  { key: 'traffic',    label: 'Traffic' },
  { key: 'business',   label: 'Business' },
  { key: 'sport',      label: 'Sport' },
  { key: 'politics',   label: 'Politics' },
];

const LEGACY_TO_GIDI: Record<string, string> = {
  general: 'city', politics: 'politics', crime: 'city', business: 'business',
  entertainment: 'culture', sports: 'sport', events: 'events', lifestyle: 'culture',
  health: 'city', technology: 'business', education: 'city', nightlife: 'nightlife',
  food: 'food-drink', traffic: 'traffic',
};

const categoryLabel = (key: string): string =>
  GIDI_CATEGORIES.find(c => c.key === key)?.label ?? 'City';

/** Below this the story is not worth a going-out audience's attention. */
const MIN_RELEVANCE = 30;

// ─── Constants ────────────────────────────────────────────────────────────────

/** Matches the news-ingest cron, which collects every 30 minutes. */
const REFRESH_INTERVAL   = 30 * 60 * 1000;
/**
 * A news feed is only news for a day. This is the main list's window; older
 * stories appear only in the separate "Earlier" section below, and only when
 * today is thin.
 *
 * This was 168 (seven days), justified in a comment as "a wider window so
 * niche chips have content" — and the numbers say that trade never paid. Of
 * the 99 stories a seven-day window surfaces, **23 are from the last 24
 * hours**: roughly five in six rows in the feed were already old, and the
 * screen is sorted newest-first so the staleness piled up exactly where
 * someone scrolling would hit it. Worse, the chips it was meant to feed were
 * empty either way — nightlife, food & drink and sport have had **no story
 * in seven days**, so the wide window bought nothing and cost freshness. The
 * fix for a thin chip is deriving the chip list from the data (below), not
 * reaching further back in time.
 */
const MAX_AGE_HOURS      = 24;
const BREAKING_AGE_HOURS = 3;              // articles < 3 h old = "Breaking"
/**
 * When the list being looked at (All, or one chip) holds fewer than
 * THIN_FEED stories from today, an "Earlier" section follows it with up to
 * BACKFILL_CAP stories from the last BACKFILL_HOURS. The main list stays
 * today-only, so nothing old is passed off as new: the older stories sit
 * under their own heading and each card carries its age ("2d ago").
 *
 * Added 2026-12-13, when the 24-hour list held 7 stories. A busy day never
 * shows the section; a quiet one no longer looks broken.
 */
const BACKFILL_HOURS     = 72;
const THIN_FEED          = 10;
const BACKFILL_CAP       = 20;
/**
 * Refetch on focus if the loaded feed is older than this. The screen stays
 * mounted in the navigator, so the mount-time fetch plus an hourly interval
 * meant re-entering News could show a feed loaded up to an hour ago — stale
 * on its own terms, and far more visible against a 24-hour window.
 */
const FOCUS_STALE_MS     = 5 * 60 * 1000;

/**
 * Route news images through images.weserv.nl — a free image proxy.
 * Two problems it solves:
 *   1. Hotlink protection on CDNs (e.g. lindaikejisblog) that 403 direct requests.
 *   2. Unencoded special chars in upstream URLs (e.g. `?operations=autocrop(1200:630)`
 *      on pulse.ng's CDN — parens trip some HTTP clients).
 */
function proxyImage(url?: string | null): string | undefined {
  if (!url) return undefined;
  const stripped = url.replace(/^https?:\/\//, '');
  return `https://images.weserv.nl/?url=${encodeURIComponent(stripped)}&w=720&output=webp`;
}

// Map hostnames → readable source names
const SOURCE_MAP: Record<string, string> = {
  'punchng.com':          'The Punch',
  'premiumtimesng.com':   'Premium Times',
  'bellanaija.com':       'BellaNaija',
  'lindaikejisblog.com':  'Linda Ikeji Blog',
  'pulse.ng':             'Pulse Nigeria',
  'legit.ng':             'Legit.ng',
  'informationng.com':    'Info Nigeria',
  '36ng.ng':              '36NG',
  'vanguardngr.com':      'Vanguard',
  'guardian.ng':          'The Guardian',
  'thecable.ng':          'The Cable',
  'dailypost.ng':         'Daily Post',
  'instablog9ja.com':     'Instablog9ja',
  'notjustok.com':        'NotJustOK',
  'nairametrics.com':     'Nairametrics',
  'businessday.ng':       'BusinessDay',
  'thenationonlineng.net':'The Nation',
  'channelstv.com':       'Channels TV',
  'thisdaylive.com':      'ThisDay',
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

// The scraper files some publishers under several names ('Punch', 'Legit.ng
// Entertainment'); one name per publisher, so a rail never shows both.
const SOURCE_ALIASES: Record<string, string> = {
  'Punch': 'The Punch',
  'Legit.ng Nigeria': 'Legit.ng',
  'Legit.ng Entertainment': 'Legit.ng',
  'Pulse Entertainment': 'Pulse Nigeria',
  'Pulse Nigeria Lagos': 'Pulse Nigeria',
};

function getSourceName(source: string | undefined, url: string | undefined): string {
  if (source && source !== 'AI Agent' && source !== 'Unknown Source') {
    return SOURCE_ALIASES[source] ?? source;
  }
  if (!url) return 'Lagos News';
  try {
    const host = new URL(url).hostname.replace('www.', '');
    return SOURCE_MAP[host] || host;
  } catch {
    return 'Lagos News';
  }
}

function hoursAgo(dateStr: string): number {
  return (Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60);
}

function formatDate(dateString: string): string {
  const diffMs   = Date.now() - new Date(dateString).getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHrs  = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHrs / 24);

  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHrs  < 24) return `${diffHrs}h ago`;
  if (diffDays <  7) return `${diffDays}d ago`;
  return formatLagos(dateString, { month: 'short', day: 'numeric' }, 'en-US');
}

function normalizeTitle(t: string): string {
  return t.toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function areTitlesSimilar(t1: string, t2: string): boolean {
  const w1 = new Set(t1.split(' ').filter(w => w.length > 3));
  const w2 = new Set(t2.split(' ').filter(w => w.length > 3));
  if (!w1.size || !w2.size) return false;
  let common = 0;
  for (const w of w1) if (w2.has(w)) common++;
  return common / Math.min(w1.size, w2.size) >= 0.7;
}

function deduplicateNews(articles: NewsItem[]): NewsItem[] {
  const out: NewsItem[] = [];
  const seen = new Set<string>();
  for (const a of articles) {
    const norm = normalizeTitle(a.title);
    let dup = false;
    for (const s of seen) {
      if (areTitlesSimilar(norm, s)) {
        dup = true;
        const idx = out.findIndex(x => normalizeTitle(x.title) === s);
        if (idx !== -1 && a.featured_image_url && !out[idx].featured_image_url) {
          out[idx] = a; seen.delete(s); seen.add(norm);
        }
        break;
      }
    }
    if (!dup) { out.push(a); seen.add(norm); }
  }
  return out;
}

function isValidUrl(url: string | undefined): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return url.startsWith('http') &&
    !lower.includes('example.com') &&
    !lower.includes('localhost') &&
    !lower.includes('test.com') &&
    !lower.includes('placeholder');
}

/**
 * Categorize an article based on its actual title + summary content.
 * Overrides the (often wrong) DB category that was assigned per-source.
 */
function categorizeArticle(title: string, summary: string = ''): string {
  const text = `${title} ${summary}`.toLowerCase();

  // Politics & Government — check first since political news was mislabeled most
  if (/\b(politic|govt|government|governor|senator|president|minister|election|campaign|vote|ballot|tribunal|inec|apc\b|pdp\b|lp\b|adc\b|nnpp|senate|house\s?of\s?rep|lawmaker|legislation|bill\b|impeach|democracy|coup|diplomacy|embassy|sanction|tariff|trump|biden|tinubu|obi\b|atiku|shettima|wike|sanwo[\s-]?olu|fashola|ambode|buhari|osinbajo|national\s?assembly|supreme\s?court|judiciary|court\s?of\s?appeal|federal|state\s?house|aso\s?rock|presidency|opposition|incumbent|political\s?party|primaries|caucus|constituency|geopolitic|diplomat|foreign\s?affairs|un\b|nato\b|eu\b|ecowas|african\s?union)\b/.test(text)) return 'politics';

  // Crime & Security
  if (/\b(killed|murder|robbery|kidnap|arrest|police|shoot|gun|attack|bomb|explo|terror|bandits?|herdsmen|ritual|fraud|scam|efcc|ndlea|prison|jail|sentence|suspect|crime|criminal|armed|theft|rape|assault|victim|cult|gang|drug\s?bust|trafficking)\b/.test(text)) return 'crime';

  // Business & Economy
  if (/\b(economy|inflation|naira|dollar|exchange\s?rate|stock|market|invest|revenue|gdp|budget|tax|cbn\b|bank\b|interest\s?rate|oil\s?price|crude|opec|business|startup|funding|ipo|profit|loss|debt|loan|fintech|crypto|bitcoin|trade\s?war|import|export|customs|nbs\b|sec\b)\b/.test(text)) return 'business';

  // Nightlife
  if (/\b(clubs?|nightclubs?|nightlife|night\s?life|lounges?|dj\s?set|rave|after[\s-]?party|bottle\s?service|vip\s?section|night\s?out)\b/.test(text)) return 'nightlife';

  // Events
  if (/\b(concert|festival|exhibition|launch\s?event|premiere|ceremony|gala|carnival|fiesta|conference|summit|award\s?show|red\s?carpet|lineup|headlin|fashion\s?week)\b/.test(text)) return 'events';

  // Sports
  if (/\b(football|soccer|nba|basketball|athlete|stadium|premier\s?league|champions\s?league|afcon|super\s?eagles|coach|goalkeeper|striker|fixture|referee|la\s?liga|serie\s?a|transfer|olympic|wrestling|boxing|marathon|epl\b|laliga|ucl\b|world\s?cup|fifa|caf\b|npfl)\b/.test(text)) return 'sports';

  // Food & Dining
  if (/\b(restaurant|food|chef|dining|recipe|cuisine|cook|kitchen|menu|meal|suya|jollof|amala|pepper\s?soup|eatery|bakery|cafe|brunch|buffet)\b/.test(text)) return 'food';

  // Traffic & Transport
  if (/\b(traffic|road\s?clos|gridlock|accident|highway|expressway|brt\b|danfo|commut|transport|toll|third\s?mainland|lekki.exp|eko\s?bridge|congestion)\b/.test(text)) return 'traffic';

  // Lifestyle
  if (/\b(fashion|style|wedding|beauty|makeup|wellness|fitness|museum|gallery|theatre|theater|design|interior|real\s?estate|property|luxury|relationship|dating|self[\s-]?care)\b/.test(text)) return 'lifestyle';

  // Entertainment — music, movies, celebrities, Nollywood
  if (/\b(nollywood|movie|film|actor|actress|music|album|single\b|song|rapper|singer|wizkid|davido|burna\s?boy|tiwa\s?savage|asake|rema\b|tems\b|olamide|bbnaija|big\s?brother|reality\s?tv|netflix|spotify|grammy|headies|hip[\s-]?hop|afrobeat|amapiano|comedy|comedian|skit|viral|influencer|youtube|tiktok|gossip|scandal|celebrity|celeb)\b/.test(text)) return 'entertainment';

  // Technology
  if (/\b(tech|ai\b|artificial\s?intelligence|app\b|software|hardware|gadget|phone|iphone|samsung|google|apple|microsoft|meta\b|spacex|elon\s?musk|robot|drone|5g\b|internet|cyber|hack|data\s?breach|blockchain)\b/.test(text)) return 'technology';

  // Health
  if (/\b(health|hospital|doctor|disease|virus|covid|malaria|cholera|lassa|ebola|vaccine|medicine|surgery|patient|who\b|ncdc|medical|clinic|pharma|mental\s?health|diagnosis|epidemic|pandemic)\b/.test(text)) return 'health';

  // Education
  if (/\b(university|school|student|education|asuu|exam|waec|jamb|neco|lecturer|professor|scholarship|academic|admission|matriculation|convocation|varsity)\b/.test(text)) return 'education';

  return 'general';
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function NewsScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const { colors, activeTheme } = useTheme();
  const tabBarSpace = useTabBarSpace();
  const styles = useMemo(() => getStyles(colors), [colors]);

  const [news, setNews]                 = useState<NewsItem[]>([]);
  const [loading, setLoading]           = useState(true);
  const [loadFailed, setLoadFailed]     = useState(false);
  const [refreshing, setRefreshing]     = useState(false);
  const [activeCategory, setActiveCategory] = useState('All');
  // The story open in the in-app reader, if any.
  const [reading, setReading] = useState<NewsItem | null>(null);

  // News image URLs that 404'd / failed hotlink checks — show placeholder instead.
  const [brokenImages, setBrokenImages] = useState<Set<string>>(new Set());
  const markBroken = (url: string) =>
    setBrokenImages(prev => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });

  // ── Fetch ────────────────────────────────────────────────────────────────────

  // When the feed was last loaded, for the focus guard below. A ref and not
  // state: it must be readable from a `useFocusEffect` callback that has no
  // dependencies, and writing it must not re-render.
  const lastFetchRef = useRef(0);

  const fetchNews = async (isRefresh = false) => {
    // Set before the first await so the initial focus can see that the
    // mount-time fetch has already claimed this load, whichever effect the
    // renderer runs first.
    lastFetchRef.current = Date.now();
    isRefresh ? setRefreshing(true) : setLoading(true);

    try {
      // The whole backfill window in one read; the screen splits it into
      // today and earlier below.
      const cutoff = new Date(Date.now() - BACKFILL_HOURS * 60 * 60 * 1000).toISOString();

      const { data, error } = await supabase
        .from('news')
        .select('id, title, summary, category, external_url, featured_image_url, publish_date, source, gidi_headline, brief, gidi_category, relevance')
        .not('external_url', 'is', null)
        .eq('is_active', true)
        .is('duplicate_of', null)             // one story, once — the agent marks repeats
        .gte('publish_date', cutoff)          // last BACKFILL_HOURS
        .order('publish_date', { ascending: false })
        // Newest first, so if three days ever exceed this it is the oldest
        // backfill that drops, never today's stories.
        .limit(300);

      if (error) {
        console.error('[News] fetch error:', error);
        // Keep existing news on error rather than clearing; with none, the
        // screen shows the error instead of "nothing new".
        setLoadFailed(true);
        return;
      }

      const valid = (data || []).filter(item => isValidUrl(item.external_url));
      // Prefer what the editor agent wrote. Rows it has not reached yet fall
      // back to the original title and the keyword heuristic, mapped into the
      // Gidi taxonomy so the chips still work. Curated rows the agent scored
      // as not worth a going-out audience's time are dropped here.
      const curated = valid
        .filter(item => item.relevance == null || item.relevance >= MIN_RELEVANCE)
        .map(item => ({
          ...item,
          title: item.gidi_headline || item.title,
          category: item.gidi_category
            || LEGACY_TO_GIDI[categorizeArticle(item.title, item.summary)]
            || 'city',
          featured_image_url: proxyImage(item.featured_image_url),
        }));
      setNews(deduplicateNews(curated));
      setLoadFailed(false);
    } catch (err) {
      console.error('[News] unexpected error:', err);
      setLoadFailed(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  // Reload when a dropped connection comes back (lib/connectivity.ts).
  useOnReconnect(() => { fetchNews(true); });

  useEffect(() => {
    fetchNews();
    const interval = setInterval(() => fetchNews(), REFRESH_INTERVAL);
    return () => clearInterval(interval);
  }, []);

  // Top up on focus. `isRefresh` so the existing stories stay on screen behind
  // the pull-to-refresh spinner instead of being replaced by the full-screen
  // loader — the feed is small enough that blanking it would be the louder
  // event.
  useFocusEffect(
    useCallback(() => {
      // First focus: the mount effect above is already fetching.
      if (lastFetchRef.current === 0) return;
      if (Date.now() - lastFetchRef.current > FOCUS_STALE_MS) fetchNews(true);
    }, []),
  );

  // ── Derived data ─────────────────────────────────────────────────────────────

  /**
   * Chips come from the stories that actually loaded, never from the full
   * taxonomy. Same rule Explore and Discover already follow: a chip that
   * leads to an empty list is worse than no chip, because it reads as a
   * broken screen rather than a quiet news day. They count the earlier
   * stories too: a chip with nothing today is still thin, so it always opens
   * onto its "Earlier" section and never onto an empty list.
   */
  const availableCategories = useMemo(() => {
    const present = new Set(news.map(item => item.category));
    return GIDI_CATEGORIES.filter(c => c.key === 'All' || present.has(c.key));
  }, [news]);

  // A refresh can retire the chip that is currently selected. Without this the
  // screen sits on an empty list with no chip visibly active and no way back
  // except guessing that 'All' is the fix.
  useEffect(() => {
    if (activeCategory !== 'All' && !availableCategories.some(c => c.key === activeCategory)) {
      setActiveCategory('All');
    }
  }, [availableCategories, activeCategory]);

  const filtered = news.filter(item =>
    activeCategory === 'All' || item.category === activeCategory
  );

  // The newest story across every chip: the header sits above the chips.
  const newestAt = news.reduce<string | null>(
    (best, item) =>
      !best || new Date(item.publish_date).getTime() > new Date(best).getTime() ? item.publish_date : best,
    null,
  );
  const isLive = !!newestAt && hoursAgo(newestAt) <= BREAKING_AGE_HOURS;

  // Capped as the whole feed used to be: this is a ScrollView, not a
  // virtualised list, and 80 is more than a busy day brings.
  const today    = filtered.filter(item => hoursAgo(item.publish_date) <= MAX_AGE_HOURS).slice(0, 80);
  const breaking = today.filter(item => hoursAgo(item.publish_date) <= BREAKING_AGE_HOURS);
  const latest   = today.filter(item => hoursAgo(item.publish_date) >  BREAKING_AGE_HOURS);
  const earlier  = today.length < THIN_FEED
    ? filtered.filter(item => hoursAgo(item.publish_date) > MAX_AGE_HOURS).slice(0, BACKFILL_CAP)
    : [];
  // Up to 80 stories today, rendered a page at a time (lib/renderWindow.ts).
  const latestWindow = useRenderWindow(latest.length, { resetKey: activeCategory });

  // Opens the in-app reader. Was Linking.openURL — every tap left the app.
  const openArticle = (item: NewsItem) => setReading(item);

  // A `newsId` param opens that story's reader directly — this is where a Gidi
  // News hit from the Search screen lands.
  //
  // The id is copied into state and the param cleared immediately, in two
  // steps rather than one. Reading it straight out of `route.params` in the
  // effect below does not survive: that effect also depends on `news`, so the
  // feed arriving mid-flight tore down the in-flight fetch and the re-run then
  // found the param already cleared — the reader silently never opened.
  const [pendingNewsId, setPendingNewsId] = useState<string | null>(null);

  useEffect(() => {
    const params = route.params as { newsId?: string } | undefined;
    if (!params?.newsId) return;
    setPendingNewsId(params.newsId);
    navigation.setParams({ newsId: undefined } as any);
  }, [route.params]);

  // The story is not necessarily in `news`: the feed only loads the last
  // BACKFILL_HOURS and drops anything below the relevance floor, while search
  // deliberately applies neither. So a miss fetches the single row rather than
  // failing silently, which is what "open the thing I just tapped" requires.
  useEffect(() => {
    if (!pendingNewsId) return;

    const local = news.find(item => item.id === pendingNewsId);
    if (local) {
      setReading(local);
      setPendingNewsId(null);
      return;
    }

    let cancelled = false;
    (async () => {
      const { data, error } = await supabase
        .from('news')
        .select('id, title, summary, category, external_url, featured_image_url, publish_date, source, gidi_headline, brief, gidi_category')
        .eq('id', pendingNewsId)
        .maybeSingle();

      if (cancelled || error || !data) return;
      const item = data as any;
      setReading({
        ...item,
        title: item.gidi_headline || item.title,
        category: item.gidi_category
          || LEGACY_TO_GIDI[categorizeArticle(item.title, item.summary)]
          || 'city',
        featured_image_url: proxyImage(item.featured_image_url),
      });
      setPendingNewsId(null);
    })();

    return () => { cancelled = true; };
  }, [pendingNewsId, news]);

  // ─── Render ──────────────────────────────────────────────────────────────────

  // One row of the vertical list, shared by "Latest News" and "Earlier".
  const renderRow = (article: NewsItem, testID: string) => (
    <TouchableOpacity
      key={article.id}
      testID={testID}
      style={styles.latestCard}
      onPress={() => openArticle(article)}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityLabel={article.title}
    >
      {/* Thumbnail */}
      {article.featured_image_url && !brokenImages.has(article.featured_image_url) ? (
        <Image
          source={{ uri: article.featured_image_url }}
          style={styles.latestThumb}
          resizeMode="cover"
          onError={() => markBroken(article.featured_image_url!)}
        />
      ) : (
        <View style={[styles.latestThumb, styles.latestThumbFallback]}>
          <Ionicons name="newspaper" size={32} color={colors.textSecondary} />
        </View>
      )}

      {/* Text */}
      <View style={styles.latestContent}>
        <View style={styles.latestMeta}>
          <Text style={styles.latestCat}>{categoryLabel(article.category).toUpperCase()}</Text>
          <Text style={styles.latestTime}>{formatDate(article.publish_date)}</Text>
        </View>
        <Text style={styles.latestTitle} numberOfLines={2}>{article.title}</Text>
        <Text style={styles.latestSource} numberOfLines={1}>
          {getSourceName(article.source, article.external_url)}
        </Text>
      </View>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style={activeTheme === 'dark' ? 'light' : 'dark'} />
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={{ paddingBottom: tabBarSpace }}
        onScroll={latestWindow.onScroll}
        scrollEventThrottle={latestWindow.scrollEventThrottle}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => fetchNews(true)} tintColor={colors.primary} />
        }
      >
        {/* ── Header ── */}
        <View style={styles.header}>
          <TouchableOpacity accessibilityLabel="Back" onPress={() => navigation.goBack()} accessibilityRole="button">
            <Ionicons name="arrow-back" size={24} color={colors.primary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>GIDI NEWS</Text>
          <Ionicons name="newspaper" size={22} color={colors.text} />
        </View>

        {/* ── Title bar ── */}
        <View style={styles.titleSection}>
          {/*
            The header dates the newest story, never this phone's last fetch
            (audit CORE-04). It used to print "Updated HH:MM" — the fetch
            time — beside a LIVE badge that was always lit, so a feed whose
            newest story was ten hours old read as live and just updated.
            LIVE now means what the Breaking section means: a story under
            BREAKING_AGE_HOURS old. Otherwise the badge is absent, not dimmed.
          */}
          {newestAt && (
            <View style={styles.liveRow}>
              {isLive ? (
                <View style={styles.liveIndicator} accessible accessibilityLabel="Live: a story from the last three hours">
                  <View style={styles.liveDot} />
                  <Text style={styles.liveText}>LIVE</Text>
                </View>
              ) : <View />}
              <Text style={styles.lastUpdatedText}>
                Newest story {formatDate(newestAt)} · checked every 30 min
              </Text>
            </View>
          )}
          <Text style={styles.title}>Latest Lagos News</Text>
          {/*
            "Last 24 hours" is true again. It used to say this over a
            seven-day window, and the honest fix at the time was to delete the
            claim; the window is now actually 24 hours, so the claim comes
            back — the feed states its own scope rather than leaving a reader
            to work out why a story is four days old.
          */}
          <Text style={styles.subtitle}>Last 24 hours · briefed by Gidi from Lagos's top sources</Text>
        </View>

        {/* ── Categories ── */}
        <View style={styles.categoriesSection}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.categoriesContent}>
            {availableCategories.map(({ key, label }) => (
              <TouchableOpacity
                key={key}
                style={[styles.categoryBtn, activeCategory === key && styles.categoryBtnActive]}
                onPress={() => setActiveCategory(key)}
                accessibilityRole="button"
                accessibilityState={{ selected: activeCategory === key }}
              >
                <Text style={[styles.categoryBtnText, activeCategory === key && styles.categoryBtnTextActive]}>
                  {label}
                </Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>

        {loading ? (
          <ActivityIndicator size="large" color={colors.primary} style={styles.loader} />
        ) : news.length === 0 && loadFailed ? (
          <LoadError message="Couldn't load the news" onRetry={() => fetchNews()} />
        ) : filtered.length === 0 ? (
          /* ── Empty state ── */
          <View style={styles.emptyState}>
            <Ionicons name="mail-open-outline" size={52} color={colors.textSecondary} />
            {/*
              A quiet day no longer lands here: it shows the "Earlier"
              section instead. This is three days with nothing, which means
              the collector has stopped, so it names the window and does not
              promise that a pull will fix it.
            */}
            <Text style={styles.emptyTitle}>No stories in the last three days</Text>
            <Text style={styles.emptySubtitle}>
              Gidi checks Pulse, The Punch, BellaNaija and more every 30 minutes.
              New stories will show here as soon as they arrive.
            </Text>
          </View>
        ) : (
          <>
            {/* ── Breaking News ── */}
            {breaking.length > 0 && (
              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <View style={styles.breakingBadge}>
                    <View style={styles.breakingDot} />
                    <Text style={styles.breakingLabel}>BREAKING</Text>
                  </View>
                  <Text style={styles.sectionCount}>{breaking.length} stories</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.breakingScroll}>
                  {breaking.map(article => (
                    <TouchableOpacity
                      key={article.id}
                      style={styles.breakingCard}
                      onPress={() => openArticle(article)}
                      activeOpacity={0.85}
                      accessibilityRole="button"
                      accessibilityLabel={article.title}
                    >
                      {article.featured_image_url && !brokenImages.has(article.featured_image_url) ? (
                        <Image
                          source={{ uri: article.featured_image_url }}
                          style={styles.breakingImage}
                          resizeMode="cover"
                          onError={() => markBroken(article.featured_image_url!)}
                        />
                      ) : (
                        <View style={[styles.breakingImage, styles.breakingImageFallback]}>
                          <Ionicons name="newspaper" size={40} color={colors.textSecondary} />
                        </View>
                      )}
                      {/* Overlay */}
                      <View style={styles.breakingOverlay} />
                      {/* Badges */}
                      <View style={styles.breakingTop}>
                        <View style={styles.breakingRedBadge}>
                          <Text style={styles.breakingRedText}>BREAKING</Text>
                        </View>
                        <Text style={styles.breakingTime}>{formatDate(article.publish_date)}</Text>
                      </View>
                      {/* Content */}
                      <View style={styles.breakingBottom}>
                        <View style={styles.breakingCatBadge}>
                          <Text style={styles.breakingCatText}>{categoryLabel(article.category).toUpperCase()}</Text>
                        </View>
                        <Text style={styles.breakingTitle} numberOfLines={3}>{article.title}</Text>
                        <Text style={styles.breakingSource}>
                          {getSourceName(article.source, article.external_url)}
                        </Text>
                      </View>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            )}

            {/* ── Latest News ── */}
            {latest.length > 0 && (
              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>Latest News</Text>
                  <Text style={styles.sectionCount}>{latest.length} articles</Text>
                </View>
                {latest.slice(0, latestWindow.count).map((article, i) => renderRow(article, `news-card-${i}`))}
              </View>
            )}

            {/* ── Earlier (only when today is thin) ── */}
            {earlier.length > 0 && (
              <View style={styles.section}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>Earlier</Text>
                  <Text style={styles.sectionCount}>last 3 days · {earlier.length}</Text>
                </View>
                <Text style={styles.sectionNote}>
                  {today.length === 0
                    ? 'Nothing new in the last 24 hours. These are from the days before.'
                    : 'A quiet day so far. These are from the days before.'}
                </Text>
                {earlier.map((article, i) => renderRow(article, `news-earlier-${i}`))}
              </View>
            )}
          </>
        )}

        <View style={{ height: 32 }} />
      </ScrollView>

      <NewsReader
        item={reading && {
          id: reading.id,
          title: reading.title,
          brief: reading.brief,
          summary: reading.summary,
          categoryLabel: categoryLabel(reading.category),
          // The feed already knows which images failed; don't make the
          // reader discover it again.
          featured_image_url: reading.featured_image_url && !brokenImages.has(reading.featured_image_url)
            ? reading.featured_image_url
            : undefined,
          publish_date: reading.publish_date,
          sourceName: getSourceName(reading.source, reading.external_url),
          external_url: reading.external_url,
          timeLabel: formatDate(reading.publish_date),
        }}
        onClose={() => setReading(null)}
      />
    </SafeAreaView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const getStyles = (colors: any) => StyleSheet.create({
  container:   { flex: 1, backgroundColor: colors.background },
  scrollView:  { flex: 1 },
  loader:      { marginTop: 48 },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  backButton:  { fontSize: 24, color: colors.primary, fontWeight: 'bold' },
  headerTitle: { fontSize: 20, fontWeight: 'bold', color: colors.primary, letterSpacing: 1.5 },
  headerIcon:  { fontSize: 20 },

  // Title
  titleSection: { paddingHorizontal: 16, paddingTop: 20, paddingBottom: 14 },
  liveRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  liveIndicator: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.error },
  liveText: { fontSize: 12, fontWeight: 'bold', color: colors.error, letterSpacing: 1 },
  lastUpdatedText: { fontSize: 11, color: colors.textSecondary, fontWeight: '500' },
  title: { fontSize: 26, fontWeight: 'bold', color: colors.text, marginBottom: 2 },
  subtitle: { fontSize: 13, color: colors.textSecondary },

  // Categories
  categoriesSection: { marginBottom: 20 },
  categoriesContent: { paddingHorizontal: 16, gap: 8 },
  categoryBtn: {
    paddingHorizontal: 16, paddingVertical: 8,
    borderRadius: 20, borderWidth: 1, borderColor: colors.border,
  },
  categoryBtnActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  categoryBtnText: { fontSize: 12, color: colors.textSecondary, fontWeight: '500' },
  categoryBtnTextActive: { color: '#000', fontWeight: '700' },

  // Empty state
  emptyState: { alignItems: 'center', paddingVertical: 60, paddingHorizontal: 32 },
  emptyIcon: { fontSize: 48, marginBottom: 16 },
  emptyTitle: { fontSize: 18, fontWeight: 'bold', color: colors.text, marginBottom: 8 },
  emptySubtitle: { fontSize: 14, color: colors.textSecondary, textAlign: 'center', lineHeight: 22 },

  // Section wrappers
  section: { marginBottom: 24 },
  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, marginBottom: 12,
  },
  sectionTitle: { fontSize: 18, fontWeight: 'bold', color: colors.text },
  sectionCount: { fontSize: 12, color: colors.textSecondary },
  sectionNote: { fontSize: 13, color: colors.textSecondary, paddingHorizontal: 16, marginTop: -4, marginBottom: 12 },

  // Breaking badge in section header
  breakingBadge: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  breakingDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#EF4444' },
  breakingLabel: { fontSize: 16, fontWeight: 'bold', color: '#EF4444', letterSpacing: 0.5 },

  // Breaking cards (horizontal scroll)
  breakingScroll: { paddingHorizontal: 16, gap: 12 },
  breakingCard: {
    width: 280,
    height: 320,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: colors.cardBackground,
  },
  breakingImage: { width: '100%', height: '100%', position: 'absolute' },
  breakingImageFallback: {
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  breakingImageFallbackText: { fontSize: 48 },
  breakingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  breakingTop: {
    position: 'absolute',
    top: 14,
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  breakingRedBadge: {
    backgroundColor: '#EF4444',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 4,
  },
  breakingRedText: { fontSize: 10, fontWeight: 'bold', color: '#fff', letterSpacing: 0.5 },
  breakingTime: { fontSize: 11, color: 'rgba(255,255,255,0.8)', fontWeight: '600' },
  breakingBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 14,
    gap: 6,
  },
  breakingCatBadge: {
    alignSelf: 'flex-start',
    backgroundColor: colors.primary,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
  },
  breakingCatText: { fontSize: 9, fontWeight: 'bold', color: '#000' },
  breakingTitle: { fontSize: 16, fontWeight: 'bold', color: '#fff', lineHeight: 22 },
  breakingSource: { fontSize: 11, color: 'rgba(255,255,255,0.7)', fontWeight: '500' },

  // Latest news (compact list)
  latestCard: {
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  latestThumb: { width: 90, height: 90, borderRadius: 12 },
  latestThumbFallback: {
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  latestThumbIcon: { fontSize: 28 },
  latestContent: { flex: 1, gap: 4 },
  latestMeta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  latestCat: {
    fontSize: 9,
    fontWeight: 'bold',
    color: colors.primary,
    backgroundColor: colors.primary + '22',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  latestTime: { fontSize: 11, color: colors.textSecondary },
  latestTitle: { fontSize: 14, fontWeight: '700', color: colors.text, lineHeight: 20 },
  latestSource: { fontSize: 11, color: colors.textSecondary },
});
