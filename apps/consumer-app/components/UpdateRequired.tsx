import { View, Text, TouchableOpacity, StyleSheet, Linking } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { type as T, weight as W, space as S, radius as R } from '../theme/tokens';

/**
 * Shown instead of the whole app when this build is older than the minimum an
 * admin has set (lib/appVersion.ts). There is deliberately no "later": the
 * minimum exists to retire builds that can no longer work properly.
 */
export function UpdateRequired({ storeUrl, message }: { storeUrl: string | null; message: string | null }) {
  const { colors } = useTheme();
  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: colors.background }]}>
      <View style={styles.body} accessibilityRole="alert">
        <Ionicons name="arrow-up-circle-outline" size={56} color={colors.primary} />
        <Text style={[styles.title, { color: colors.text }]}>Update Gidi Connect</Text>
        <Text style={[styles.text, { color: colors.textSecondary }]}>
          {message ?? 'This version is no longer supported. Update to the latest version to keep using Gidi Connect.'}
        </Text>
        {storeUrl ? (
          <TouchableOpacity
            onPress={() => Linking.openURL(storeUrl)}
            style={[styles.button, { backgroundColor: colors.primary }]}
            accessibilityRole="button"
            accessibilityLabel="Update the app"
          >
            <Text style={[styles.buttonText, { color: colors.background }]}>Update</Text>
          </TouchableOpacity>
        ) : (
          <Text style={[styles.text, { color: colors.textSecondary }]}>
            Open your app store to update.
          </Text>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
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
    textAlign: 'center',
    marginTop: S.sm,
  },
  text: {
    fontSize: T.base,
    textAlign: 'center',
  },
  button: {
    marginTop: S.lg,
    paddingVertical: S.md,
    paddingHorizontal: S.xxxl,
    borderRadius: R.full,
  },
  buttonText: {
    fontSize: T.base,
    fontWeight: W.bold,
  },
});
