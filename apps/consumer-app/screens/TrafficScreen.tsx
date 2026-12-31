import { useState, useCallback, useMemo } from 'react';
import { StyleSheet, Text, View, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { LoadError } from '../components/LoadError';
import { useFonts, Orbitron_900Black } from '@expo-google-fonts/orbitron';
import { type as T, space as S, gutter, tracking } from '../theme/tokens';
import { LiveRouteRow } from '../components/LiveRouteRow';
import { LiveDot } from '../components/LiveDot';
import { useLiveRoutes, trafficHeader, timeAgo } from '../lib/traffic';
import { useTabBarSpace } from '../lib/useTabBarSpace';

/**
 * Every curated corridor with its live Google reading, worst first. The radio
 * reports that sat under them ("Reported", "Reported earlier") were removed on
 * 2026-12-31; see lib/traffic.ts.
 */
export default function TrafficScreen() {
  const navigation = useNavigation();
  const { colors, activeTheme } = useTheme();
  const tabBarSpace = useTabBarSpace();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const { routes, loading, failed, load } = useLiveRoutes();
  const [refreshing, setRefreshing] = useState(false);

  const [fontsLoaded] = useFonts({ Orbitron_900Black });

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (!fontsLoaded) return null;

  const nothing = routes.length === 0;
  const head = trafficHeader(routes);

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style={activeTheme === 'dark' ? 'light' : 'dark'} />

      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          accessibilityLabel="Go back"
          accessibilityRole="button"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Ionicons name="arrow-back" size={22} color={colors.primary} />
        </TouchableOpacity>
        <Text style={styles.appName}>TRAFFIC</Text>
        <View style={{ width: 22 }} />
      </View>

      <ScrollView
        contentContainerStyle={{ paddingBottom: tabBarSpace }}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />
        }
      >
        <View style={styles.titleSection}>
          <Text style={styles.title}>Lagos Traffic</Text>
          {!nothing && (
            <View style={styles.titleMeta}>
              <Text style={styles.verdict}>{head.verdict}</Text>
              {head.at !== null && (
                <View style={styles.freshness}>
                  {head.fresh && <LiveDot color={colors.live} />}
                  <Text style={styles.freshnessText}>{timeAgo(head.at)}</Text>
                </View>
              )}
            </View>
          )}
        </View>

        {loading ? (
          <ActivityIndicator size="large" color={colors.primary} style={{ marginTop: S.huge }} />
        ) : nothing && failed ? (
          <LoadError message="Couldn't load traffic" onRetry={load} />
        ) : nothing ? (
          <View style={styles.empty}>
            <Ionicons name="car-outline" size={44} color={colors.textFaint} />
            <Text style={styles.emptyTitle}>No readings right now</Text>
            <Text style={styles.emptyBody}>
              Nothing has come through yet. Pull down to check again.
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.section}>
              <View style={styles.sectionHead}>
                <Text style={styles.sectionLabel}>Right now</Text>
                {head.at !== null && (
                  <Text style={styles.sectionMeta}>via Google · {timeAgo(head.at)}</Text>
                )}
              </View>
              {!head.fresh && (
                <Text style={styles.sectionNote}>
                  This reading is older than it should be. The live check may not have run recently.
                </Text>
              )}
              <View style={styles.rows}>
                {routes.map(route => <LiveRouteRow key={route.route_key} route={route} />)}
              </View>
            </View>

            <Text style={styles.source}>Live times via Google.</Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const getStyles = (colors: any) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: gutter,
    paddingVertical: S.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  },
  appName: {
    fontSize: T.base,
    fontFamily: 'Orbitron_900Black',
    color: colors.primary,
    letterSpacing: 2,
  },

  titleSection: { paddingHorizontal: gutter, paddingTop: S.xxl, paddingBottom: S.xl },
  title: {
    fontSize: T.xl,
    fontWeight: '900',
    color: colors.text,
    letterSpacing: tracking.tight,
  },
  titleMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: S.md,
    marginTop: S.xs,
  },
  verdict: { flex: 1, fontSize: T.sm, color: colors.textMuted },
  freshness: { flexDirection: 'row', alignItems: 'center', gap: S.xs },
  freshnessText: { fontSize: T.xs, fontWeight: '700', color: colors.textMuted },

  section: { marginBottom: S.xxxl },
  sectionHead: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    paddingHorizontal: gutter,
    marginBottom: S.md,
  },
  sectionLabel: {
    fontSize: T.xs,
    fontWeight: '800',
    color: colors.textFaint,
    letterSpacing: tracking.label,
    textTransform: 'uppercase',
    paddingHorizontal: gutter,
    marginBottom: S.md,
  },
  sectionMeta: { fontSize: T.xs, fontWeight: '600', color: colors.textFaint },
  sectionNote: {
    fontSize: T.xs,
    color: colors.textFaint,
    paddingHorizontal: gutter,
    marginTop: -S.sm,
    marginBottom: S.md,
  },
  rows: { paddingHorizontal: gutter, gap: S.sm },

  empty: { alignItems: 'center', paddingHorizontal: S.xxxl, paddingTop: S.huge, gap: S.md },
  emptyTitle: { fontSize: T.md, fontWeight: '700', color: colors.text },
  emptyBody: {
    fontSize: T.sm,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: T.sm * 1.45,
  },

  source: {
    fontSize: T.xs,
    color: colors.textFaint,
    paddingHorizontal: gutter,
    lineHeight: T.xs * 1.5,
  },
});
