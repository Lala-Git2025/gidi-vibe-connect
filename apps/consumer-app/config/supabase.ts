import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { configureProbe, probeNow, reportNetworkResult } from '../lib/connectivity';

// Supabase configuration.
// Exported because lib/uploadFile.ts talks to the Storage REST endpoint
// directly — supabase-js has no streaming upload path, so large media has to
// bypass it. See that file for why.
export const SUPABASE_URL = 'https://xvtjcpwkrsoyrhhptdmc.supabase.co';
// The project's publishable key. Public by design: it ships inside every app
// download, anyone can read it out of one, and it grants only what Row Level
// Security allows. It replaced the legacy JWT `anon` key (audit SEC-01), which
// Supabase retires at the end of 2026.
//
// Set from the EAS environment variable EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
// so changing it is a setting, not a code edit. Every build bakes in whatever
// value was set when it was built; an over-the-air update (eas update) can
// carry a new one to installed copies. The literal is the fallback for local
// and unconfigured builds.
export const SUPABASE_PUBLISHABLE_KEY =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_KCdfbJ_NGvrbUj78O3KT8Q_JZdL_Fd7';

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
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, slow ? SLOW_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  // Keep honouring a caller's own signal (supabase-js passes one for .abortSignal()).
  const outer = init.signal;
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', () => controller.abort());
  }
  // Any HTTP answer means the network is up; no answer (or our own deadline)
  // means it is not. A caller cancelling its own request says nothing either
  // way. See lib/connectivity.ts.
  return fetch(input, { ...init, signal: controller.signal })
    .then(
      response => {
        reportNetworkResult(true);
        return response;
      },
      err => {
        if (timedOut || !(outer?.aborted)) reportNetworkResult(false);
        throw err;
      },
    )
    .finally(() => clearTimeout(timer));
};

configureProbe(`${SUPABASE_URL}/auth/v1/health`, { apikey: SUPABASE_PUBLISHABLE_KEY });

// React Native has no localStorage, so without an explicit store auth-js keeps
// the session in memory and every cold start signs the user out.
export const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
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
  if (state === 'active') {
    supabase.auth.startAutoRefresh();
    probeNow();
  } else supabase.auth.stopAutoRefresh();
});
