-- Profile phone and location are no longer readable through the API (SEC-09).
--
-- profiles is readable by anyone, which the app needs (names, avatars, People
-- search), but the table also carries phone and location, and the business
-- portal's Settings wrote the owner's phone there. Both are empty today; the
-- portal now keeps the phone on business_profiles, which only its owner and
-- admins can read.
--
-- Postgres cannot hide a column from a role that holds table-level SELECT, so
-- the table grant is replaced with a column list. Two consequences:
--   * select('*') on profiles fails for anon and authenticated. Name columns.
--   * A NEW profiles column is invisible to the API until it is added here.
--     Add it with: GRANT SELECT (<column>) ON public.profiles TO anon, authenticated;
--
-- APPLY ONLY AFTER the business and admin portals that select named columns
-- (PR with this file) are live: the previous builds use select('*') to load
-- the signed-in profile, and would lock their users out.

REVOKE SELECT ON public.profiles FROM anon, authenticated;

GRANT SELECT (
  id, user_id, full_name, avatar_url, bio, role, username,
  created_at, updated_at, follower_count, following_count, is_private,
  terms_accepted_at, terms_version
) ON public.profiles TO anon, authenticated;
