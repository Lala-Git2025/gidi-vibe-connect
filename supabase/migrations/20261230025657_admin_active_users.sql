-- One definition of an active user (audit ADM-07).
--
-- The admin portal had two "MAU" numbers and neither measured use. Overview
-- counted profiles whose updated_at fell in the last 30 days, so a migration
-- that touched every profile on 2026-10-04 made it read 8 of 8 for a month,
-- and it then fell to 0. Analytics counted check-ins and RSVPs only, which
-- misses everyone who posts, comments or likes.
--
-- An active user is now someone who did something in the app in the window:
-- posted, commented, liked, voted in a poll, saved a post, shared or viewed a
-- vibe, followed someone, joined a community, checked in, RSVP'd or reviewed.
-- Opening the app and only reading leaves no row anywhere, so it is not
-- counted; the portal labels the number for what it is.
--
-- Admin-only, and counts only, so no user id leaves the database.

CREATE OR REPLACE FUNCTION public.admin_active_users(p_days integer DEFAULT 30)
RETURNS integer
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  since timestamptz;
  total integer;
BEGIN
  IF NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only admins can read activity totals' USING ERRCODE = '42501';
  END IF;
  IF p_days IS NULL OR p_days < 1 OR p_days > 365 THEN
    RAISE EXCEPTION 'p_days must be between 1 and 365' USING ERRCODE = '22023';
  END IF;
  since := now() - make_interval(days => p_days);

  SELECT count(DISTINCT uid) INTO total FROM (
              SELECT user_id     AS uid FROM public.social_posts      WHERE created_at    >= since
    UNION ALL SELECT user_id            FROM public.comments          WHERE created_at    >= since
    UNION ALL SELECT user_id            FROM public.post_likes        WHERE created_at    >= since
    UNION ALL SELECT user_id            FROM public.poll_votes        WHERE created_at    >= since
    UNION ALL SELECT user_id            FROM public.saved_posts       WHERE created_at    >= since
    UNION ALL SELECT user_id            FROM public.stories           WHERE created_at    >= since
    UNION ALL SELECT viewer_id          FROM public.story_views       WHERE viewed_at     >= since
    UNION ALL SELECT follower_id        FROM public.follows           WHERE created_at    >= since
    UNION ALL SELECT user_id            FROM public.community_members WHERE joined_at     >= since
    UNION ALL SELECT user_id            FROM public.venue_check_ins   WHERE checked_in_at >= since
    UNION ALL SELECT user_id            FROM public.event_rsvps       WHERE rsvp_at       >= since
    UNION ALL SELECT user_id            FROM public.venue_reviews     WHERE created_at    >= since
  ) activity
  WHERE uid IS NOT NULL;

  RETURN total;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_active_users(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_active_users(integer) TO authenticated;
