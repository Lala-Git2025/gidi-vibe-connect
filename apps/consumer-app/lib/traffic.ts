/**
 * Lagos traffic: shared data layer for the Home preview and the full screen.
 *
 * Every reading comes from Google's Routes API: eight curated corridors,
 * measured by the live-traffic edge function (pg_cron calls it every 15
 * minutes; it paces itself to the Routes quota). Lagos Traffic Radio used to
 * sit beside it, scraped and summarised by Gemini, and was removed on
 * 2026-12-31: it had written nothing since 17 Nov while its job reported every
 * run as a success.
 *
 * The rules that matter, and why:
 *
 * 1. **Severity outranks recency.** The old rail was ordered newest-first, so
 *    "free flowing" from ten minutes ago sat above gridlock on Lagos-Ibadan.
 *    Nobody opens a traffic feature to learn which roads are fine.
 *
 * 2. **Age is stated, never implied.** The old header read "Updated 09:14"
 *    from the client's last *fetch* and sat under a pulsing green dot, while
 *    the reading underneath it could be twenty hours old. The age shown is
 *    when Google last measured the road, never when the app last asked.
 */

import { useState, useCallback } from 'react';
import { supabase } from '../config/supabase';

/**
 * 'closed' stays in the scale for the colours and the verdict line, though a
 * live reading never produces it: a duration ratio can't tell a closure from
 * gridlock.
 */
export type Severity = 'light' | 'moderate' | 'heavy' | 'critical' | 'closed';

/**
 * One tone per severity, named as palette keys so both themes resolve
 * correctly. The previous version hardcoded dark-theme hex values, which meant
 * the severity colours were wrong on the light theme the app defaults to.
 */
export const SEVERITY: Record<Severity, {
  label: string;
  tone: 'error' | 'warning' | 'success';
  rank: number;
}> = {
  closed:   { label: 'Closed',   tone: 'error',   rank: 4 },
  critical: { label: 'Gridlock', tone: 'error',   rank: 3 },
  heavy:    { label: 'Heavy',    tone: 'error',   rank: 2 },
  moderate: { label: 'Slow',     tone: 'warning', rank: 1 },
  light:    { label: 'Moving',   tone: 'success', rank: 0 },
};

/** "Just now" / "18m ago" / "3h ago" / "yesterday". */
export const timeAgo = (ms: number, now = Date.now()): string => {
  const minutes = Math.max(0, Math.floor((now - ms) / 60000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return 'Yesterday';
};

/**
 * A one-line answer to "should I leave now": the thing most people opened the
 * section for, readable before they scroll.
 */
export const verdict = (readings: Array<{ severity: Severity }>): string => {
  if (readings.length === 0) return '';
  // Each bucket uses the same word the row beneath it shows, so the verdict
  // never says "1 heavy" above a row labelled GRIDLOCK.
  const count = (s: Severity) => readings.filter(r => r.severity === s).length;
  const closed = count('closed');
  const gridlock = count('critical');
  const heavy = count('heavy');
  const slow = count('moderate');
  const moving = count('light');

  return [
    closed   && `${closed} closed`,
    gridlock && `${gridlock} gridlock`,
    heavy    && `${heavy} heavy`,
    slow     && `${slow} slow`,
    moving   && `${moving} moving`,
  ].filter(Boolean).join(' · ');
};

/**
 * How this reading compares with what the corridor normally does at this hour
 * on this day of the week. `null` means no baseline row exists yet: show the
 * severity alone and omit the comparison rather than inventing one.
 */
export type VsUsual = 'better' | 'normal' | 'worse' | 'much_worse';

export interface LiveRoute {
  id: string;
  route_key: string;
  route_label: string;
  duration_seconds: number | null;
  /**
   * MISNOMER kept for compatibility: this is Google `staticDuration`, the
   * FREE-FLOW drive with no traffic, not a typical one. Used only to derive
   * `severity`. For what the road usually takes, use expected_duration_seconds.
   */
  typical_duration_seconds: number | null;
  /** What this corridor normally takes at this hour on this weekday. */
  expected_duration_seconds: number | null;
  vs_usual: VsUsual | null;
  distance_meters: number | null;
  /** Never 'closed': a duration ratio can't tell a closure from gridlock. */
  severity: Exclude<Severity, 'closed'> | null;
  updated_at: string;
}

/**
 * The two axes, and why the row shows both.
 *
 * `severity` answers "how congested is this road" against a free-flow drive.
 * `vs_usual` answers "is this unusual" against what the road does at this hour
 * on this day. They are independent, and the combination is the useful part:
 * HEAVY + normal means it is bad and waiting will not help, which is a
 * different decision from HEAVY + much worse.
 *
 * The previous design showed only the first, against a free-flow baseline, and
 * so read HEAVY on chronically busy corridors at every hour of every day.
 */
export const VS_USUAL: Record<VsUsual, { label: string; tone: 'error' | 'warning' | 'success' | 'textMuted' }> = {
  much_worse: { label: 'Much worse than usual', tone: 'error' },
  worse:      { label: 'Worse than usual',      tone: 'warning' },
  normal:     { label: 'Normal for this time',  tone: 'textMuted' },
  better:     { label: 'Better than usual',     tone: 'success' },
};

/**
 * Minutes above what this road normally takes now, NOT minutes above an empty
 * road. Returns null without a baseline, and 0 or less is not surfaced: "3 min
 * quicker than usual" is noise dressed as information.
 */
export const extraMinutes = (r: LiveRoute): number | null => {
  if (r.duration_seconds == null || r.expected_duration_seconds == null) return null;
  const extra = Math.round((r.duration_seconds - r.expected_duration_seconds) / 60);
  return extra > 0 ? extra : null;
};

/**
 * Ordering within the same severity: the most abnormal first. A corridor that
 * is heavy every Monday at eight is less worth the top slot than one that is
 * heavy today and normally is not. Severity still outranks this (rule 1).
 */
const VS_USUAL_RANK: Record<VsUsual, number> = {
  much_worse: 3, worse: 2, normal: 1, better: 0,
};

/**
 * A reading older than this is shown as stale. A healthy feed is up to about
 * 2 hours old (the Routes quota allows one pass of the eight corridors about
 * every 2 hours), so this flags two or more missed passes, a broken pipeline
 * rather than an ordinary gap. The real age is always printed beside it.
 */
export const LIVE_STALE_MS = 6 * 60 * 60 * 1000;

export const newestLiveAt = (routes: LiveRoute[]): number | null =>
  routes.length ? Math.max(...routes.map(r => new Date(r.updated_at).getTime())) : null;

/** The verdict, age and live dot a traffic header shows, decided together. */
export interface TrafficHeader {
  /** Worst-first summary of the corridors that have a reading. */
  verdict: string;
  /** When Google last measured any corridor, or null with no readings. */
  at: number | null;
  /** Whether `at` is within LIVE_STALE_MS. */
  fresh: boolean;
}

export const trafficHeader = (routes: LiveRoute[], now = Date.now()): TrafficHeader => {
  // Severity-bearing rows only: a corridor whose reading failed has no verdict.
  const readings = routes.flatMap(r => (r.severity ? [{ severity: r.severity as Severity }] : []));
  const at = newestLiveAt(routes);
  return {
    verdict: verdict(readings),
    at,
    fresh: at !== null && now - at <= LIVE_STALE_MS,
  };
};

export const useLiveRoutes = () => {
  const [routes, setRoutes] = useState<LiveRoute[]>([]);
  const [loading, setLoading] = useState(true);
  /** The last load failed. Earlier routes, if any, are kept on screen. */
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data, error } = await supabase.from('traffic_live_routes').select('*');
      if (error) throw error;
      if (!data) return;

      // Worst first, then most abnormal, then most delayed.
      const rank = (r: LiveRoute) => (r.severity ? SEVERITY[r.severity].rank : -1);
      const odd  = (r: LiveRoute) => (r.vs_usual ? VS_USUAL_RANK[r.vs_usual] : -1);
      setRoutes(
        [...(data as LiveRoute[])].sort(
          (a, b) =>
            rank(b) - rank(a) ||
            odd(b) - odd(a) ||
            (extraMinutes(b) ?? 0) - (extraMinutes(a) ?? 0),
        ),
      );
      setFailed(false);
    } catch (err) {
      console.log('Live routes fetch error:', err);
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  return { routes, loading, failed, load };
};
