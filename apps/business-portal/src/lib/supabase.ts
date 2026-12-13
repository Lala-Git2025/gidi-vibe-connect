/// <reference types="vite/client" />
import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing Supabase environment variables');
}

// supabase-js sets no request timeout, so a stalled request leaves a page on
// its spinner for good. withTimeout covered only the auth context (BIZ-09).
// Every request now has a deadline, the same one the consumer app uses:
// uploads and edge functions get longer. A timed-out request comes back as an
// ordinary `{ error }`, so react-query shows the page's error state.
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

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: fetchWithTimeout },
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});
