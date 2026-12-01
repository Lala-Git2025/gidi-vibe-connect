import { Alert, Linking } from 'react-native';
import { supabase } from '../config/supabase';

export const TERMS_URL = 'https://www.gidiconnect.com/terms';

/**
 * Users must be 18 or older and accept the Terms before they publish anything
 * (Apple 1.2, Google Play's UGC policy). New accounts accept on the sign-up
 * form. Accounts made before that, or any account the database has no record
 * for, are asked here the first time they post, comment, share a story,
 * create a community or write a review.
 *
 * The database is the real gate: restrictive INSERT policies on those five
 * tables refuse a row until profiles.terms_accepted_at is set, and only
 * handle_new_user or accept_terms() can set it (migration 20261201014931).
 * This prompt is what keeps a user from meeting that refusal as an error.
 *
 * Call it after the caller's own sign-in check. Resolves true when the user
 * has accepted, now or before; false when they backed out.
 */
let acceptedBy: string | null = null;

export async function ensureTermsAccepted(userId: string): Promise<boolean> {
  if (acceptedBy === userId) return true;

  const { data } = await supabase
    .from('profiles')
    .select('terms_accepted_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (data?.terms_accepted_at) {
    acceptedBy = userId;
    return true;
  }

  return new Promise<boolean>((resolve) => {
    Alert.alert(
      'Before you share',
      'Gidi Connect is for adults. Confirm that you are 18 or older and that you agree to the Terms of Service, including the Community rules on what can be posted.',
      [
        {
          text: 'Read the Terms',
          onPress: () => {
            Linking.openURL(TERMS_URL).catch(() => {});
            resolve(false);
          },
        },
        { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
        {
          text: "I'm 18+ and agree",
          onPress: async () => {
            const { error } = await supabase.rpc('accept_terms');
            if (error) {
              Alert.alert("Couldn't save that", 'Check your connection and try again.');
              resolve(false);
              return;
            }
            acceptedBy = userId;
            resolve(true);
          },
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
