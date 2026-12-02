-- Story audience (SOC-06) and the orphaned-media list behind media cleanup (SEC-04).
--
-- 1. Stories were visible to every signed-in user: the SELECT policy checked
--    only expires_at, so a private account's vibe reached strangers and a
--    block hid nothing. A story now follows the same rule as a public post by
--    its author (can_view_post): visible to the author, hidden across a block
--    in either direction, and limited to accepted followers when the account
--    is private. The table is in the realtime publication, and realtime
--    applies this policy per subscriber, so live inserts obey it too.
--
-- 2. Story and post media outlived their rows: cleanup_expired_stories()
--    deletes rows only, and deleting a post never touched its image. SQL
--    cannot delete storage objects (storage.protect_delete), so this function
--    only lists files no row refers to; the media-cleanup edge function
--    removes them through the Storage API. The references were found by
--    scanning every text, array and JSON column in public for storage URLs:
--    stories.image_url, social_posts.media_urls, profiles.avatar_url and
--    venues.professional_media_urls are the only ones.

ALTER POLICY "Anyone can view active stories" ON public.stories
  USING (
    expires_at > now()
    AND (COALESCE(public.is_admin(), false) OR public.can_view_post(user_id, 'public'))
  );

ALTER POLICY "Anyone can view active stories" ON public.stories
  RENAME TO "Active stories visible to their audience";

-- Files in the user-media buckets that no row refers to. The grace period
-- covers an upload whose row has not been written yet: the app uploads first
-- and inserts the row after.
CREATE OR REPLACE FUNCTION public.orphaned_media(p_min_age interval DEFAULT interval '6 hours')
RETURNS TABLE (bucket_id text, name text, size_bytes bigint, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH refs AS (
    SELECT s.image_url AS url FROM public.stories s WHERE s.image_url IS NOT NULL
    UNION ALL
    SELECT unnest(p.media_urls) FROM public.social_posts p WHERE p.media_urls IS NOT NULL
    UNION ALL
    SELECT pr.avatar_url FROM public.profiles pr WHERE pr.avatar_url IS NOT NULL
    UNION ALL
    SELECT unnest(v.professional_media_urls) FROM public.venues v WHERE v.professional_media_urls IS NOT NULL
  )
  SELECT o.bucket_id::text, o.name::text, (o.metadata->>'size')::bigint, o.created_at
    FROM storage.objects o
   WHERE o.bucket_id IN ('stories', 'social-media', 'avatars')
     AND o.created_at < now() - p_min_age
     AND NOT EXISTS (
       SELECT 1 FROM refs r
        WHERE position('/' || o.bucket_id || '/' || o.name IN r.url) > 0
     )
   ORDER BY o.bucket_id, o.created_at;
$$;

REVOKE EXECUTE ON FUNCTION public.orphaned_media(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.orphaned_media(interval) TO service_role;
