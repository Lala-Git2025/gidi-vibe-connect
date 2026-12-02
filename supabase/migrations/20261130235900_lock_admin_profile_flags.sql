-- can_manage_users decides which Admins may call admin_set_user_role(), so an
-- Admin must not be able to grant it to themselves. "Admins can update own
-- admin profile" was USING (auth.uid() = user_id) with no column restriction.
-- No client writes admin_profiles; Super Admins keep "Super Admins can update
-- all admin profiles", and admins keep "Admins can view own admin profile".
--
-- Kept apart from lock_profile_role because the Supabase MCP server holds any
-- DROP for a confirmation prompt the VS Code panel cannot show. Idempotent, so
-- running it from the SQL editor first and `db push` later is harmless.
--
-- Superseded on 2026-12-02: 20261202030518_close_authorization_gaps narrows
-- the policy to service_role (ALTER POLICY, no DROP needed), which closes the
-- hole. Running this afterwards only removes the now-inert policy.

DROP POLICY IF EXISTS "Admins can update own admin profile" ON public.admin_profiles;
