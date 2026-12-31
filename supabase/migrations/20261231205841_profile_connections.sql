-- ============================================================================
-- Followers and following lists, behind the profile's tappable counts
-- ============================================================================
--
-- The profile pages showed Followers and Following as plain numbers. These
-- functions return the people behind them, a page at a time.
--
-- Who may see an account's lists is Instagram's rule: your own, any public
-- account's, and a private account's only once you are its accepted follower.
-- Never across a block, and never signed out. can_view_connections() holds that
-- rule in one place. The follows table's own SELECT policy is still
-- USING (true) (SOCIAL.md §9); when it is tightened it should reuse this
-- function rather than restate the rule.
--
-- Lists hold accepted follows only. A pending request is between the two
-- accounts, and the People tab already shows the requests waiting on you.

CREATE OR REPLACE FUNCTION public.can_view_connections(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN auth.uid() IS NULL OR p_user_id IS NULL THEN false
    WHEN auth.uid() = p_user_id THEN true
    WHEN public.is_blocked_between(p_user_id, auth.uid()) THEN false
    ELSE NOT public.is_account_private(p_user_id)
         OR public.follows_accepted(p_user_id, auth.uid())
  END;
$function$;

COMMENT ON FUNCTION public.can_view_connections(uuid) IS
  'Whether the caller may see this account''s followers and following lists: their own, a public account''s, or a private account they follow (accepted). Never across a block, never signed out.';

-- One page of an account's followers (p_kind = 'followers') or of the accounts
-- it follows ('following'), newest connection first. Page backwards with
-- p_before = the last row's connected_at. viewer_status says where the caller
-- stands with each person ('none' | 'pending' | 'accepted'), so the list can
-- draw its Follow buttons without a second round trip. People blocked in
-- either direction are left out.
CREATE OR REPLACE FUNCTION public.profile_connections(
  p_user_id uuid,
  p_kind text,
  p_before timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS TABLE (
  user_id uuid,
  full_name text,
  username text,
  avatar_url text,
  is_private boolean,
  connected_at timestamptz,
  viewer_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('followers', 'following') THEN
    RAISE EXCEPTION 'p_kind must be followers or following, not %', p_kind
      USING ERRCODE = '22023';
  END IF;

  IF NOT public.can_view_connections(p_user_id) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT pr.user_id,
         pr.full_name,
         pr.username,
         pr.avatar_url,
         COALESCE(pr.is_private, false),
         f.created_at,
         COALESCE(mine.status, 'none')
  FROM public.follows f
  JOIN public.profiles pr
    ON pr.user_id = CASE WHEN p_kind = 'followers' THEN f.follower_id ELSE f.following_id END
  LEFT JOIN public.follows mine
    ON mine.follower_id = auth.uid()
   AND mine.following_id = pr.user_id
  WHERE f.status = 'accepted'
    AND CASE WHEN p_kind = 'followers' THEN f.following_id ELSE f.follower_id END = p_user_id
    AND (p_before IS NULL OR f.created_at < p_before)
    AND NOT public.is_blocked_between(pr.user_id, auth.uid())
  ORDER BY f.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
END;
$function$;

COMMENT ON FUNCTION public.profile_connections(uuid, text, timestamptz, integer) IS
  'A page of an account''s followers or following, newest first, gated by can_view_connections(). Signed-in callers only.';

-- can_view_connections stays callable by anon (it answers false for them), so
-- a future policy on follows can call it for any role. The list itself is for
-- signed-in people only. Revoking from anon as well as PUBLIC, because
-- Supabase grants new functions to anon directly.
REVOKE ALL ON FUNCTION public.profile_connections(uuid, text, timestamptz, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.profile_connections(uuid, text, timestamptz, integer) TO authenticated, service_role;
