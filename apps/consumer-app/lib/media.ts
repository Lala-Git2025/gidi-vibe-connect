import { useEffect, useState } from 'react';
import { supabase } from '../config/supabase';

// Post and story media live in private buckets (audit SEC-04). Their files
// can only be fetched through short-lived signed URLs, and Storage issues one
// only to someone allowed to see the post or story that uses the file: the
// read rules on storage.objects defer to social_posts / stories row-level
// security (migration 20261203043231), so audience, private accounts, blocks,
// hidden posts and story expiry all apply to the file as well as the row.
//
// Rows still store the original public-style URL. It is the file's
// identifier (orphaned_media() and media-cleanup match on it), so display
// code passes it through here instead of rendering it directly. URLs for
// other buckets (avatars, venue photos, event images, which are public on
// purpose) and anything that isn't Storage come back unchanged.

const PRIVATE_BUCKETS = new Set(['social-media', 'stories']);

/** How long a signed URL is valid for. Stories last 24 hours at most. */
const TTL_SECONDS = 60 * 60;
/** Mint a new one this long before the old one expires. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
/** Requests arriving within this window share one round trip per bucket. */
const BATCH_WINDOW_MS = 15;

type StorageRef = { bucket: string; path: string };

/** Bucket and object path from a Supabase Storage URL, or null. */
export function storageRef(url: string): StorageRef | null {
  const m = url.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/?#]+)\/([^?#]+)/);
  if (!m) return null;
  try {
    return { bucket: m[1], path: decodeURIComponent(m[2]) };
  } catch {
    return { bucket: m[1], path: m[2] };
  }
}

const privateRef = (url: string): StorageRef | null => {
  const ref = storageRef(url);
  return ref && PRIVATE_BUCKETS.has(ref.bucket) ? ref : null;
};

const cache = new Map<string, { url: string; until: number }>();
const inflight = new Map<string, Promise<string | null>>();
let queue: Array<{ key: string; ref: StorageRef; resolve: (u: string | null) => void }> = [];
let timer: ReturnType<typeof setTimeout> | null = null;

// A signed URL already handed out stays valid until it expires, but there is
// no reason to keep serving one account's links after another signs in.
// Synchronous on purpose: supabase-js holds its auth lock during this callback.
supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' || event === 'SIGNED_IN') cache.clear();
});

async function flush() {
  const batch = queue;
  queue = [];
  timer = null;

  const byBucket = new Map<string, typeof batch>();
  for (const item of batch) {
    const list = byBucket.get(item.ref.bucket) ?? [];
    list.push(item);
    byBucket.set(item.ref.bucket, list);
  }

  await Promise.all(
    [...byBucket].map(async ([bucket, items]) => {
      const signedByPath = new Map<string, string>();
      try {
        const paths = [...new Set(items.map((i) => i.ref.path))];
        const { data, error } = await supabase.storage.from(bucket).createSignedUrls(paths, TTL_SECONDS);
        if (!error && data) {
          for (const d of data) {
            // A file the viewer may not see comes back with its own error:
            // the post was hidden, the story expired, the author blocked them.
            if (d.path && d.signedUrl && !d.error) signedByPath.set(d.path, d.signedUrl);
          }
        }
      } catch {
        // Network failure: every item in the batch resolves to null below.
      }
      const until = Date.now() + TTL_SECONDS * 1000 - REFRESH_MARGIN_MS;
      for (const item of items) {
        const signed = signedByPath.get(item.ref.path) ?? null;
        if (signed) cache.set(item.key, { url: signed, until });
        item.resolve(signed);
      }
    }),
  );
}

/** A URL that can be rendered right now, without a round trip, or undefined. */
function immediate(url: string): string | undefined {
  if (!privateRef(url)) return url;
  const hit = cache.get(url);
  return hit && hit.until > Date.now() ? hit.url : undefined;
}

/**
 * A URL that can be loaded for `url`: unchanged for public media, a signed
 * URL for private post and story media, or null when the viewer may not see
 * the file (or it could not be signed).
 */
export function resolveMediaUrl(url: string): Promise<string | null> {
  const ready = immediate(url);
  if (ready !== undefined) return Promise.resolve(ready);
  const ref = privateRef(url)!;

  const pending = inflight.get(url);
  if (pending) return pending;

  const p = new Promise<string | null>((resolve) => {
    queue.push({ key: url, ref, resolve });
    if (!timer) timer = setTimeout(flush, BATCH_WINDOW_MS);
  }).finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

/**
 * The loadable URL for `url`, as React state:
 *   string     ready to render (public and local file:// URLs are immediate)
 *   undefined  a signed URL is on its way: show a placeholder
 *   null       nothing to show: no URL, the viewer may not see the file, or
 *              it could not be signed
 */
export function useMediaUrl(url?: string | null): string | null | undefined {
  const [resolved, setResolved] = useState<string | null | undefined>(() =>
    url ? immediate(url) : null,
  );

  useEffect(() => {
    if (!url) {
      setResolved(null);
      return;
    }
    const ready = immediate(url);
    if (ready !== undefined) {
      setResolved(ready);
      return;
    }
    let live = true;
    setResolved(undefined);
    resolveMediaUrl(url).then((u) => {
      if (live) setResolved(u);
    });
    return () => {
      live = false;
    };
  }, [url]);

  return resolved;
}
