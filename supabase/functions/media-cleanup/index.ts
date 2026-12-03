/**
 * media-cleanup — deletes story, post and avatar files that no row refers to.
 *
 * Story media used to outlive the story: cleanup_expired_stories() deletes
 * rows only, deleting a post never touched its image, and a replaced avatar
 * stayed behind. Those files stayed downloadable by anyone holding the URL
 * (SEC-04). SQL cannot delete storage objects, so the decision lives in the
 * database (public.orphaned_media(), which knows every column that holds a
 * storage URL) and the deletion happens here, through the Storage API.
 *
 * ── Safety ──────────────────────────────────────────────────────────────────
 *
 * Report-only unless the body is {"delete": true}. The pg_cron job sends that;
 * a manual call without it only lists what would go. orphaned_media() skips
 * files younger than 6 hours, because the app uploads before it writes the row.
 *
 * ── Auth ────────────────────────────────────────────────────────────────────
 *
 * Deployed with verify_jwt off so pg_net can call it, and gated on the
 * project's cron shared secret (TRAFFIC_CRON_SECRET, held in Vault as
 * traffic_cron_secret; named for the first job that used it). Checked before
 * anything else runs.
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.56.0';
import { secretKey } from '../_shared/keys.ts';

const BATCH = 100;
const LIST_LIMIT = 50;

type Orphan = { bucket_id: string; name: string; size_bytes: number | null; created_at: string };

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

Deno.serve(async (req: Request) => {
  const env = (name: string) =>
    Deno.env.get(name)?.trim().replace(/^["']|["']$/g, '') || undefined;

  const expected = env('TRAFFIC_CRON_SECRET') ?? '';
  const presented = req.headers.get('x-cron-secret')?.trim() ?? '';
  if (!expected || presented !== expected) {
    return json(401, { error: 'unauthorized' });
  }

  const supabaseUrl = env('SUPABASE_URL');
  const serviceKey = secretKey();
  if (!supabaseUrl || !serviceKey) {
    return json(500, { error: 'missing env: SUPABASE_URL or secret key (SUPABASE_SECRET_KEYS default, or legacy SUPABASE_SERVICE_ROLE_KEY)' });
  }

  let body: { delete?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    // An empty body means report only.
  }
  const shouldDelete = body?.delete === true;

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
  const { data, error } = await supabase.rpc('orphaned_media');
  if (error) return json(502, { error: `orphaned_media: ${error.message}` });

  const orphans = (data ?? []) as Orphan[];
  const byBucket = new Map<string, string[]>();
  for (const o of orphans) {
    const names = byBucket.get(o.bucket_id) ?? [];
    names.push(o.name);
    byBucket.set(o.bucket_id, names);
  }
  const summary = {
    orphaned: orphans.length,
    bytes: orphans.reduce((n, o) => n + (o.size_bytes ?? 0), 0),
    by_bucket: Object.fromEntries([...byBucket].map(([bucket, names]) => [bucket, names.length])),
  };

  if (!shouldDelete) {
    return json(200, {
      mode: 'report',
      ...summary,
      files: orphans.slice(0, LIST_LIMIT).map((o) => `${o.bucket_id}/${o.name} (${o.created_at.slice(0, 10)})`),
    });
  }

  let removed = 0;
  const failures: string[] = [];
  for (const [bucket, names] of byBucket) {
    for (let i = 0; i < names.length; i += BATCH) {
      const { data: gone, error: removeError } = await supabase.storage
        .from(bucket)
        .remove(names.slice(i, i + BATCH));
      if (removeError) failures.push(`${bucket}: ${removeError.message}`);
      else removed += gone?.length ?? 0;
    }
  }

  // 207 when some batches failed: work was done and still needs looking at.
  return json(failures.length ? 207 : 200, { mode: 'delete', ...summary, removed, failures });
});
