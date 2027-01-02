import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../config/supabase';
import { useAuthUserId } from '../lib/authUser';
import { onAccountPaused } from '../lib/accountPause';
import { useTheme } from '../contexts/ThemeContext';
import { type as T, weight as W, space as S, radius as R } from '../theme/tokens';

/**
 * Shows "Your account is paused" in place of the app while the signed-in
 * account is paused (lib/accountPause.ts). Pausing signs the account out on
 * every device, so this is what someone sees when they sign back in, or on a
 * device that was still signed in at the time.
 *
 * The check runs alongside the app, not before it: almost nobody is paused,
 * and a slow network must not delay everyone's launch. If the check fails the
 * app carries on; a paused account stays hidden from others either way,
 * because that is enforced by the database.
 */
export function AccountPausedGate({ children }: { children: ReactNode }) {
  const userId = useAuthUserId();
  const [pausedId, setPausedId] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) {
      setPausedId(null);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from('profiles')
          .select('paused_at')
          .eq('user_id', userId)
          .maybeSingle();
        if (cancelled || error) return;
        setPausedId(data?.paused_at ? userId : null);
      } catch {
        // Let the app through; see above.
      }
    })();
    // Pausing couldn't sign this phone out (offline), so the account is the
    // same one and the check above won't run again.
    const stopListening = onAccountPaused(() => {
      if (!cancelled) setPausedId(userId);
    });
    return () => {
      cancelled = true;
      stopListening();
    };
  }, [userId]);

  if (userId && pausedId === userId) {
    return <AccountPaused onReactivated={() => setPausedId(null)} />;
  }
  return <>{children}</>;
}

function AccountPaused({ onReactivated }: { onReactivated: () => void }) {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const [busy, setBusy] = useState<'reactivate' | 'signout' | null>(null);

  const reactivate = async () => {
    setBusy('reactivate');
    const { error } = await supabase.rpc('resume_account');
    setBusy(null);
    if (error) {
      Alert.alert("Couldn't reactivate your account", 'Check your connection and try again.');
      return;
    }
    onReactivated();
    Alert.alert("You're back", 'Your profile, posts and vibes are visible again.');
  };

  // This phone only, as Settings' Sign Out does. The gate goes away by
  // itself once there is no signed-in account.
  const signOut = async () => {
    setBusy('signout');
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) {
      setBusy(null);
      Alert.alert("Couldn't sign out", 'Please try again.');
    }
  };

  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.body}>
        <Ionicons name="pause-circle-outline" size={56} color={colors.primary} />
        <Text style={styles.title} accessibilityRole="header">
          Your account is paused
        </Text>
        <Text style={styles.text}>
          Nobody can see your profile, posts, vibes or comments while it's paused. Reactivate to bring
          everything back, just as you left it.
        </Text>
        <TouchableOpacity
          style={[styles.primaryButton, busy !== null && styles.disabled]}
          onPress={reactivate}
          disabled={busy !== null}
          accessibilityRole="button"
          accessibilityLabel="Reactivate my account"
        >
          {busy === 'reactivate' ? (
            <ActivityIndicator color={colors.background} />
          ) : (
            <Text style={styles.primaryText}>Reactivate my account</Text>
          )}
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.secondaryButton}
          onPress={signOut}
          disabled={busy !== null}
          accessibilityRole="button"
          accessibilityLabel="Sign out"
        >
          <Text style={styles.secondaryText}>Sign out</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

const getStyles = (colors: ReturnType<typeof useTheme>['colors']) =>
  StyleSheet.create({
    screen: { flex: 1, backgroundColor: colors.background },
    body: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: S.xxl,
      gap: S.md,
    },
    title: {
      fontSize: T.lg,
      fontWeight: W.bold,
      color: colors.text,
      textAlign: 'center',
      marginTop: S.sm,
    },
    text: {
      fontSize: T.base,
      lineHeight: 22,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    primaryButton: {
      marginTop: S.lg,
      minWidth: 240,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: S.xxxl,
      borderRadius: R.full,
      backgroundColor: colors.primary,
    },
    primaryText: {
      fontSize: T.base,
      fontWeight: W.bold,
      color: colors.background,
    },
    secondaryButton: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: S.xl,
    },
    secondaryText: {
      fontSize: T.base,
      fontWeight: W.medium,
      color: colors.textSecondary,
    },
    disabled: { opacity: 0.6 },
  });
