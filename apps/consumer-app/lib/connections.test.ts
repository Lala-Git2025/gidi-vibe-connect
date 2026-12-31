import { describe, expect, it } from 'vitest';
import {
  CONNECTIONS_PAGE,
  appendPage,
  canSeeConnections,
  displayName,
  followLabel,
  followerDelta,
  mayHaveMore,
  nextFollowState,
  type Connection,
} from './connections';

const person = (user_id: string, extra: Partial<Connection> = {}): Connection => ({
  user_id,
  full_name: `Person ${user_id}`,
  username: null,
  avatar_url: null,
  is_private: false,
  connected_at: '2026-12-31T12:00:00Z',
  follow_state: 'none',
  ...extra,
});

describe('canSeeConnections', () => {
  const base = { signedIn: true, isSelf: false, isPrivate: false, followState: 'none' as const };

  it('shows nothing to a guest, even for a public account', () => {
    expect(canSeeConnections({ ...base, signedIn: false })).toBe(false);
  });

  it('shows anyone their own lists, private or not', () => {
    expect(canSeeConnections({ ...base, isSelf: true, isPrivate: true })).toBe(true);
  });

  it("shows a public account's lists to anyone signed in", () => {
    expect(canSeeConnections(base)).toBe(true);
  });

  it("keeps a private account's lists for its accepted followers", () => {
    expect(canSeeConnections({ ...base, isPrivate: true })).toBe(false);
    expect(canSeeConnections({ ...base, isPrivate: true, followState: 'pending' })).toBe(false);
    expect(canSeeConnections({ ...base, isPrivate: true, followState: 'accepted' })).toBe(true);
  });
});

describe('nextFollowState', () => {
  it('follows a public account outright', () => {
    expect(nextFollowState('none', false)).toBe('accepted');
  });

  it('asks a private account', () => {
    expect(nextFollowState('none', true)).toBe('pending');
  });

  it('undoes a follow or a request', () => {
    expect(nextFollowState('accepted', false)).toBe('none');
    expect(nextFollowState('pending', true)).toBe('none');
  });
});

describe('followerDelta', () => {
  it('counts accepted follows only', () => {
    expect(followerDelta('none', 'accepted')).toBe(1);
    expect(followerDelta('accepted', 'none')).toBe(-1);
    expect(followerDelta('none', 'pending')).toBe(0);
    expect(followerDelta('pending', 'none')).toBe(0);
    expect(followerDelta('pending', 'accepted')).toBe(1);
    expect(followerDelta('accepted', 'accepted')).toBe(0);
  });
});

describe('appendPage', () => {
  it('adds the next page after the rows already held', () => {
    const rows = appendPage([person('a'), person('b')], [person('c')]);
    expect(rows.map((r) => r.user_id)).toEqual(['a', 'b', 'c']);
  });

  it('never lists someone twice', () => {
    const rows = appendPage([person('a'), person('b')], [person('b'), person('c')]);
    expect(rows.map((r) => r.user_id)).toEqual(['a', 'b', 'c']);
  });
});

describe('mayHaveMore', () => {
  it('expects another page only after a full one', () => {
    expect(mayHaveMore(CONNECTIONS_PAGE)).toBe(true);
    expect(mayHaveMore(CONNECTIONS_PAGE - 1)).toBe(false);
    expect(mayHaveMore(0)).toBe(false);
  });
});

describe('labels', () => {
  it('names the three follow states', () => {
    expect(followLabel('none')).toBe('Follow');
    expect(followLabel('pending')).toBe('Requested');
    expect(followLabel('accepted')).toBe('Following');
  });

  it('falls back from full name to username to a placeholder', () => {
    expect(displayName({ full_name: '  Ada  ', username: 'ada' })).toBe('Ada');
    expect(displayName({ full_name: ' ', username: 'ada' })).toBe('@ada');
    expect(displayName({ full_name: null, username: null })).toBe('User');
  });
});
