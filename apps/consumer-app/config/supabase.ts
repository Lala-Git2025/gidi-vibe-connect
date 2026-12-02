import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';

// Supabase configuration.
// Exported because lib/uploadFile.ts talks to the Storage REST endpoint
// directly — supabase-js has no streaming upload path, so large media has to
// bypass it. See that file for why.
export const SUPABASE_URL = 'https://xvtjcpwkrsoyrhhptdmc.supabase.co';
export const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inh2dGpjcHdrcnNveXJoaHB0ZG1jIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NTU4MzEyNDUsImV4cCI6MjA3MTQwNzI0NX0.F8Qbp8zUNVi0ONWsIxFJcWrRmVIFJuah8tEBf92K160';

// supabase-js sets no request timeout, so a stalled request (a captive portal,
// a weak signal) leaves its spinner up for good: the promise never settles and
// pull-to-refresh cannot recover it. Same root cause as the portals' infinite
// spinners (2026-09-14). Every request now has a deadline; uploads and edge
// functions get a longer one because they take a while on mobile data. A
// timed-out request comes back as an ordinary `{ error }`.
const REQUEST_TIMEOUT_MS = 15_000;
const SLOW_REQUEST_TIMEOUT_MS = 120_000;

const fetchWithTimeout: typeof fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init.method ?? 'GET').toUpperCase();
  const slow =
    url.includes('/functions/v1/') || (url.includes('/storage/v1/object/') && method !== 'GET');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), slow ? SLOW_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  // Keep honouring a caller's own signal (supabase-js passes one for .abortSignal()).
  const outer = init.signal;
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', () => controller.abort());
  }
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
};

// React Native has no localStorage, so without an explicit store auth-js keeps
// the session in memory and every cold start signs the user out.
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  global: { fetch: fetchWithTimeout },
  auth: {
    storage: AsyncStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
});

// Refresh tokens only while the app is in the foreground.
AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});
