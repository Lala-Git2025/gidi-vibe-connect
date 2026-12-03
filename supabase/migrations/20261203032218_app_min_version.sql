-- A "please update" gate for the consumer app.
--
-- Once the app is in the App Store and Play Store, old versions stay installed
-- for months. This lets an admin retire them: the app reads a minimum version
-- for its platform at launch and on returning to the foreground, and below it
-- shows a full-screen update prompt instead of the app.
--
-- The setting lives in feature_flags, which only admins may read, so the app
-- reaches it through one narrow SECURITY DEFINER function that returns these
-- five fields and nothing else. It returns NULL while the flag is disabled,
-- and the app treats NULL, an error or a timeout as "no update needed": an
-- outage must never lock people out.
--
-- To retire old builds (service role or SQL editor):
--   UPDATE feature_flags
--   SET enabled = true, value = value || '{"android_min": "1.2.0"}'
--   WHERE key = 'app.min_version';
-- Versions are compared numerically part by part, so 1.10.0 > 1.9.0.

INSERT INTO public.feature_flags (key, enabled, value, description)
VALUES (
  'app.min_version',
  false,
  jsonb_build_object(
    'ios_min', '0.0.0',
    'android_min', '0.0.0',
    'ios_store_url', NULL,
    'android_store_url', 'https://play.google.com/store/apps/details?id=com.femola.consumerapp',
    'message', NULL
  ),
  'Consumer app versions below ios_min / android_min must update before use. Enable it and raise the minimum to retire old builds; set ios_store_url once the App Store listing exists.'
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.app_requirements()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'ios_min',           value->>'ios_min',
    'android_min',       value->>'android_min',
    'ios_store_url',     value->>'ios_store_url',
    'android_store_url', value->>'android_store_url',
    'message',           value->>'message'
  )
  FROM public.feature_flags
  WHERE key = 'app.min_version' AND enabled;
$$;

REVOKE EXECUTE ON FUNCTION public.app_requirements() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_requirements() TO anon, authenticated, service_role;
