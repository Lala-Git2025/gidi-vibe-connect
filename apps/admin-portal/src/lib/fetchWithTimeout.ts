// supabase-js sets no request timeout, so a stalled request leaves a page on
// its spinner for good: a page's `setLoading(false)` runs only after the
// await returns. The consumer app and the business portal give every request
// a deadline; this is the same one. Uploads and edge functions get longer.
// A timed-out request comes back as an ordinary `{ error }`, so the page's
// own error handling runs.

export const REQUEST_TIMEOUT_MS = 15_000;
export const SLOW_REQUEST_TIMEOUT_MS = 120_000;

/** Edge functions and uploads can legitimately take longer than a query. */
export const deadlineFor = (url: string, method: string): number =>
  url.includes('/functions/v1/') || (url.includes('/storage/v1/object/') && method !== 'GET')
    ? SLOW_REQUEST_TIMEOUT_MS
    : REQUEST_TIMEOUT_MS;

export const fetchWithTimeout: typeof fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const method = (init.method ?? 'GET').toUpperCase();

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deadlineFor(url, method));
  // Keep honouring a caller's own signal (supabase-js passes one for .abortSignal()).
  const outer = init.signal;
  if (outer) {
    if (outer.aborted) controller.abort();
    else outer.addEventListener('abort', () => controller.abort());
  }
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
};
