-- =====================================================
-- Story and post media: no anonymous listing; real bucket limits.
-- Owner analytics: owners can read activity at their own venues and events.
--
-- stories and social-media are public buckets with SELECT policies granted to
-- public, so anyone holding the publishable key could list every file: 17
-- story files and 5 post images, named <user-id>/<timestamp>, including media
-- whose rows were deleted or expired (audit SEC-04). Public-bucket downloads
-- go through /object/public/ and never consult these policies, so the image
-- URLs the app stores keep working. What the policies still have to allow is
-- the owner's own folder: Supabase's remove() needs SELECT as well as DELETE.
--
-- Making the buckets private, serving signed URLs, and deleting media when a
-- story expires or a post is deleted is the full fix. It needs app changes
-- and a release, because stored rows hold public URLs, and storage.objects
-- refuses direct DELETEs (protect_objects_delete), so expiry needs the
-- Storage API. Not in this migration.
--
-- The stories bucket's 50 MB / MIME limits, which lib/uploadFile.ts says come
-- from migration 20260221000000, were not on the live bucket; social-media and
-- avatars never had any (audit SOC-07). Limits apply to new uploads only.
--
-- venue_check_ins and event_rsvps were readable only by the person who made
-- them, so the business portal's Audience page, Dashboard check-ins and RSVP
-- counts could never show a customer (audit BIZ-04). Owners see activity for
-- what they own; the portal shows engagement, never contact details.
-- =====================================================

-- ── 1. Storage: owner-only SELECT on stories and social-media ────────────────
--
-- The policy names still say "public" or "anyone": renaming a policy on
-- storage.objects needs the table owner (supabase_storage_admin), which only
-- the Storage dashboard has. What each policy allows is what changed.

ALTER POLICY "Stories public read" ON storage.objects
  TO authenticated
  USING (bucket_id = 'stories' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

ALTER POLICY "Anyone can view story images" ON storage.objects
  TO authenticated
  USING (bucket_id = 'stories' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

ALTER POLICY "Social media public read" ON storage.objects
  TO authenticated
  USING (bucket_id = 'social-media' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

ALTER POLICY "Public can view post images" ON storage.objects
  TO authenticated
  USING (bucket_id = 'social-media' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text);

-- ── 2. Bucket limits, matching lib/uploadFile.ts ─────────────────────────────

UPDATE storage.buckets
   SET file_size_limit = 52428800,
       allowed_mime_types = ARRAY['image/jpeg','image/png','image/gif','image/webp','video/mp4','video/quicktime','video/webm']
 WHERE id = 'stories';

UPDATE storage.buckets
   SET file_size_limit = 10485760,
       allowed_mime_types = ARRAY['image/jpeg','image/png','image/gif','image/webp','image/heic']
 WHERE id = 'social-media';

-- ProfileScreen labels avatars `image/${ext}`, so image/jpg must stay allowed.
UPDATE storage.buckets
   SET file_size_limit = 10485760,
       allowed_mime_types = ARRAY['image/jpeg','image/jpg','image/png','image/webp','image/gif','image/heic']
 WHERE id = 'avatars';

-- ── 3. Owners read activity at what they own ─────────────────────────────────
--
-- A definer helper like owns_venue(): an RLS subquery on events would run
-- under events' own policies, which hide an owner's unpublished events.

CREATE OR REPLACE FUNCTION public.organizes_event(p_event_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.events e
    WHERE e.id = p_event_id AND e.organizer_id = auth.uid()
  );
$$;

REVOKE EXECUTE ON FUNCTION public.organizes_event(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.organizes_event(uuid) TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'venue_check_ins' AND policyname = 'Venue owners can view check-ins at their venues') THEN
    CREATE POLICY "Venue owners can view check-ins at their venues" ON public.venue_check_ins
      FOR SELECT TO authenticated USING (public.owns_venue(venue_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'event_rsvps' AND policyname = 'Organisers can view RSVPs to their events') THEN
    CREATE POLICY "Organisers can view RSVPs to their events" ON public.event_rsvps
      FOR SELECT TO authenticated USING (public.organizes_event(event_id));
  END IF;
END $$;
