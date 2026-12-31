/**
 * Followers and following lists: the rules the profile sheet draws by.
 *
 * Who may see an account's lists is decided by the database, in
 * can_view_connections() and profile_connections() (migration
 * 20261231205841): your own lists, a public account's, and a private
 * account's once you are its accepted follower. canSeeConnections() below
 * mirrors that rule only to choose what the screen says, a lock rather than
 * an empty list. If the two ever disagree the database wins, and the list
 * simply comes back empty.
 *
 * Nothing here touches the network, so the rules run under vitest.
 */
import type { FollowState } from './social';

export type ConnectionKind = 'followers' | 'following';

/** One person in a followers or following list. */
export interface Connection {
  user_id: string;
  full_name: string | null;
  username: string | null;
  avatar_url: string | null;
  is_private: boolean;
  /** When the follow began; the list is newest first and pages by this. */
  connected_at: string;
  /** Where the signed-in viewer stands with this person. */
  follow_state: FollowState;
}

/** One page of a list. The database caps a page at 100. */
export const CONNECTIONS_PAGE = 50;

/**
 * Follow-button label. "Requested" is not "Following": the request is with
 * the other person.
 */
export const followLabel = (state: FollowState): string =>
  state === 'accepted' ? 'Following' : state === 'pending' ? 'Requested' : 'Follow';

/** Whether the viewer may see an account's lists. See the file header. */
export const canSeeConnections = (o: {
  signedIn: boolean;
  isSelf: boolean;
  isPrivate: boolean;
  followState: FollowState;
}): boolean => o.signedIn && (o.isSelf || !o.isPrivate || o.followState === 'accepted');

/**
 * What tapping a follow button asks for, shown until the database answers.
 * Following or Requested taps undo (unfollow, or withdraw the request). A new
 * follow of a private account lands as a request; the database sets the real
 * status, so this is only the guess.
 */
export const nextFollowState = (current: FollowState, targetIsPrivate: boolean): FollowState =>
  current !== 'none' ? 'none' : targetIsPrivate ? 'pending' : 'accepted';

/**
 * How someone's follower count moves when the viewer goes from one state to
 * another. Only accepted follows count, so a request moves nothing.
 */
export const followerDelta = (from: FollowState, to: FollowState): number =>
  (to === 'accepted' ? 1 : 0) - (from === 'accepted' ? 1 : 0);

/**
 * Adds the next page to the rows already held. A follow made between two
 * page loads can shift a person onto the next page, so anyone already listed
 * is left where they are rather than shown twice.
 */
export const appendPage = (held: Connection[], page: Connection[]): Connection[] => {
  const seen = new Set(held.map((c) => c.user_id));
  return [...held, ...page.filter((c) => !seen.has(c.user_id))];
};

/** A full page means there may be another one. */
export const mayHaveMore = (pageLength: number): boolean => pageLength >= CONNECTIONS_PAGE;

/** The name a row shows: full name, else @username, else a placeholder. */
export const displayName = (p: { full_name: string | null; username: string | null }): string =>
  p.full_name?.trim() || (p.username ? `@${p.username}` : 'User');
