import { useMemo, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { LEAVING_REASONS, PAUSE_EXPLAINER, type LeavingReason } from '../lib/accountPause';
import { type as T, weight as W, space as S, radius as R } from '../theme/tokens';

/**
 * Settings → Delete Account. Offers pausing first, because testers asked for
 * a break that isn't deleting, then an optional reason, kept without the
 * account (account_deletions). The final "are you sure" is the caller's.
 */
export function DeleteAccountPage({
  onPause,
  onDelete,
  deleting,
}: {
  onPause: () => void;
  onDelete: (reason: LeavingReason | null) => void;
  deleting: boolean;
}) {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const [reason, setReason] = useState<LeavingReason | null>(null);

  return (
    <View>
      <Text style={styles.lead}>
        Deleting your account removes your profile, posts, vibes, comments and photos for good. It
        can't be undone.
      </Text>

      <View style={styles.pauseCard}>
        <View style={styles.pauseHeader}>
          <Ionicons name="pause-circle-outline" size={20} color={colors.primary} />
          <Text style={styles.pauseTitle}>Need a break instead?</Text>
        </View>
        <Text style={styles.pauseText}>
          Pause your account. {PAUSE_EXPLAINER} Sign in any time to come back.
        </Text>
        <TouchableOpacity
          style={styles.pauseButton}
          onPress={onPause}
          disabled={deleting}
          accessibilityRole="button"
          accessibilityLabel="Pause my account instead"
        >
          <Text style={styles.pauseButtonText}>Pause instead</Text>
        </TouchableOpacity>
      </View>

      <Text style={styles.sectionTitle}>Why are you leaving? (optional)</Text>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {LEAVING_REASONS.map((r) => {
          const selected = reason === r.key;
          return (
            <TouchableOpacity
              key={r.key}
              style={[styles.chip, selected && styles.chipSelected]}
              // A second tap clears it: the question is optional.
              onPress={() => setReason(selected ? null : r.key)}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={r.label}
            >
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{r.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
      <Text style={styles.note}>
        Your answer is kept without your name or account. It only tells us why people leave.
      </Text>

      <TouchableOpacity
        style={[styles.deleteButton, deleting && styles.disabled]}
        onPress={() => onDelete(reason)}
        disabled={deleting}
        accessibilityRole="button"
        accessibilityLabel="Delete my account"
      >
        {deleting ? (
          <ActivityIndicator color={colors.background} />
        ) : (
          <Text style={styles.deleteText}>Delete my account</Text>
        )}
      </TouchableOpacity>
    </View>
  );
}

const getStyles = (colors: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    lead: {
      fontSize: T.base,
      lineHeight: 22,
      color: colors.text,
      marginBottom: S.lg,
    },
    pauseCard: {
      backgroundColor: colors.cardBackground,
      borderRadius: R.md,
      borderWidth: 1,
      borderColor: colors.border,
      padding: S.lg,
      marginBottom: S.xxl,
      gap: S.sm,
    },
    pauseHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: S.sm,
    },
    pauseTitle: {
      fontSize: T.md,
      fontWeight: W.bold,
      color: colors.text,
    },
    pauseText: {
      fontSize: T.sm,
      lineHeight: 19,
      color: colors.textSecondary,
    },
    pauseButton: {
      alignSelf: 'flex-start',
      marginTop: S.xs,
      minHeight: 40,
      justifyContent: 'center',
      paddingHorizontal: S.lg,
      borderRadius: R.full,
      backgroundColor: colors.primary,
    },
    pauseButtonText: {
      fontSize: T.sm,
      fontWeight: W.bold,
      color: colors.background,
    },
    sectionTitle: {
      fontSize: T.xs,
      fontWeight: W.bold,
      color: colors.textSecondary,
      textTransform: 'uppercase',
      letterSpacing: 1,
      marginBottom: S.md,
    },
    chips: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: S.sm,
    },
    chip: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: S.md,
      borderRadius: R.full,
      borderWidth: 1,
      borderColor: colors.border,
      backgroundColor: colors.cardBackground,
    },
    chipSelected: {
      borderColor: colors.primary,
      backgroundColor: colors.primary,
    },
    chipText: {
      fontSize: T.sm,
      color: colors.text,
    },
    chipTextSelected: {
      color: colors.background,
      fontWeight: W.bold,
    },
    note: {
      fontSize: T.xs,
      lineHeight: 16,
      color: colors.textSecondary,
      marginTop: S.md,
      marginBottom: S.xxl,
    },
    deleteButton: {
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: R.md,
      backgroundColor: colors.error,
    },
    deleteText: {
      fontSize: T.base,
      fontWeight: W.bold,
      color: colors.background,
    },
    disabled: { opacity: 0.6 },
  });
