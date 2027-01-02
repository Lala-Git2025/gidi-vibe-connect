import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  LEAVING_REASONS,
  announceAccountPaused,
  onAccountPaused,
  signOutEverywhere,
} from './accountPause';

// .href: the app's DOM URL type and node's differ, and a string suits both.
const MIGRATIONS = fileURLToPath(new URL('../../../supabase/migrations/', import.meta.url).href);

describe('LEAVING_REASONS', () => {
  // A key the database doesn't accept fails set_leaving_reason, and the
  // deletion goes ahead without a reason, so a mismatch would lose data
  // quietly rather than break anything visible.
  it('offers exactly the reasons the database accepts, in the same order', () => {
    const file = readdirSync(MIGRATIONS).find((f) =>
      f.endsWith('_account_pause_and_leaving_reasons.sql'),
    );
    expect(file, 'the account pause migration').toBeTruthy();

    const sql = readFileSync(join(MIGRATIONS, file as string), 'utf8');
    const check = sql.match(/leaving_reason IN \(([^)]*)\)/);
    expect(check, 'profiles_leaving_reason_check').not.toBeNull();

    const dbKeys = [...(check as RegExpMatchArray)[1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(LEAVING_REASONS.map((r) => r.key)).toEqual(dbKeys);
  });

  it('gives every reason its own label', () => {
    const labels = LEAVING_REASONS.map((r) => r.label.trim());
    expect(labels.every((l) => l.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('signOutEverywhere', () => {
  it('signs out every device when the server answers', async () => {
    const signOut = vi.fn().mockResolvedValue({ error: null });
    await expect(signOutEverywhere({ signOut })).resolves.toBe('global');
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(signOut).toHaveBeenCalledWith({ scope: 'global' });
  });

  it('still signs this phone out when the global sign-out fails', async () => {
    const signOut = vi
      .fn()
      .mockResolvedValueOnce({ error: new Error('Server error') })
      .mockResolvedValueOnce({ error: null });
    await expect(signOutEverywhere({ signOut })).resolves.toBe('local');
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(signOut).toHaveBeenNthCalledWith(2, { scope: 'local' });
  });

  // Offline, supabase-js keeps the session even for a local sign-out.
  it('says so when this phone is still signed in', async () => {
    const offline = { error: new Error('Network request failed') };
    const signOut = vi.fn().mockResolvedValue(offline);
    await expect(signOutEverywhere({ signOut })).resolves.toBe('failed');
  });
});

describe('announceAccountPaused', () => {
  it('reaches every listener until it unsubscribes', () => {
    const a = vi.fn();
    const b = vi.fn();
    const stopA = onAccountPaused(a);
    const stopB = onAccountPaused(b);
    announceAccountPaused();
    stopA();
    announceAccountPaused();
    stopB();
    expect(a).toHaveBeenCalledTimes(1);
    expect(b).toHaveBeenCalledTimes(2);
  });
});
