-- Reports on vibes (stories) and profiles (audit REL-04).
--
-- Posts and comments are reported in post_reports, whose post_id is NOT NULL
-- and whose one-per-reporter rule is UNIQUE NULLS NOT DISTINCT (post_id,
-- comment_id, reporter_id). Widening that table would mean dropping both, so
-- vibes and profiles get a table of their own. Blocking needs no change here:
-- the stories SELECT policy already hides a vibe across a block in either
-- direction (can_view_post, migration 20261202015531).
--
-- A vibe is deleted a day after it expires, and a moderator may get to the
-- report after that. So story_id carries no foreign key, and the trigger
-- copies the vibe's media URL and caption onto the report. orphaned_media()
-- now also keeps the file of any vibe with a report still pending, so
-- media-cleanup does not delete the evidence.

CREATE TABLE IF NOT EXISTS public.user_reports (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type      text NOT NULL CHECK (target_type IN ('story', 'profile')),
  reported_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  story_id         uuid,
  story_media_url  text,
  story_caption    text,
  reporter_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reason           text NOT NULL CHECK (reason IN ('spam', 'harassment', 'inappropriate', 'other')),
  details          text,
  status           text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'reviewed', 'actioned', 'dismissed')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_reports_story_target CHECK ((target_type = 'story') = (story_id IS NOT NULL)),
  CONSTRAINT user_reports_not_self CHECK (reporter_id <> reported_user_id)
);

COMMENT ON TABLE public.user_reports IS
  'Reports on vibes and profiles. Posts and comments are reported in post_reports.';

-- One report per reporter per vibe, and per reporter per profile. A second
-- tap answers 23505, which the app treats as "already reported, thanks".
CREATE UNIQUE INDEX IF NOT EXISTS user_reports_one_per_target
  ON public.user_reports (reporter_id, target_type, COALESCE(story_id, reported_user_id));
CREATE INDEX IF NOT EXISTS user_reports_status_created
  ON public.user_reports (status, created_at DESC);
CREATE INDEX IF NOT EXISTS user_reports_reported_user
  ON public.user_reports (reported_user_id);

-- Whose vibe it is comes from the vibe, never from the client, so a report
-- cannot be pinned on someone else. Only a vibe the reporter can see now can
-- be reported. Status and time are the server's.
CREATE OR REPLACE FUNCTION public.user_reports_fill()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  s record;
BEGIN
  NEW.status     := 'pending';
  NEW.created_at := now();

  IF NEW.target_type = 'story' THEN
    SELECT st.user_id, st.image_url, st.caption, st.expires_at
      INTO s
      FROM public.stories st
     WHERE st.id = NEW.story_id;
    IF NOT FOUND OR s.expires_at <= now() OR NOT public.can_view_post(s.user_id, 'public') THEN
      RAISE EXCEPTION 'That vibe is no longer available' USING ERRCODE = 'P0002';
    END IF;
    NEW.reported_user_id := s.user_id;
    NEW.story_media_url  := s.image_url;
    NEW.story_caption    := s.caption;
  ELSE
    NEW.story_id        := NULL;
    NEW.story_media_url := NULL;
    NEW.story_caption   := NULL;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.user_reports_fill() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_user_reports_fill
  BEFORE INSERT ON public.user_reports
  FOR EACH ROW EXECUTE FUNCTION public.user_reports_fill();

ALTER TABLE public.user_reports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.user_reports FROM anon;
REVOKE ALL ON public.user_reports FROM authenticated;
GRANT SELECT, INSERT ON public.user_reports TO authenticated;
GRANT UPDATE (status) ON public.user_reports TO authenticated;

CREATE POLICY "Users file reports as themselves"
  ON public.user_reports FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = reporter_id);

CREATE POLICY "Reporters see their own reports, admins all"
  ON public.user_reports FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = reporter_id OR public.is_admin());

CREATE POLICY "Admins move reports through review"
  ON public.user_reports FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- An admin can take a reported vibe down at once. It sets expires_at, so the
-- vibe leaves every rail through the same RLS rule that retires it after 24
-- hours, and cleanup_expired_stories deletes it a day later as it would any
-- expired vibe. Until then the change can be undone by hand. Raises when
-- nothing matched, and writes its audit row in the same transaction, as
-- admin_set_post_hidden does (audit ADM-05).
CREATE OR REPLACE FUNCTION public.admin_take_down_story(p_story_id uuid, p_report_id uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_owner uuid;
BEGIN
  IF NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only admins can take down vibes' USING ERRCODE = '42501';
  END IF;

  UPDATE public.stories
     SET expires_at = LEAST(expires_at, now())
   WHERE id = p_story_id
  RETURNING user_id INTO v_owner;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vibe % not found (it may already have been cleaned up)', p_story_id USING ERRCODE = 'P0002';
  END IF;

  IF p_report_id IS NOT NULL THEN
    UPDATE public.user_reports
       SET status = 'actioned'
     WHERE id = p_report_id AND story_id = p_story_id;
  END IF;

  INSERT INTO public.admin_audit_log (admin_id, action, resource_type, resource_id, details)
  VALUES (auth.uid(), 'take_down_story', 'story', p_story_id,
          jsonb_build_object('report_id', p_report_id, 'owner_id', v_owner));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_take_down_story(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_take_down_story(uuid, uuid) TO authenticated;

-- Keep a reported vibe's file while its report is pending.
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
    UNION ALL
    SELECT ur.story_media_url FROM public.user_reports ur
     WHERE ur.story_media_url IS NOT NULL AND ur.status = 'pending'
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
