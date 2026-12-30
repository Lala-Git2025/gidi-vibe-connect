-- Likes and comments on someone else's post were never counted.
--
-- update_post_likes_count and update_post_comments_count (migration
-- 20260511000000) run as the person liking or commenting. Their UPDATE of
-- social_posts is therefore filtered by its RLS, where only the owner may
-- update a post: on anyone else's post it matched no row, raised nothing, and
-- the count stayed where it was. The app adds one to the count on screen, so
-- it looked right until the feed reloaded and the comment count went back to
-- 0. Found 2026-12-30 by a comment from one test account on another's post:
-- 1 row in comments, comments_count 0.
--
-- As definer they update the counters whoever fires them. They only ever add
-- or subtract one on the post the new or removed row points at, and RLS still
-- decides who may insert or delete a like or comment. Postgres does not check
-- EXECUTE when firing a trigger, so revoking it changes nothing for the
-- triggers and keeps these functions off the callable list.
--
-- No backfill: measured before applying, the only post whose count was wrong
-- was that test account's post, which is deleted with the account.

ALTER FUNCTION public.update_post_likes_count() SECURITY DEFINER;
ALTER FUNCTION public.update_post_comments_count() SECURITY DEFINER;

REVOKE EXECUTE ON FUNCTION public.update_post_likes_count() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.update_post_comments_count() FROM PUBLIC, anon, authenticated;
