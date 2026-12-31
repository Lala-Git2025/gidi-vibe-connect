import { useEffect, useCallback, useMemo } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, TouchableOpacity } from 'react-native';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { LoadError } from './LoadError';
import { type as T, space as S, gutter, tracking } from '../theme/tokens';
import { LiveRouteRow } from './LiveRouteRow';
import { LiveDot } from './LiveDot';
import { useLiveRoutes, trafficHeader, timeAgo } from '../lib/traffic';

const REFRESH_INTERVAL = 5 * 60 * 1000;
const PREVIEW_COUNT = 3;

/**
 * Home's traffic band: the three worst of the eight corridors, by live Google
 * travel time, with a way through to all of them. Three rows keep the band the
 * size it was when it also carried the radio reports (removed 2026-12-31).
 */
export const TrafficAlert = () => {
  const { colors } = useTheme();
  const navigation = useNavigation();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const { routes, loading, failed, load } = useLiveRoutes();

  useEffect(() => {
    const interval = setInterval(load, REFRESH_INTERVAL);
    return () => clearInterval(interval);
  }, [load]);

  // Refetch on focus: otherwise readings written between mount and the next
  // interval tick stay invisible until then.
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (loading) {
    return (
      <View style={styles.loading}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={styles.loadingText}>Checking the roads…</Text>
      </View>
    );
  }

  if (routes.length === 0) {
    // Nothing to show because a load failed is different from no readings:
    // say so here rather than letting the band silently vanish.
    if (failed) {
      return (
        <View style={{ paddingHorizontal: gutter }}>
          <LoadError compact message="Couldn't check the roads." onRetry={load} />
        </View>
      );
    }
    return null;
  }

  const head = trafficHeader(routes);
  const preview = routes.slice(0, PREVIEW_COUNT); // sorted worst-first by the hook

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

      {!head.fresh && (
        <Text style={styles.staleNote}>
          These readings are older than they should be. The live check may not have run recently.
        </Text>
      )}

      <View style={styles.rows}>
        {preview.map(route => <LiveRouteRow key={route.route_key} route={route} compact />)}
      </View>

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
        <Text style={styles.source} numberOfLines={1}>via Google</Text>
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
