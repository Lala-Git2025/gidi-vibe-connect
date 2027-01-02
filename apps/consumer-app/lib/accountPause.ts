/**
 * Pausing an account, and the reasons offered when deleting one.
 *
 * A paused account is hidden from everyone but its owner and admins: its
 * profile, posts, vibes and comments, and it drops out of search, People and
 * follower lists (migration account_pause_and_leaving_reasons). Nothing is
 * deleted. The app signs it out on every device, and when it signs in again
 * AccountPausedGate offers Reactivate.
 *
 * No supabase import here, so the tests can load it.
 */

/**
 * Offered on the delete page. The keys must match the database's
 * profiles_leaving_reason_check (a test reads the migration to check).
 * The reason is kept without the account: see account_deletions.
 */
export const LEAVING_REASONS = [
  { key: 'break', label: 'I need a break' },
  { key: 'not_useful', label: "It's not useful to me" },
  { key: 'few_people', label: 'Not enough people I know use it' },
  { key: 'privacy', label: 'Privacy concerns' },
  { key: 'not_working', label: "Something isn't working" },
  { key: 'other', label: 'Something else' },
] as const;

export type LeavingReason = (typeof LEAVING_REASONS)[number]['key'];

/** The same rules Settings states, in one place for both Alert and hint. */
export const PAUSE_EXPLAINER =
  "Nobody will see your profile, posts, vibes or comments while it's paused. Nothing is deleted and your followers stay.";

type SignOutScope = 'global' | 'local';
type AuthLike = {
  signOut: (options: { scope: SignOutScope }) => Promise<{ error: unknown }>;
};

/**
 * Signs the account out on every device, falling back to this phone alone.
 * Any other device still signed in shows the paused screen the next time the
 * app opens there.
 *
 * 'failed' means this phone is still signed in: supabase-js (auth-js 2.93)
 * asks the server even for a local sign-out and keeps the session when it
 * can't reach it. The caller then shows the paused screen, which has its own
 * Sign out.
 */
export async function signOutEverywhere(auth: AuthLike): Promise<SignOutScope | 'failed'> {
  const { error } = await auth.signOut({ scope: 'global' });
  if (!error) return 'global';
  const { error: localError } = await auth.signOut({ scope: 'local' });
  return localError ? 'failed' : 'local';
}

// AccountPausedGate checks whenever the signed-in account changes. When
// pausing couldn't sign this phone out, the account hasn't changed, so the
// pause is announced instead.
const pausedListeners = new Set<() => void>();

export function onAccountPaused(listener: () => void): () => void {
  pausedListeners.add(listener);
  return () => {
    pausedListeners.delete(listener);
  };
}

export function announceAccountPaused(): void {
  pausedListeners.forEach((listener) => listener());
}
