-- Post and story files become readable exactly when their post or story is
-- (audit SEC-04, step 1 of 2).
--
-- Until now the read rules on the `social-media` and `stories` buckets let
-- only the uploader read their own folder, and the buckets were public, so
-- Storage served every file to anyone holding its link without consulting
-- any rule. A friends-only post's photo, a private account's photos and an
-- expired story were all open to whoever had the URL.
--
-- The new rule: a file is readable by the owner, by an admin, or by anyone
-- who can see a post or story that uses it. The subqueries below run under
-- the caller's own row-level security, so they inherit everything
-- social_posts and stories already enforce: audience (public / followers /
-- mutuals), private accounts, blocks, hidden posts, story expiry, and that
-- signed-out guests see only fully public posts and no stories.
--
-- Matching is on the owner's folder plus an exact URL suffix: rows store the
-- full public-style URL, which orphaned_media() and media-cleanup also match
-- on, and the folder test keeps each check to one author's posts. right() is
-- used rather than LIKE because file names contain `_`, a LIKE wildcard.
--
-- This step changes nothing for the app on its own: the buckets are still
-- public. Step 2 makes them private once the app fetches media through
-- signed URLs, which Storage issues only when this rule allows.
--
-- ALTER POLICY rather than DROP/CREATE, and the old names stay: renaming a
-- policy on storage.objects needs its owner (supabase_storage_admin), which
-- only the Storage dashboard has. So, despite their names:
--   "Public can view post images"   = post media visible with its post
--   "Anyone can view story images"  = story media visible with its story
--   "Social media public read", "Stories public read" = owner reads own folder

-- ── social-media: post images ───────────────────────────────────────────
ALTER POLICY "Public can view post images" ON storage.objects
  TO anon, authenticated
  USING (
    bucket_id = 'social-media'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR COALESCE(public.is_admin(), false)
      OR EXISTS (
        SELECT 1
        FROM public.social_posts p
        WHERE p.user_id::text = (storage.foldername(objects.name))[1]
          AND p.media_urls IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM unnest(p.media_urls) AS u(url)
            WHERE right(u.url, length('/social-media/' || objects.name)) = '/social-media/' || objects.name
          )
      )
    )
  );

-- ── stories: story images and videos ────────────────────────────────────
-- Stories are visible to signed-in users only, so guests get nothing here.
ALTER POLICY "Anyone can view story images" ON storage.objects
  TO authenticated
  USING (
    bucket_id = 'stories'
    AND (
      (storage.foldername(name))[1] = (SELECT auth.uid())::text
      OR COALESCE(public.is_admin(), false)
      OR EXISTS (
        SELECT 1
        FROM public.stories s
        WHERE s.user_id::text = (storage.foldername(objects.name))[1]
          AND right(s.image_url, length('/stories/' || objects.name)) = '/stories/' || objects.name
      )
    )
  );
