import { Alert } from 'react-native';
import { supabase } from '../config/supabase';

// Email confirmation (audit SEC-10). When Auth's "Confirm email" setting is on,
// a new account cannot sign in until its owner clicks the link we email them,
// which proves they control the address they registered.

/**
 * Where a confirmation link lands. It is a web page rather than the app
 * because the link is often opened on a laptop, and all it has to do is
 * confirm the address. Must be listed in Auth → URL Configuration → Redirect
 * URLs, or Supabase falls back to the Site URL.
 */
export const EMAIL_CONFIRMED_URL = 'https://www.gidiconnect.com/email-confirmed';

/** Supabase's refusal for a password sign-in on an unconfirmed account. */
export function isEmailNotConfirmed(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === 'email_not_confirmed' || (typeof message === 'string' && /email not confirmed/i.test(message));
}

/** Send the confirmation email again and tell the user how it went. */
export async function resendConfirmation(email: string): Promise<void> {
  const address = email.trim();
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: address,
    options: { emailRedirectTo: EMAIL_CONFIRMED_URL },
  });
  if (error) {
    Alert.alert("Couldn't send it", error.message);
  } else {
    Alert.alert('Sent', `A new confirmation link is on its way to ${address}.`);
  }
}
