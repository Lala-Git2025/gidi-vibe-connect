-- =====================================================
-- Nobody becomes an admin by asking.
--
-- Two routes let any visitor holding the public key make themselves an
-- Admin or Super Admin, and through is_admin() reach every admin RLS grant:
--
--   1. handle_new_user() copied raw_user_meta_data->>'role' into
--      profiles.role with no allowlist, and signup metadata is whatever the
--      client sends: signUp({ options: { data: { role: 'Super Admin' } } }).
--      (Audit BIZ-01.)
--   2. "Users can update their own profile" is USING (auth.uid() = user_id)
--      with no column restriction, so a signed-in user could PATCH their own
--      role. (Audit SOC-01.)
--
-- Business-portal signup legitimately sends role 'Business Owner' and nothing
-- else ever sets that role, so signup keeps an allowlist rather than ignoring
-- the field. Everything outside it becomes 'Consumer' (a bad value used to
-- fail the enum cast and abort the signup instead).
--
-- Role changes after signup go through admin_set_user_role() only. The
-- admin portal's direct UPDATE matched no RLS policy and silently changed
-- nothing while still writing a role_change audit row (audit ADM-02); the
-- function makes the change and its audit row in one transaction.
--
-- can_manage_users decides which Admins may use that function, and it follows
-- the role (section 3). The companion migration lock_admin_profile_flags
-- removes the policy that let an Admin grant it to themselves.
-- =====================================================

-- ── 1. Signup: allowlist the self-service roles ──────────────────────────────

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
DECLARE
  requested TEXT := NEW.raw_user_meta_data->>'role';
BEGIN
  INSERT INTO public.profiles (user_id, full_name, username, role)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.raw_user_meta_data->>'username',
    CASE
      WHEN requested IN ('Consumer', 'Business Owner', 'Content Creator')
        THEN requested::public.user_role
      ELSE 'Consumer'
    END
  );
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- ── 2. Guard: API callers cannot set or change a role ────────────────────────
--
-- SECURITY INVOKER on purpose: current_user is then the role the request
-- runs as. PostgREST requests run as anon or authenticated and are checked.
-- Definer functions (handle_new_user, admin_set_user_role) run as their
-- owner, and the service role and SQL editor run as themselves, so those
-- pass. A row a user creates for themselves may only carry a self-service
-- role, the same set signup allows. BEFORE INSERT fires before ON CONFLICT is
-- resolved, so clients must never send role in a profiles upsert: an admin
-- re-sending their own unchanged role would be refused.

CREATE OR REPLACE FUNCTION public.guard_profile_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.role NOT IN ('Consumer', 'Business Owner', 'Content Creator') THEN
      RAISE EXCEPTION 'role % cannot be self-assigned', NEW.role
        USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.role IS DISTINCT FROM OLD.role THEN
    RAISE EXCEPTION 'profiles.role can only be changed through admin_set_user_role()'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_guard_profile_role
  BEFORE INSERT OR UPDATE OF role ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_role();

-- ── 3. The one path for changing a role ──────────────────────────────────────
--
-- Super Admin: any role, for anyone but themselves. Admin with
-- can_manage_users: only among the non-admin roles, so granting or removing
-- admin rights stays with Super Admins. Nobody changes their own role, and
-- both rows are locked in a fixed order first, so two Super Admins demoting
-- each other at once cannot leave the platform with none.
--
-- can_manage_users follows the role: on for Super Admin, off for Admin, and
-- every admin flag off when someone leaves the admin tier. The role-assignment
-- trigger only creates the admin_profiles row and never rewrites it.

CREATE OR REPLACE FUNCTION public.admin_set_user_role(p_user_id UUID, p_role public.user_role)
RETURNS public.user_role
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  caller UUID := auth.uid();
  caller_role public.user_role;
  caller_manages_users BOOLEAN;
  old_role public.user_role;
  target_name TEXT;
BEGIN
  IF caller IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  IF p_user_id = caller THEN
    RAISE EXCEPTION 'you cannot change your own role' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.profiles
  WHERE user_id IN (caller, p_user_id)
  ORDER BY user_id
  FOR UPDATE;

  SELECT role INTO caller_role FROM public.profiles WHERE user_id = caller;

  SELECT role, full_name INTO old_role, target_name
  FROM public.profiles WHERE user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no profile for user %', p_user_id USING ERRCODE = 'P0002';
  END IF;

  IF caller_role IS DISTINCT FROM 'Super Admin' THEN
    SELECT can_manage_users INTO caller_manages_users
    FROM public.admin_profiles WHERE user_id = caller;

    IF caller_role IS DISTINCT FROM 'Admin' OR NOT COALESCE(caller_manages_users, false) THEN
      RAISE EXCEPTION 'not allowed to change roles' USING ERRCODE = '42501';
    END IF;
    IF old_role IN ('Admin', 'Super Admin') OR p_role IN ('Admin', 'Super Admin') THEN
      RAISE EXCEPTION 'only a Super Admin can grant or remove admin roles' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF old_role = p_role THEN
    RETURN p_role;
  END IF;

  UPDATE public.profiles SET role = p_role WHERE user_id = p_user_id;

  IF p_role IN ('Admin', 'Super Admin') THEN
    UPDATE public.admin_profiles
    SET can_manage_users = (p_role = 'Super Admin')
    WHERE user_id = p_user_id;
  ELSIF old_role IN ('Admin', 'Super Admin') THEN
    UPDATE public.admin_profiles
    SET can_manage_users = false, can_manage_venues = false,
        can_manage_promotions = false, can_manage_content = false
    WHERE user_id = p_user_id;
  END IF;

  INSERT INTO public.admin_audit_log (admin_id, action, resource_type, resource_id, details)
  VALUES (
    caller, 'role_change', 'profile', p_user_id,
    jsonb_build_object('name', COALESCE(NULLIF(target_name, ''), p_user_id::TEXT), 'from', old_role, 'target', p_role)
  );

  RETURN p_role;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_user_role(UUID, public.user_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(UUID, public.user_role) TO authenticated;
