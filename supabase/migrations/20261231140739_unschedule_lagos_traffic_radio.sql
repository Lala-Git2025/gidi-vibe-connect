-- ============================================================================
-- Lagos Traffic Radio is removed; traffic comes only from Google's Routes API
-- ============================================================================
--
-- The radio job (20261009000100_lagos_traffic_pg_cron) called the
-- lagos-traffic edge function every 20 minutes. It last wrote a report on
-- 2026-11-17, and pg_cron logged all 504 runs of the following week as
-- succeeded, because net.http_post reports that a request was queued, not
-- what came back. Traffic now comes only from live-traffic-every-15-min.
--
-- traffic_reports stays. App builds from before this change still read it
-- (they show "No radio reports since 17 Nov"), and removing it needs a DROP:
-- do that once app.min_version retires those builds. The Vault secret
-- traffic_cron_secret stays too: live-traffic uses it.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'lagos-traffic-every-20-min') then
    perform cron.unschedule('lagos-traffic-every-20-min');
  end if;
end $$;
