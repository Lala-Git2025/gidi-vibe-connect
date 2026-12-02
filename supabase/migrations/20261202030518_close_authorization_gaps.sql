-- Database authorization gaps from the November audit: SEC-05, SEC-07, SEC-08,
-- SEC-12, and the admin self-update policy left over from Round 1.
-- (SEC-09, profile phone and location, is a separate migration applied after
-- the portals stop selecting '*' from profiles.)
--
-- No DROP statements: the Supabase connection used to apply these refuses
-- them, so policies are narrowed with ALTER POLICY ... TO service_role, which
-- leaves them inert (service_role bypasses RLS anyway).

-- ── 1. Events: unpublished means unseen (SEC-05) ───────────────────────────
-- The public policy hid unpublished rows only when source = 'manual', so 8
-- legacy scraped rows that were never published (fabricated events among
-- them, one still in Search's future window) stayed readable by anyone.
ALTER POLICY "Events are viewable by everyone" ON public.events
  USING (is_active = true AND is_published = true);

-- Organisers had no way to read their own drafts: the public policy hid them
-- and no other SELECT policy covered organizer_id, so a draft vanished from
-- its owner's portal the moment it was saved.
CREATE POLICY "Organizers can view their own events" ON public.events
  FOR SELECT TO authenticated
  USING (organizer_id = (SELECT auth.uid()));

-- The 8 legacy rows themselves. Reversible: is_active is a flag.
UPDATE public.events
   SET is_active = false
 WHERE is_published = false
   AND is_active = true
   AND source IN ('nairabox', 'scraped');

-- ── 2. Functions that answered for any user id (SEC-07, SEC-12) ────────────
-- SECURITY DEFINER helpers that took p_user_id and checked nobody, callable
-- by anon: any owner's venue analytics and any user's subscription were one
-- GET away. No app or edge function calls them, so they go to service_role
-- only. agent_cost_last_24h is agent-runner's (service role); log_user_activity
-- let anyone write activity rows for anyone and has no callers.
REVOKE EXECUTE ON FUNCTION public.get_venue_analytics_summary(uuid, uuid, date, date) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.get_user_subscription_status(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.can_create_event(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.can_create_venue(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.can_upload_photo(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.check_event_creation_limit(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.check_photo_upload_limit(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.check_venue_creation_limit(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.agent_cost_last_24h() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.log_user_activity(uuid, text, text, uuid, jsonb) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.get_venue_analytics_summary(uuid, uuid, date, date) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_user_subscription_status(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.can_create_event(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.can_create_venue(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.can_upload_photo(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_event_creation_limit(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_photo_upload_limit(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_venue_creation_limit(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.agent_cost_last_24h() TO service_role;
GRANT EXECUTE ON FUNCTION public.log_user_activity(uuid, text, text, uuid, jsonb) TO service_role;

-- ── 3. Write policies open to everyone (SEC-08) ────────────────────────────
-- WITH CHECK (true) / USING (true) for role public: anyone could fabricate
-- venue analytics, award badges, or write activity rows, despite the
-- September lock-down of track_venue_event. The real writers are SECURITY
-- DEFINER functions (track_venue_event, record_venue_view,
-- check_and_award_badges), which bypass RLS. "Users can insert their own
-- badges" let a user award themselves any badge.
ALTER POLICY "System can insert analytics" ON public.venue_analytics TO service_role;
ALTER POLICY "System can update analytics" ON public.venue_analytics TO service_role;
ALTER POLICY "System can award badges" ON public.user_badges TO service_role;
ALTER POLICY "Users can insert their own badges" ON public.user_badges TO service_role;
ALTER POLICY "System can create activity logs" ON public.user_activity_log TO service_role;

-- ── 4. The block oracle (SEC-12) ───────────────────────────────────────────
-- blocked_users is private, but is_blocked_between(a, b) answered anyone, so
-- whether A had blocked B was one RPC away. It now answers only when the
-- caller is one of the two. Every policy and function that uses it passes
-- auth.uid() as one side, so their results do not change; anonymous callers
-- (auth.uid() null) always got false through those paths and still do.
CREATE OR REPLACE FUNCTION public.is_blocked_between(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(
    p_a IS NOT NULL AND p_b IS NOT NULL
    AND (SELECT auth.uid()) IN (p_a, p_b)
    AND EXISTS (
      SELECT 1 FROM public.blocked_users
      WHERE (blocker_id = p_a AND blocked_id = p_b)
         OR (blocker_id = p_b AND blocked_id = p_a)
    ),
    false
  );
$function$;

-- ── 5. Story uploads into someone else's folder (SEC-12) ───────────────────
-- This policy allowed any signed-in user to write anywhere in the stories
-- bucket and was OR'd with the folder-scoped one. It now carries the same
-- folder check. (Bucket size and type limits were set in 20261201012302.)
ALTER POLICY "Authenticated users can upload story images" ON storage.objects
  WITH CHECK (
    bucket_id = 'stories'
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
  );

-- ── 6. Admins editing their own admin flags (Round 1 leftover) ─────────────
-- Let an admin set can_manage_users and the other flags on their own row,
-- which admin_set_user_role trusts. Superseded the unapplied DROP in
-- 20261130235900. Super Admins keep "Super Admins can update all admin
-- profiles".
ALTER POLICY "Admins can update own admin profile" ON public.admin_profiles TO service_role;
