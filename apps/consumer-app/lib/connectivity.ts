/**
 * Is the app reaching the backend? (audit PERF-06)
 *
 * Every Supabase request already passes through one fetch wrapper
 * (config/supabase.ts), so that wrapper reports each outcome here: any HTTP
 * answer at all, even a 4xx or 5xx, means the network is fine; a request
 * that never got an answer (no signal, a captive portal, our own 15-second
 * deadline) means it is not. That needs no native module, so it ships in an
 * over-the-air update.
 *
 * While offline, a light probe asks the auth health endpoint every
 * PROBE_MS, and once more whenever the app comes to the foreground
 * (probeNow, called from config/supabase.ts). The first answer flips the
 * state back, and screens that registered with useOnReconnect
 * (lib/useConnectivity.ts) reload, so an empty screen left by a dropped
 * connection fills itself in instead of waiting for a pull-to-refresh nobody
 * knows to do.
 *
 * No React or React Native imports here, so the tests can run it.
 */

const PROBE_MS = 15_000;
const PROBE_TIMEOUT_MS = 8_000;

type Listener = (online: boolean) => void;

let online = true;
const listeners = new Set<Listener>();
let probeTimer: ReturnType<typeof setTimeout> | null = null;
let probeUrl: string | null = null;
let probeHeaders: Record<string, string> = {};

/** Called once by config/supabase.ts so the probe knows where to ask. */
export function configureProbe(url: string, headers: Record<string, string>) {
  probeUrl = url;
  probeHeaders = headers;
}

export function isOnline(): boolean {
  return online;
}

function setOnline(next: boolean) {
  if (next === online) return;
  online = next;
  for (const listener of [...listeners]) {
    try {
      listener(next);
    } catch (err) {
      console.log('[connectivity] listener failed:', err);
    }
  }
  if (!next) scheduleProbe();
  else if (probeTimer) {
    clearTimeout(probeTimer);
    probeTimer = null;
  }
}

/** The fetch wrapper's report: true for any HTTP answer, false for none. */
export function reportNetworkResult(reachedServer: boolean) {
  setOnline(reachedServer);
}

async function probe() {
  probeTimer = null;
  if (online || !probeUrl) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    await fetch(probeUrl, { headers: probeHeaders, signal: controller.signal });
    setOnline(true);
  } catch {
    scheduleProbe();
  } finally {
    clearTimeout(timer);
  }
}

function scheduleProbe(delay = PROBE_MS) {
  if (probeTimer) clearTimeout(probeTimer);
  probeTimer = setTimeout(probe, delay);
}

/** The app came to the foreground: if offline, check now rather than later. */
export function probeNow() {
  if (!online) scheduleProbe(0);
}

export function subscribeConnectivity(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test hook: back to the initial state. */
export function resetConnectivityForTests() {
  online = true;
  listeners.clear();
  if (probeTimer) clearTimeout(probeTimer);
  probeTimer = null;
}
