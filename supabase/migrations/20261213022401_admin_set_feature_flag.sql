-- Audit ADM-05: the admin portal's Settings switches could never work.
--
-- feature_flags has one policy, "Admins read feature_flags" (SELECT), and no
-- UPDATE policy for anyone, so every toggle in Settings matched zero rows,
-- showed no error, and snapped back on reload. That includes
-- agents.master_enabled, the AI-agent kill switch the page exists to surface.
-- The audit row it then tried to write also failed, because resource_id is a
-- uuid and the flag key is not.
--
-- A Super Admin now flips `enabled` through this function, which writes the
-- audit row in the same transaction (the admin_set_post_hidden pattern), so
-- the log can't record a change that didn't happen. `value` (cost cap,
-- minimum app versions) stays service-role only: there is still no UPDATE
-- policy on the table.

CREATE OR REPLACE FUNCTION public.admin_set_feature_flag(p_key text, p_enabled boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT COALESCE(public.is_super_admin(), false) THEN
    RAISE EXCEPTION 'Only a Super Admin can change feature flags' USING ERRCODE = '42501';
  END IF;

  UPDATE public.feature_flags
     SET enabled = p_enabled, updated_at = now()
   WHERE key = p_key;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Feature flag % not found', p_key USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.admin_audit_log (admin_id, action, resource_type, resource_id, details)
  VALUES (auth.uid(), CASE WHEN p_enabled THEN 'enable_flag' ELSE 'disable_flag' END,
          'feature_flag', NULL, jsonb_build_object('key', p_key, 'enabled', p_enabled));

  RETURN p_enabled;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_feature_flag(text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_feature_flag(text, boolean) TO authenticated, service_role;
