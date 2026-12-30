import { useEffect, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity } from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { LoadError } from './LoadError';
import { type as T, space as S, gutter, tracking } from '../theme/tokens';
import { TrafficRow } from './TrafficRow';
import { LiveRouteRow } from './LiveRouteRow';
import { LiveDot } from './LiveDot';
import {
  useTrafficReports, useLiveRoutes, trafficHeader, timeAgo, shortDate,
  newestLiveAt, LIVE_STALE_MS, type TrafficReport,
} from '../lib/traffic';

const REFRESH_INTERVAL = 5 * 60 * 1000;
const PREVIEW_COUNT = 3;

/**
 * Home's traffic band, now two signals in one place.
 *
 * "Right now" is the worst of the curated corridors by live Google travel
 * time — always fresh, never explains itself. Beneath it, the radio reports:
 * the route that matters most as a hero card, two more under it, and a way
 * through to the rest. Those explain WHY, but only when someone has posted.
 * Home shows one live row, not all eight, so the band stays the size it was
 * after the declutter.
 */
export const TrafficAlert = () => {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const { fresh, earlier, all, newestAt, silent, loading: reportsLoading, failed: reportsFailed, load: loadReports } = useTrafficReports();
  const { routes, loading: liveLoading, failed: liveFailed, load: loadLive } = useLiveRoutes();

  const load = useCallback(() => { loadReports(); loadLive(); }, [loadReports, loadLive]);

  useEffect(() => {
    const interval = setInterval(load, REFRESH_INTERVAL);
    return () => clearInterval(interval);
  }, [load]);

  // Refetch on focus — otherwise reports written between mount and the next
  // interval tick stay invisible until then.
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (reportsLoading && liveLoading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={styles.loadingText}>Checking the roads…</Text>
      </View>
    );
  }

  if (all.length === 0 && routes.length === 0) {
    // Nothing to show because a load failed is different from a quiet road
    // network: say so here rather than letting the band silently vanish.
    if (reportsFailed || liveFailed) {
      return (
        <View style={{ paddingHorizontal: gutter }}>
          <LoadError compact message="Couldn't check the roads." onRetry={load} />
        </View>
      );
    }
    return null;
  }

  // Prefer current reports. Only fall back to older ones when there is nothing
  // current, and say so when that happens rather than passing them off as now.
  const showingFresh = fresh.length > 0;
  const group: TrafficReport[] = showingFresh ? fresh : earlier;
  const [lead, ...rest] = group.slice(0, PREVIEW_COUNT);

  const liveAt = newestLiveAt(routes);
  const liveFresh = liveAt !== null && Date.now() - liveAt <= LIVE_STALE_MS;

  // The verdict summarises the live corridors when there are any — they are the
  // complete, objective picture, where radio reports only cover what got
  // posted — and the age beside it now dates *that* source. It used to be the
  // max of both, which read "9m ago" with a lit dot over an 11h-old report.
  const head = trafficHeader(routes, group, newestAt);

  const worstLive = routes[0]; // sorted worst-first by the hook
  const sources = [routes.length ? 'Google' : null, all[0]?.source_name ?? null].filter(Boolean).join(' · ');

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.title}>
            Lagos <Text style={styles.titleAccent}>Traffic</Text>
          </Text>
          {!!head.verdict && <Text style={styles.verdict}>{head.verdict}</Text>}
        </View>
        <View style={styles.freshness}>
          {head.fresh && <LiveDot color={colors.live} />}
          <Text style={styles.freshnessText}>{head.at === null ? '' : timeAgo(head.at)}</Text>
        </View>
      </View>

      {worstLive && (
        <View style={styles.liveBlock}>
          <Text style={styles.eyebrow}>
            Right now{liveFresh ? '' : ' · reading is old'}
          </Text>
          <LiveRouteRow route={worstLive} compact />
        </View>
      )}

      {silent && (
        <Text style={styles.staleNote}>
          No radio reports since {shortDate(silent.since)}.
        </Text>
      )}

      {all.length > 0 && (
        <>
          {!showingFresh && (
            <Text style={styles.staleNote}>
              Nothing reported in the last few hours. Showing earlier reports.
            </Text>
          )}
          <View style={styles.rows}>
            {lead && <TrafficRow report={lead} index={0} variant="hero" />}
            {rest.map((report, i) => <TrafficRow key={report.id} report={report} index={i + 1} />)}
          </View>
        </>
      )}

      <View style={styles.footer}>
        <TouchableOpacity
          style={styles.allRoutes}
          onPress={() => (navigation as any).navigate('Traffic')}
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="See all traffic"
        >
          <Text style={styles.allRoutesText}>All traffic</Text>
          <Ionicons name="arrow-forward" size={16} color={colors.primary} />
        </TouchableOpacity>
        {!!sources && <Text style={styles.source} numberOfLines={1}>via {sources}</Text>}
      </View>
    </View>
  );
};

const getStyles = (colors: any) => StyleSheet.create({
  container: { marginBottom: S.xxl },
  loading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.sm,
    paddingHorizontal: gutter,
    marginBottom: S.xxl,
  },
  loadingText: { fontSize: T.sm, color: colors.textMuted },

  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: S.md,
    paddingHorizontal: gutter,
    marginBottom: S.md,
  },
  headerText: { flex: 1 },
  title: {
    fontSize: T.lg,
    fontWeight: '800',
    color: colors.text,
    letterSpacing: tracking.tight,
  },
  titleAccent: { color: colors.primary },
  verdict: { fontSize: T.sm, color: colors.textMuted, marginTop: S.xxs },

  freshness: { flexDirection: 'row', alignItems: 'center', gap: S.xs, paddingTop: S.xxs },
  freshnessText: { fontSize: T.xs, fontWeight: '700', color: colors.textMuted },

  liveBlock: { paddingHorizontal: gutter, marginBottom: S.md, gap: S.sm },
  eyebrow: {
    fontSize: T.xs,
    fontWeight: '800',
    color: colors.textFaint,
    letterSpacing: tracking.label,
    textTransform: 'uppercase',
  },

  staleNote: {
    fontSize: T.xs,
    color: colors.textFaint,
    paddingHorizontal: gutter,
    marginBottom: S.md,
    lineHeight: T.xs * 1.4,
  },

  rows: { paddingHorizontal: gutter, gap: S.sm },

  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: S.md,
    paddingHorizontal: gutter,
    paddingTop: S.md,
  },
  allRoutes: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
  allRoutesText: { fontSize: T.sm, fontWeight: '700', color: colors.primary },
  source: { flex: 1, textAlign: 'right', fontSize: T.xs, color: colors.textFaint },
});
