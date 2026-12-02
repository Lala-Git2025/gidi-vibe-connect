import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { type as T, weight as W, space as S, radius as R } from '../theme/tokens';

/**
 * What a screen shows when its data failed to load. It is deliberately not
 * the empty state: "No venues found" is only true when the query succeeded.
 * On flaky mobile data every discovery screen used to tell people Lagos had
 * no venues, no matches, no traffic and no news (CORE-05), and support could
 * not tell an outage from an empty table.
 *
 * Screens that already hold data from an earlier load keep showing it and
 * do not render this; it is for when there is nothing good to show.
 */
type Props = {
  /** What failed, e.g. "Couldn't load venues". */
  message: string;
  onRetry: () => void;
  /** A single line for bands and rails inside a larger screen. */
  compact?: boolean;
};

export function LoadError({ message, onRetry, compact = false }: Props) {
  const { colors } = useTheme();

  if (compact) {
    return (
      <View style={[styles.compact, { borderColor: colors.border }]} accessibilityRole="alert">
        <Ionicons name="cloud-offline-outline" size={18} color={colors.textSecondary} />
        <Text style={[styles.compactText, { color: colors.textSecondary }]} numberOfLines={2}>
          {message}
        </Text>
        <TouchableOpacity
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel="Try again"
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Text style={[styles.retryText, { color: colors.primary }]}>Retry</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={styles.full} accessibilityRole="alert">
      <Ionicons name="cloud-offline-outline" size={44} color={colors.textSecondary} />
      <Text style={[styles.title, { color: colors.text }]}>{message}</Text>
      <Text style={[styles.body, { color: colors.textSecondary }]}>
        Check your connection and try again.
      </Text>
      <TouchableOpacity
        onPress={onRetry}
        style={[styles.button, { borderColor: colors.primary }]}
        accessibilityRole="button"
        accessibilityLabel="Try again"
      >
        <Text style={[styles.retryText, { color: colors.primary }]}>Try again</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  full: {
    alignItems: 'center',
    paddingVertical: S.huge,
    paddingHorizontal: S.xxl,
    gap: S.sm,
  },
  title: {
    fontSize: T.md,
    fontWeight: W.bold,
    textAlign: 'center',
    marginTop: S.xs,
  },
  body: {
    fontSize: T.sm,
    textAlign: 'center',
  },
  button: {
    marginTop: S.md,
    paddingVertical: S.sm,
    paddingHorizontal: S.xl,
    borderRadius: R.full,
    borderWidth: 1,
  },
  retryText: {
    fontSize: T.sm,
    fontWeight: W.bold,
  },
  compact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: S.sm,
    paddingVertical: S.md,
    paddingHorizontal: S.lg,
    borderRadius: R.md,
    borderWidth: 1,
  },
  compactText: {
    flex: 1,
    fontSize: T.sm,
  },
});
