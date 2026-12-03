-- Post and story media go private (audit SEC-04, step 2 of 2).
--
-- With the buckets public, Storage served /object/public/... links to anyone,
-- without consulting a rule. Private buckets serve files only through signed
-- URLs, which Storage issues only when the read rules from step 1
-- (20261203043231) allow: the viewer can see a post or story that uses the
-- file. The app fetches post and story media through lib/media.ts, which
-- requests those signed URLs.
--
-- Avatars, venue photos and event images stay public on purpose: they are
-- meant to be seen by anyone, signed in or not.
--
-- Rows keep their public-style URLs as the file's identifier; nothing in the
-- data changes. To undo: set public = true again.

UPDATE storage.buckets
SET public = false
WHERE id IN ('social-media', 'stories');
