-- Terms and age acceptance, recorded and required before publishing (REL-03).
--
-- The Terms say users must be 18+ and that creating an account means
-- agreeing to them, but sign-up never asked. Apple 1.2 and Google Play's UGC
-- policy both require users to accept terms before they can post.
--
-- * The sign-up form sends `terms_accepted: true` in the user metadata, and
--   handle_new_user stamps the time and the current version.
-- * Accounts made before this (and any made without the form) accept through
--   accept_terms(), which the app calls from a prompt before the first post.
-- * The server stamps the version and the time; the client can only say yes.
--   A trigger pins both columns against direct writes from the API.
-- * Restrictive INSERT policies on the five tables that hold user content
--   refuse a row from anyone who has not accepted, so an old app build or a
--   direct API call cannot skip the prompt.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS terms_version text;

COMMENT ON COLUMN public.profiles.terms_accepted_at IS
  'When the user confirmed they are 18+ and accepted the Terms. Set only by handle_new_user or accept_terms().';
COMMENT ON COLUMN public.profiles.terms_version IS
  'The Terms version accepted: the effective date shown on gidiconnect.com/terms.';

-- The effective date on gidiconnect.com/terms. Change it here when the Terms change.
CREATE OR REPLACE FUNCTION public.current_terms_version()
RETURNS text
LANGUAGE sql
STABLE
AS $$ SELECT '2026-08-10'::text $$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  requested TEXT := NEW.raw_user_meta_data->>'role';
  accepted BOOLEAN := COALESCE(NEW.raw_user_meta_data->>'terms_accepted', '') = 'true';
BEGIN
  INSERT INTO public.profiles (user_id, full_name, username, role, terms_accepted_at, terms_version)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.raw_user_meta_data->>'username',
    CASE
      WHEN requested IN ('Consumer', 'Business Owner', 'Content Creator')
        THEN requested::public.user_role
      ELSE 'Consumer'
    END,
    CASE WHEN accepted THEN now() END,
    CASE WHEN accepted THEN public.current_terms_version() END
  );
  RETURN NEW;
END;
$function$;

-- Only the two SECURITY DEFINER paths above and below may set these columns.
CREATE OR REPLACE FUNCTION public.guard_profile_terms()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.terms_accepted_at := NULL;
      NEW.terms_version := NULL;
    ELSE
      NEW.terms_accepted_at := OLD.terms_accepted_at;
      NEW.terms_version := OLD.terms_version;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE TRIGGER trg_guard_profile_terms
  BEFORE INSERT OR UPDATE OF terms_accepted_at, terms_version ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_terms();

-- The caller confirms they are 18+ and accept the current Terms.
CREATE OR REPLACE FUNCTION public.accept_terms()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  v text := public.current_terms_version();
  stamp timestamptz;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Sign in to accept the Terms' USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
     SET terms_accepted_at = now(), terms_version = v
   WHERE user_id = uid
     AND (terms_accepted_at IS NULL OR terms_version IS DISTINCT FROM v);

  SELECT terms_accepted_at INTO stamp FROM public.profiles WHERE user_id = uid;
  IF stamp IS NULL THEN
    RAISE EXCEPTION 'No profile for this account' USING ERRCODE = 'P0002';
  END IF;
  RETURN stamp;
END;
$function$;

CREATE OR REPLACE FUNCTION public.has_accepted_terms()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
     WHERE user_id = (SELECT auth.uid()) AND terms_accepted_at IS NOT NULL
  )
$$;

REVOKE EXECUTE ON FUNCTION public.accept_terms() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_terms() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.has_accepted_terms() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_accepted_terms() TO authenticated;

CREATE POLICY "Terms accepted before posting" ON public.social_posts
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_accepted_terms());
CREATE POLICY "Terms accepted before commenting" ON public.comments
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_accepted_terms());
CREATE POLICY "Terms accepted before posting a story" ON public.stories
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_accepted_terms());
CREATE POLICY "Terms accepted before creating a community" ON public.communities
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_accepted_terms());
CREATE POLICY "Terms accepted before reviewing" ON public.venue_reviews
  AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (public.has_accepted_terms());
