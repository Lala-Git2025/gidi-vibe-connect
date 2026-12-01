-- =====================================================
-- What the platform sells, and what admins moderate, enforced in the database.
--
-- Paid and trust flags were writable by the people they describe:
--   * venues: an owner could UPDATE is_promoted / promoted_until /
--     promotion_label / is_verified / rating on their own venue, and any
--     signed-in user could INSERT a venue carrying them (audit SEC-03).
--   * business_subscriptions: owner INSERT/UPDATE policies had no column
--     restriction, so tier and every entitlement were self-service, and
--     can_create_offers() reads that same row (audit BIZ-02).
--   * business_profiles: an owner could set their own is_verified.
--
-- Admin moderation was the mirror image: the admin portal's writes matched no
-- RLS policy, changed nothing, and still wrote audit rows (audit ADM-01,
-- ADM-03), and the verification queue's SELECT policy depended on an
-- admin_permissions table nothing populates (ADM-04). approve/reject also
-- let anonymous callers through: is_admin() is NULL without a session and
-- `IF NOT NULL` does not raise (audit SEC-02).
--
-- Guards are triggers rather than policy rewrites so they hold whatever
-- policies exist, and because the live policies have drifted from the repo.
-- Like guard_profile_role they are SECURITY INVOKER and check current_user:
-- API callers (anon, authenticated) are restricted unless they are admins;
-- the service role, definer functions and the SQL editor pass.
--
-- No DROP statements: the Supabase MCP server refuses them from VS Code.
-- =====================================================

-- ── 1. Venues: paid and trust flags ──────────────────────────────────────────
--
-- Protected columns are pinned, not rejected: the portal sends whole-row
-- payloads and should not fail for carrying a value it merely read back.
-- A new venue is verified exactly when its owner's business is.

CREATE OR REPLACE FUNCTION public.guard_venue_flags()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_max INTEGER;
  v_count INTEGER;
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR COALESCE(public.is_admin(), false) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF public.auth_role() IS DISTINCT FROM 'Business Owner' THEN
      RAISE EXCEPTION 'only business owners can create venues' USING ERRCODE = '42501';
    END IF;

    SELECT max_venues INTO v_max FROM public.business_subscriptions WHERE user_id = auth.uid();
    SELECT count(*) INTO v_count FROM public.venues WHERE owner_id = auth.uid();
    IF v_count >= COALESCE(v_max, 1) THEN
      RAISE EXCEPTION 'venue limit reached for your plan (% of %)', v_count, COALESCE(v_max, 1)
        USING ERRCODE = '42501';
    END IF;

    NEW.owner_id        := auth.uid();
    NEW.is_promoted     := false;
    NEW.promoted_until  := NULL;
    NEW.promotion_label := NULL;
    NEW.rating          := 0;
    NEW.ratings_total   := NULL;
    NEW.is_verified     := COALESCE(
      (SELECT bp.is_verified FROM public.business_profiles bp WHERE bp.user_id = auth.uid()), false);
  ELSE
    NEW.owner_id        := OLD.owner_id;
    NEW.is_promoted     := OLD.is_promoted;
    NEW.promoted_until  := OLD.promoted_until;
    NEW.promotion_label := OLD.promotion_label;
    NEW.rating          := OLD.rating;
    NEW.ratings_total   := OLD.ratings_total;
    NEW.is_verified     := OLD.is_verified;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_guard_venue_flags
  BEFORE INSERT OR UPDATE ON public.venues
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_venue_flags();

-- ── 2. Subscriptions: tier and entitlements ──────────────────────────────────
--
-- Named to sort before set_subscription_limits_trigger, which then derives the
-- limits from the pinned tier. A self-created row is always Free; a self-update
-- cannot change anything that is paid for.

CREATE OR REPLACE FUNCTION public.guard_subscription_entitlements()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR COALESCE(public.is_admin(), false) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.tier                 := 'Free';
    NEW.status               := 'active';
    NEW.trial_ends_at        := now() + interval '30 days';
    NEW.current_period_start := now();
    NEW.current_period_end   := now() + interval '1 month';
  ELSE
    NEW.user_id              := OLD.user_id;
    NEW.tier                 := OLD.tier;
    NEW.status               := OLD.status;
    NEW.trial_ends_at        := OLD.trial_ends_at;
    NEW.current_period_start := OLD.current_period_start;
    NEW.current_period_end   := OLD.current_period_end;
    NEW.max_venues           := OLD.max_venues;
    NEW.max_photos_per_venue := OLD.max_photos_per_venue;
    NEW.max_events_per_month := OLD.max_events_per_month;
    NEW.can_create_offers    := OLD.can_create_offers;
    NEW.can_view_analytics   := OLD.can_view_analytics;
    NEW.can_manage_menu      := OLD.can_manage_menu;
    NEW.priority_listing     := OLD.priority_listing;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER guard_subscription_entitlements
  BEFORE INSERT OR UPDATE ON public.business_subscriptions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_subscription_entitlements();

-- ── 3. Business profiles: verification is granted, not claimed ───────────────

CREATE OR REPLACE FUNCTION public.guard_business_verification()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR COALESCE(public.is_admin(), false) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.is_verified := false;
    NEW.verified_at := NULL;
  ELSE
    NEW.user_id     := OLD.user_id;
    NEW.is_verified := OLD.is_verified;
    NEW.verified_at := OLD.verified_at;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_guard_business_verification
  BEFORE INSERT OR UPDATE ON public.business_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_business_verification();

-- ── 4. Verification decisions: admins only, audited, and they reach venues ───

CREATE OR REPLACE FUNCTION public.approve_verification(p_request_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user_id UUID;
  v_name TEXT;
BEGIN
  IF NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only admins can approve verification requests' USING ERRCODE = '42501';
  END IF;

  UPDATE public.verification_requests
     SET status      = 'approved',
         reviewed_by = auth.uid(),
         reviewed_at = NOW(),
         updated_at  = NOW()
   WHERE id = p_request_id
     AND status = 'pending'
   RETURNING user_id, business_name INTO v_user_id, v_name;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Request % not found or not pending', p_request_id;
  END IF;

  UPDATE public.business_profiles
     SET is_verified = TRUE,
         verified_at = NOW(),
         updated_at  = NOW()
   WHERE user_id = v_user_id;

  UPDATE public.venues SET is_verified = TRUE WHERE owner_id = v_user_id;

  INSERT INTO public.admin_audit_log (admin_id, action, resource_type, resource_id, details)
  VALUES (auth.uid(), 'approve', 'verification_request', p_request_id,
          jsonb_build_object('name', COALESCE(v_name, v_user_id::TEXT), 'user_id', v_user_id));
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_verification(p_request_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_user_id UUID;
  v_name TEXT;
BEGIN
  IF NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only admins can reject verification requests' USING ERRCODE = '42501';
  END IF;

  UPDATE public.verification_requests
     SET status           = 'rejected',
         reviewed_by      = auth.uid(),
         reviewed_at      = NOW(),
         rejection_reason = p_reason,
         updated_at       = NOW()
   WHERE id = p_request_id
     AND status = 'pending'
   RETURNING user_id, business_name INTO v_user_id, v_name;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Request % not found or not pending', p_request_id;
  END IF;

  INSERT INTO public.admin_audit_log (admin_id, action, resource_type, resource_id, details)
  VALUES (auth.uid(), 'reject', 'verification_request', p_request_id,
          jsonb_build_object('name', COALESCE(v_name, v_user_id::TEXT), 'user_id', v_user_id, 'reason', p_reason));
END;
$$;

REVOKE EXECUTE ON FUNCTION public.approve_verification(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.reject_verification(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_verification(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_verification(uuid, text) TO authenticated;

-- ── 5. Hiding a reported post: one transaction, one audit row ────────────────
--
-- Reversible soft flag only; deleting a post stays out of the admin portal.

CREATE OR REPLACE FUNCTION public.admin_set_post_hidden(
  p_post_id uuid, p_hidden boolean, p_reason text DEFAULT NULL, p_report_id uuid DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
  IF NOT COALESCE(public.is_admin(), false) THEN
    RAISE EXCEPTION 'Only admins can hide or restore posts' USING ERRCODE = '42501';
  END IF;

  UPDATE public.social_posts
     SET is_hidden     = p_hidden,
         hidden_reason = CASE WHEN p_hidden THEN p_reason END,
         hidden_at     = CASE WHEN p_hidden THEN NOW() END
   WHERE id = p_post_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Post % not found', p_post_id USING ERRCODE = 'P0002';
  END IF;

  IF p_report_id IS NOT NULL THEN
    UPDATE public.post_reports
       SET status = CASE WHEN p_hidden THEN 'actioned' ELSE 'reviewed' END
     WHERE id = p_report_id AND post_id = p_post_id;
  END IF;

  INSERT INTO public.admin_audit_log (admin_id, action, resource_type, resource_id, details)
  VALUES (auth.uid(), CASE WHEN p_hidden THEN 'hide_post' ELSE 'unhide_post' END, 'social_post', p_post_id,
          jsonb_build_object('report_id', p_report_id, 'reason', p_reason));

  RETURN p_hidden;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_set_post_hidden(uuid, boolean, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_post_hidden(uuid, boolean, text, uuid) TO authenticated;

-- ── 6. Admin policies the portal has always assumed ──────────────────────────

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'events' AND policyname = 'Admins can update all events') THEN
    CREATE POLICY "Admins can update all events" ON public.events
      FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'communities' AND policyname = 'Admins can update all communities') THEN
    CREATE POLICY "Admins can update all communities" ON public.communities
      FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
  END IF;
  -- Without this a retired community vanishes from the manager and cannot be restored.
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'communities' AND policyname = 'Admins can view all communities') THEN
    CREATE POLICY "Admins can view all communities" ON public.communities
      FOR SELECT TO authenticated USING (public.is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'verification_requests' AND policyname = 'Admins can view verification queue') THEN
    CREATE POLICY "Admins can view verification queue" ON public.verification_requests
      FOR SELECT TO authenticated USING (public.is_admin());
  END IF;
END $$;
