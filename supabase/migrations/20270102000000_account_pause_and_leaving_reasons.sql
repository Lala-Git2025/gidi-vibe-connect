-- Pause an account instead of deleting it; count deletions without keeping who.
--
-- Testers asked for a way to take a break other than deleting. A paused
-- account is hidden from everyone except its owner and admins: its profile,
-- posts, vibes and comments, and it drops out of search, People and follower
-- lists. Nothing is deleted, and follows stay. Signing back in and choosing
-- Reactivate brings it all back.
--
-- Admins asked to see deleted users so they could win them back. They can't
-- be kept: Apple (guideline 5.1.1(v)) and Google Play require deleting the
-- account and its data, and the NDPA gives people the right to erasure. So a
-- deletion leaves one row in account_deletions with the Lagos date and the
-- reason the person picked, if any, and nothing that identifies them.

-- 1. Columns --------------------------------------------------------------

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS paused_at timestamptz,
  ADD COLUMN IF NOT EXISTS leaving_reason text;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_leaving_reason_check CHECK (
    leaving_reason IS NULL OR leaving_reason IN (
      'break', 'not_useful', 'few_people', 'privacy', 'not_working', 'other'
    )
  );

COMMENT ON COLUMN public.profiles.paused_at IS
  'Set while the account is paused (pause_account / resume_account). A paused account is hidden from everyone but its owner and admins.';
COMMENT ON COLUMN public.profiles.leaving_reason IS
  'The reason picked just before deleting the account. Copied, without the account, into account_deletions when the profile is deleted. Never granted to clients for reading.';

-- The owner reads their own pause state and admins list paused accounts; RLS
-- narrows the rows. anon never needs it. leaving_reason is deliberately not
-- granted at all.
GRANT SELECT (paused_at) ON public.profiles TO authenticated;

CREATE OR REPLACE FUNCTION public.is_account_paused(p_user uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((SELECT paused_at IS NOT NULL FROM public.profiles WHERE user_id = p_user), false);
$$;

-- 2. What a paused account hides ----------------------------------------------

-- Posts and vibes: the social_posts and stories policies, and the storage
-- read policies through them, all ask can_view_post. Admins are let through
-- by those policies before this is called.
CREATE OR REPLACE FUNCTION public.can_view_post(p_author uuid, p_visibility text)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    -- Guests browse, which the app supports: only fully public content.
    WHEN auth.uid() IS NULL
      THEN p_visibility = 'public'
           AND NOT public.is_account_private(p_author)
           AND NOT public.is_account_paused(p_author)
    WHEN auth.uid() = p_author THEN true
    -- A paused account's posts and vibes are hidden from everyone else.
    WHEN public.is_account_paused(p_author) THEN false
    WHEN public.is_blocked_between(p_author, auth.uid()) THEN false
    WHEN p_visibility = 'mutuals'   THEN public.is_mutual(p_author, auth.uid())
    WHEN p_visibility = 'followers' THEN public.follows_accepted(p_author, auth.uid())
    -- 'public' is still gated by the account: a private account has no public
    -- posts, only posts its accepted followers can see.
    ELSE NOT public.is_account_private(p_author)
         OR public.follows_accepted(p_author, auth.uid())
  END;
$$;

-- Followers and following lists of a paused account.
CREATE OR REPLACE FUNCTION public.can_view_connections(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL OR p_user_id IS NULL THEN false
    WHEN auth.uid() = p_user_id THEN true
    WHEN public.is_account_paused(p_user_id) THEN false
    WHEN public.is_blocked_between(p_user_id, auth.uid()) THEN false
    ELSE NOT public.is_account_private(p_user_id)
         OR public.follows_accepted(p_user_id, auth.uid())
  END;
$$;

-- A paused account also drops out of other people's lists. This function
-- reads profiles as its owner, so the profiles policy below doesn't reach it.
CREATE OR REPLACE FUNCTION public.profile_connections(
  p_user_id uuid,
  p_kind text,
  p_before timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 50
)
RETURNS TABLE(
  user_id uuid,
  full_name text,
  username text,
  avatar_url text,
  is_private boolean,
  connected_at timestamptz,
  viewer_status text
)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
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
    AND pr.paused_at IS NULL
  ORDER BY f.created_at DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100);
END;
$$;

-- The profile itself: search, People, the profile sheet, @mentions, and the
-- author and commenter names every other screen looks up. Restrictive, so it
-- narrows all four existing SELECT policies at once.
CREATE POLICY profiles_hide_paused ON public.profiles
  AS RESTRICTIVE
  FOR SELECT
  TO anon, authenticated
  USING (
    paused_at IS NULL
    OR user_id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
  );

-- Comments, including those on other people's public posts.
CREATE POLICY comments_hide_paused_authors ON public.comments
  AS RESTRICTIVE
  FOR SELECT
  TO anon, authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR (SELECT public.is_admin())
    OR NOT public.is_account_paused(user_id)
  );

-- Returned anyone's profile, location included, to anyone, bypassing the
-- column grants; nothing calls it. It would also have shown paused profiles.
REVOKE EXECUTE ON FUNCTION public.get_safe_public_profile(uuid) FROM PUBLIC, anon, authenticated;

-- 3. Pausing and coming back ------------------------------------------------

-- The app signs the account out on every device straight after, and shows a
-- "Welcome back" screen with Reactivate when it signs in again.
CREATE OR REPLACE FUNCTION public.pause_account()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to pause your account' USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
     SET paused_at = COALESCE(paused_at, now())
   WHERE user_id = v_uid
  RETURNING paused_at INTO v_at;

  IF v_at IS NULL THEN
    RAISE EXCEPTION 'No profile to pause' USING ERRCODE = 'P0002';
  END IF;
  RETURN v_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.resume_account()
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in to reactivate your account' USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
     SET paused_at = NULL
   WHERE user_id = auth.uid()
     AND paused_at IS NOT NULL;
END;
$$;

-- Called just before the delete-account function. NULL clears a reason left
-- by an earlier attempt that failed.
CREATE OR REPLACE FUNCTION public.set_leaving_reason(p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Sign in first' USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
     SET leaving_reason = p_reason
   WHERE user_id = auth.uid();
END;
$$;

REVOKE EXECUTE ON FUNCTION public.pause_account() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.resume_account() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.set_leaving_reason(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pause_account() TO authenticated;
GRANT EXECUTE ON FUNCTION public.resume_account() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_leaving_reason(text) TO authenticated;

-- 4. Counting deletions ---------------------------------------------------

CREATE TABLE IF NOT EXISTS public.account_deletions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  deleted_on date NOT NULL DEFAULT ((now() AT TIME ZONE 'Africa/Lagos')::date),
  reason text
);

COMMENT ON TABLE public.account_deletions IS
  'One row per deleted account: the Lagos date and the reason picked, if any. Deliberately nothing that identifies the person: no id, name, email or sign-up date. Written only by trg_record_account_deletion.';

ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletions FROM anon, authenticated;
GRANT SELECT ON public.account_deletions TO authenticated;

CREATE POLICY account_deletions_admin_read ON public.account_deletions
  FOR SELECT
  TO authenticated
  USING ((SELECT public.is_admin()));

-- Fires inside auth.admin.deleteUser's cascade, which runs as the auth
-- service's role, hence SECURITY DEFINER. Nothing here can fail on a valid
-- profile row, so it can't block a deletion.
CREATE OR REPLACE FUNCTION public.record_account_deletion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.account_deletions (reason) VALUES (OLD.leaving_reason);
  RETURN OLD;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_account_deletion() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_record_account_deletion
  AFTER DELETE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.record_account_deletion();

-- Admin portal Analytics: paused now, deleted in the last p_days Lagos days,
-- and the reasons given.
CREATE OR REPLACE FUNCTION public.admin_leaving_summary(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_since date := (now() AT TIME ZONE 'Africa/Lagos')::date - (GREATEST(COALESCE(p_days, 30), 1) - 1);
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Admins only' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'paused', (SELECT count(*) FROM public.profiles WHERE paused_at IS NOT NULL),
    'deleted', (SELECT count(*) FROM public.account_deletions WHERE deleted_on >= v_since),
    'reasons', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('reason', r.reason, 'accounts', r.n) ORDER BY r.n DESC, r.reason)
      FROM (
        SELECT COALESCE(reason, 'none') AS reason, count(*) AS n
        FROM public.account_deletions
        WHERE deleted_on >= v_since
        GROUP BY 1
      ) r
    ), '[]'::jsonb)
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_leaving_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_leaving_summary(integer) TO authenticated;
