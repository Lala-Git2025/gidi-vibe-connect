-- Keep the business name and phone a new owner types into the portal's
-- sign-up form.
--
-- The form has always asked for both. The name went into auth metadata and
-- nowhere else; the phone was not even sent. handle_business_role_assignment
-- creates the owner's business_profiles row with user_id only, so every
-- business owner's row had a null business_name and business_phone (all 3 at
-- the time of writing, each with a name still sitting in raw_user_meta_data).
--
-- This has to happen in the database, not the portal: once email confirmation
-- is on (audit SEC-10), sign-up returns no session, so the portal has no way to
-- write the row itself until the owner clicks the link.
--
-- Values are user-supplied, so they are trimmed, capped and an empty string is
-- stored as NULL. They only fill blanks (COALESCE on conflict), and only for
-- the Business Owner role the function actually granted, never the one asked
-- for.

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  requested TEXT := NEW.raw_user_meta_data->>'role';
  accepted BOOLEAN := COALESCE(NEW.raw_user_meta_data->>'terms_accepted', '') = 'true';
  granted public.user_role := CASE
    WHEN requested IN ('Consumer', 'Business Owner', 'Content Creator')
      THEN requested::public.user_role
    ELSE 'Consumer'
  END;
BEGIN
  INSERT INTO public.profiles (user_id, full_name, username, role, terms_accepted_at, terms_version)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    NEW.raw_user_meta_data->>'username',
    granted,
    CASE WHEN accepted THEN now() END,
    CASE WHEN accepted THEN public.current_terms_version() END
  );

  -- The profiles insert above has already created the business_profiles row
  -- (handle_business_role_assignment); fill in what the sign-up form collected.
  IF granted = 'Business Owner' THEN
    INSERT INTO public.business_profiles (user_id, business_name, business_phone)
    VALUES (
      NEW.id,
      NULLIF(left(btrim(NEW.raw_user_meta_data->>'business_name'), 120), ''),
      NULLIF(left(btrim(NEW.raw_user_meta_data->>'business_phone'), 40), '')
    )
    ON CONFLICT (user_id) DO UPDATE
      SET business_name  = COALESCE(public.business_profiles.business_name,  EXCLUDED.business_name),
          business_phone = COALESCE(public.business_profiles.business_phone, EXCLUDED.business_phone);
  END IF;

  RETURN NEW;
END;
$function$;

-- Recover the names existing owners already gave at sign-up. Fills blanks only.
UPDATE public.business_profiles bp
SET business_name = NULLIF(left(btrim(u.raw_user_meta_data->>'business_name'), 120), '')
FROM auth.users u
WHERE u.id = bp.user_id
  AND bp.business_name IS NULL
  AND NULLIF(btrim(u.raw_user_meta_data->>'business_name'), '') IS NOT NULL;
