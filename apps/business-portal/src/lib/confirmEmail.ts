import { supabase } from './supabase';

// Email confirmation (audit SEC-10). When Auth's "Confirm email" setting is on,
// a new account cannot sign in until its owner clicks the link we email them,
// which proves they control the address they registered.

/** Where a confirmation link lands: Login, which forwards to the dashboard. */
export const confirmRedirect = () => `${window.location.origin}/login`;

/** Supabase's refusal for a password sign-in on an unconfirmed account. */
export function isEmailNotConfirmed(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return code === 'email_not_confirmed' || (typeof message === 'string' && /email not confirmed/i.test(message));
}

/** Send the confirmation email again. Rate-limited by Supabase per address. */
export async function resendConfirmation(email: string): Promise<{ error: Error | null }> {
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: email.trim(),
    options: { emailRedirectTo: confirmRedirect() },
  });
  return { error };
}
