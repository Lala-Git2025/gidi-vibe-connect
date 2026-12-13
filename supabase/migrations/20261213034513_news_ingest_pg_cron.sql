-- ============================================================================
-- Gidi News moves from GitHub Actions to pg_cron, every 30 minutes
-- ============================================================================
--
-- WHY
--
-- news-agent.yml asked GitHub for a run every hour. Its last 30 scheduled
-- runs (to 2026-12-13) landed 7 to 16 hours apart, two or three a day: the
-- same free-tier throttling that moved live-traffic (20261006010000) and the
-- traffic radio (20261009000100) here. Stories arrived in lumps half a day
-- apart, and the app's 24-hour feed held 7 of them.
--
-- WHAT RUNS
--
-- The news-ingest edge function reads the publishers' RSS feeds (and Pulse's
-- two listing pages, which have no feed), inserts what is new (the unique
-- index on news.external_url skips anything already held), then briefs up to
-- a dozen unbriefed stories with Gemini. The first run, on 2026-12-13, took
-- 83 s: 53 stories offered, 44 new, 12 briefed, nothing failed.
--
-- CADENCE
--
-- :12 and :42, clear of live-traffic (:00/:15/:30/:45), the traffic radio
-- (:07/:27/:47) and the trending refresh (every 10 minutes from :00). A run
-- with nothing new costs twelve feed fetches and one SELECT; Gemini is called
-- only for stories not yet briefed, about a hundred a day.
--
-- PREREQUISITES (all already in place on 2026-12-13)
--
--   1. The function, deployed without JWT verification because pg_net mints
--      no token; the x-cron-secret header is the gate:
--        npx supabase functions deploy news-ingest --no-verify-jwt
--   2. Function secrets TRAFFIC_CRON_SECRET and GEMINI_API_KEY, both already
--      set for the traffic functions.
--   3. The Vault entry `traffic_cron_secret` from 20261006010000, reused.
--
-- Check it with row freshness, never with job status: pg_cron logs
-- "succeeded" for a request that 401s, because net.http_post reports that it
-- queued the call, not what came back.
--
--   SELECT max(created_at), max(curated_at) FROM news;
--   SELECT status_code, left(content, 300) FROM net._http_response
--     ORDER BY created DESC LIMIT 5;
-- ============================================================================

-- Idempotent: unschedule first so re-applying this, or changing the cadence,
-- does not leave two jobs racing each other.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'gidi-news-every-30-min') THEN
    PERFORM cron.unschedule('gidi-news-every-30-min');
  END IF;
END $$;

SELECT cron.schedule(
  'gidi-news-every-30-min',
  '12,42 * * * *',
  $job$
  SELECT net.http_post(
    url := 'https://xvtjcpwkrsoyrhhptdmc.supabase.co/functions/v1/news-ingest',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      -- Read from Vault at call time, so the secret is not stored in
      -- cron.job.command and can be rotated without rescheduling.
      'x-cron-secret', (
        SELECT decrypted_secret FROM vault.decrypted_secrets
        WHERE name = 'traffic_cron_secret' LIMIT 1
      )
    ),
    body := '{}'::jsonb,
    -- The function stops starting briefs at 100 s and edge functions are cut
    -- off at 150 s, so this waits as long as a run can last.
    timeout_milliseconds := 150000
  );
  $job$
);
