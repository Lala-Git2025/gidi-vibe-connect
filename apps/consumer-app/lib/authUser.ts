import { useSyncExternalStore } from 'react';
import { supabase } from '../config/supabase';

/**
 * The signed-in user's id, kept current from supabase's auth events.
 *
 * Bottom tabs stay mounted, so a screen that reads the user once on mount
 * keeps showing whoever was signed in at that moment: sign in after visiting
 * Social as a guest and it stays a guest until the app restarts. Screens that
 * need to follow the account use this id as a React key, which remounts them
 * on sign-in, sign-out or account switch.
 *
 * `undefined` until supabase has reported the stored session; `null` for a guest.
 */
let userId: string | null | undefined;
const listeners = new Set<() => void>();

supabase.auth.onAuthStateChange((_event, session) => {
  const next = session?.user?.id ?? null;
  if (next === userId) return;
  userId = next;
  listeners.forEach((l) => l());
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useAuthUserId(): string | null | undefined {
  return useSyncExternalStore(subscribe, () => userId);
}

/** A React key that changes whenever the signed-in account does. */
export function useAuthKey(): string {
  const id = useAuthUserId();
  return id === undefined ? 'pending' : id ?? 'guest';
}
