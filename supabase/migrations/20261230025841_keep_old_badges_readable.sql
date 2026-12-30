-- Keep the old badges table readable for app builds released before
-- 2026-12-30 (follow-up to one_badge_catalogue).
--
-- Those builds read the profile's "Available Badges" goals from badges and
-- fall back to badge_definitions ordered by requirement_value, a column
-- badge_definitions does not have. Revoking SELECT on badges left them with
-- neither, so the goals row disappeared on every installed phone. This puts
-- back read-only access (RLS stays on; its one policy is SELECT USING true).
-- Nothing writes to badges and nothing awards from it any more.
--
-- Revoke again once app.min_version retires the builds that read it:
--   REVOKE SELECT ON public.badges FROM anon, authenticated;

GRANT SELECT ON public.badges TO anon, authenticated;

COMMENT ON TABLE public.badges IS
  'Unused since 2026-12: badge_definitions is the badge catalogue (user_badges references it). Still readable only for app builds released before 2026-12-30; revoke SELECT, then drop, once app.min_version retires them.';
