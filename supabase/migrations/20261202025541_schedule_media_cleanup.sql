-- Daily media cleanup (SEC-04).
--
-- Runs at 03:30 UTC, half an hour after cleanup-expired-stories (03:00)
-- deletes story rows that expired more than 24 hours ago, so their files are
-- orphaned by the time this looks. media-cleanup removes every file in the
-- stories, social-media and avatars buckets that no row refers to and that is
-- older than 6 hours (public.orphaned_media()). Story media therefore goes
-- within about a day of the row, and a deleted post's image by the next run.
--
-- The cron secret is read from Vault at call time, as for the traffic jobs,
-- so it never sits in cron.job.command. cron.schedule() replaces a job of the
-- same name, so re-running this is safe.

SELECT cron.schedule(
  'media-cleanup-daily',
  '30 3 * * *',
  $cmd$
  SELECT net.http_post(
    url := 'https://xvtjcpwkrsoyrhhptdmc.supabase.co/functions/v1/media-cleanup',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (
        SELECT decrypted_secret FROM vault.decrypted_secrets
        WHERE name = 'traffic_cron_secret' LIMIT 1
      )
    ),
    body := '{"delete": true}'::jsonb,
    timeout_milliseconds := 120000
  );
  $cmd$
);
