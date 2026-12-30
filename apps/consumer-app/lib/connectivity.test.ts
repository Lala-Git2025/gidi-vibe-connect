import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configureProbe,
  isOnline,
  probeNow,
  reportNetworkResult,
  resetConnectivityForTests,
  subscribeConnectivity,
} from './connectivity';

describe('connectivity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetConnectivityForTests();
    configureProbe('https://example.test/auth/v1/health', { apikey: 'k' });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('starts online and tells listeners only about changes', () => {
    const seen: boolean[] = [];
    subscribeConnectivity(v => seen.push(v));
    reportNetworkResult(true);
    expect(seen).toEqual([]);
    reportNetworkResult(false);
    reportNetworkResult(false);
    reportNetworkResult(true);
    expect(seen).toEqual([false, true]);
  });

  it('probes while offline and comes back on the first answer', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce({ ok: false, status: 401 });
    vi.stubGlobal('fetch', fetchMock);

    reportNetworkResult(false);
    expect(isOnline()).toBe(false);

    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isOnline()).toBe(false);

    // Any HTTP answer, even a 401, means the network is back.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(isOnline()).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe('https://example.test/auth/v1/health');
  });

  it('probes at once when the app returns to the foreground', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);

    probeNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).not.toHaveBeenCalled();

    reportNetworkResult(false);
    probeNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isOnline()).toBe(true);
  });

  it('stops probing once a real request gets through', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Network request failed'));
    vi.stubGlobal('fetch', fetchMock);

    reportNetworkResult(false);
    reportNetworkResult(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a failing listener does not stop the others', () => {
    const seen: boolean[] = [];
    subscribeConnectivity(() => { throw new Error('boom'); });
    subscribeConnectivity(v => seen.push(v));
    reportNetworkResult(false);
    expect(seen).toEqual([false]);
  });
});
