// delete-account — permanently delete a user's account.
//
// - Verifies the caller's JWT.
// - Unlinks any venues the user owns. venues.owner_id references
//   profiles(user_id) with no ON DELETE action, so for a venue owner the
//   cascade below used to fail, after their files had already been deleted
//   (SEC-06). The venues stay listed, unowned, like discovered venues.
// - Calls `auth.admin.deleteUser` — this cascades through DB rows that
//   reference auth.users via ON DELETE CASCADE FKs (profiles → all
//   downstream tables: posts, comments, likes, follows, check_ins,
//   reviews, RSVPs, stories, story_views, community_members,
//   business_profiles, admin_profiles, user_stats, etc.). If it fails, the
//   venues are re-linked and nothing else has been touched.
// - Only then, best-effort cleanup of storage objects in the user's folder
//   across the `avatars`, `social-media`, and `stories` buckets. Anything
//   missed is removed by the daily media-cleanup job, since no row refers
//   to it any more.
//
// Required Supabase secrets:
//   SUPABASE_URL plus the publishable and secret keys (see _shared/keys.ts)
//
// Invoked from:
//   - apps/consumer-app/screens/ProfileScreen.tsx (handleDeleteAccount)
//   - apps/business-portal/src/pages/Settings.tsx (handleDeleteAccount)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { publishableKey, secretKey } from '../_shared/keys.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const STORAGE_BUCKETS = ['avatars', 'social-media', 'stories'];

async function deleteUserStorage(
  supabaseAdmin: ReturnType<typeof createClient>,
  userId: string,
): Promise<{ deleted: number; errors: string[] }> {
  let deletedCount = 0;
  const errors: string[] = [];

  for (const bucket of STORAGE_BUCKETS) {
    try {
      // List all objects in the user's folder
      const { data: files, error: listErr } = await supabaseAdmin.storage
        .from(bucket)
        .list(userId, { limit: 1000 });

      if (listErr) {
        errors.push(`${bucket}: list failed — ${listErr.message}`);
        continue;
      }
      if (!files || files.length === 0) continue;

      const paths = files.map((f) => `${userId}/${f.name}`);
      const { error: delErr } = await supabaseAdmin.storage.from(bucket).remove(paths);
      if (delErr) {
        errors.push(`${bucket}: remove failed — ${delErr.message}`);
      } else {
        deletedCount += paths.length;
      }
    } catch (err) {
      errors.push(`${bucket}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return { deleted: deletedCount, errors };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    // ── 1. Verify caller's JWT ─────────────────────────────────────────
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'No authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const anonKey = publishableKey();
    const serviceRoleKey = secretKey();

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return new Response(JSON.stringify({ error: 'Server misconfigured' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUser = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userError } = await supabaseUser.auth.getUser();
    if (userError || !user) {
      return new Response(JSON.stringify({ error: 'Invalid token' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
    const failed = (detail: string) =>
      new Response(JSON.stringify({ error: 'Failed to delete account', detail }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });

    // ── 2. Unlink owned venues, the one FK that blocks the cascade ─────
    const { data: owned, error: ownedErr } = await supabaseAdmin
      .from('venues')
      .select('id')
      .eq('owner_id', user.id);
    if (ownedErr) return failed(`venues: ${ownedErr.message}`);
    const venueIds = (owned ?? []).map((v: { id: string }) => v.id);

    if (venueIds.length > 0) {
      const { error: unlinkErr } = await supabaseAdmin
        .from('venues')
        .update({ owner_id: null })
        .in('id', venueIds);
      if (unlinkErr) return failed(`venues: ${unlinkErr.message}`);
    }

    // ── 3. Delete the auth user — triggers DB cascade ──────────────────
    const { error: deleteErr } = await supabaseAdmin.auth.admin.deleteUser(user.id);
    if (deleteErr) {
      // Put the account back as it was: nothing else has been touched yet.
      if (venueIds.length > 0) {
        await supabaseAdmin.from('venues').update({ owner_id: user.id }).in('id', venueIds);
      }
      return failed(deleteErr.message);
    }

    // ── 4. Storage cleanup (best-effort, after the account is gone) ────
    const storageResult = await deleteUserStorage(supabaseAdmin, user.id);

    return new Response(
      JSON.stringify({
        success: true,
        user_id: user.id,
        venues_unlinked: venueIds.length,
        storage_files_deleted: storageResult.deleted,
        storage_errors: storageResult.errors,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (err) {
    console.error('delete-account error:', err);
    return new Response(
      JSON.stringify({ error: 'Internal server error', detail: String(err) }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }
});
