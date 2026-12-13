import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchWithTimeout, REQUEST_TIMEOUT_MS, SLOW_REQUEST_TIMEOUT_MS } from './fetchWithTimeout';

// A server that never answers: the promise settles only when the request is aborted.
const stalledFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  }),
);

const settled = (p: Promise<unknown>) => {
  const state = { done: false, error: null as unknown };
  p.then(() => { state.done = true; }, (e) => { state.done = true; state.error = e; });
  return state;
};

describe('fetchWithTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', stalledFetch);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    stalledFetch.mockClear();
  });

  it('gives up on a stalled query after the deadline', async () => {
    const s = settled(fetchWithTimeout('https://x.supabase.co/rest/v1/news?select=id'));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(s.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(s.done).toBe(true);
    expect((s.error as DOMException).name).toBe('AbortError');
  });

  it('waits longer for an edge function', async () => {
    const s = settled(fetchWithTimeout('https://x.supabase.co/functions/v1/agent-runner', { method: 'POST' }));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(s.done).toBe(false);
    await vi.advanceTimersByTimeAsync(SLOW_REQUEST_TIMEOUT_MS - REQUEST_TIMEOUT_MS);
    expect(s.done).toBe(true);
  });

  it('waits longer for an upload but not for a download', async () => {
    const upload = settled(fetchWithTimeout('https://x.supabase.co/storage/v1/object/avatars/a.png', { method: 'POST' }));
    const download = settled(fetchWithTimeout('https://x.supabase.co/storage/v1/object/avatars/a.png'));
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(download.done).toBe(true);
    expect(upload.done).toBe(false);
  });

  it("still honours the caller's own abort signal", async () => {
    const caller = new AbortController();
    const s = settled(fetchWithTimeout('https://x.supabase.co/rest/v1/news', { signal: caller.signal }));
    caller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.done).toBe(true);
  });

  it('clears its timer once the response arrives', async () => {
    stalledFetch.mockImplementationOnce(() => Promise.resolve(new Response('[]')));
    const res = await fetchWithTimeout('https://x.supabase.co/rest/v1/news');
    expect(res.ok).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
