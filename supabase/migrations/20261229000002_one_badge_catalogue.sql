-- One badge catalogue (audit SCH-001), and badge awards that no longer abort
-- the stat increment that earned them.
--
-- Two catalogues had grown side by side. user_badges.badge_id references
-- badge_definitions (9 rows, emoji stored as mojibake, requirement types such
-- as 'checkins' that match no user_stats column). check_and_award_badges
-- iterated the other table, badges (21 rows), and inserted badges.id into
-- user_badges. The first time anyone qualified for a badge, that insert broke
-- the foreign key, and the exception rolled back the increment_user_stat call
-- around it: every user_stats row was still all zeros, never updated since
-- it was created, while posts existed.
--
-- badge_definitions stays the catalogue, because it is what the foreign key
-- points at and re-pointing the key would mean dropping it. The 21 badges the
-- profile screen has shown as goals are copied in under the same ids. The 9
-- old definitions are switched off (is_active = false), not deleted. The
-- badges table is left in place, unread, with its grants removed.

INSERT INTO public.badge_definitions
  (id, name, description, icon_emoji, category, requirement_type, requirement_count, points, is_active)
SELECT b.id, b.name, b.description, b.icon, b.category, b.requirement_type, b.requirement_value, b.xp_reward, true
  FROM public.badges b
ON CONFLICT (id) DO NOTHING;

UPDATE public.badge_definitions
   SET is_active = false
 WHERE id NOT IN (SELECT id FROM public.badges)
   AND is_active;

CREATE OR REPLACE FUNCTION public.check_and_award_badges(p_user_id uuid)
 RETURNS TABLE(badge_name text, badge_icon text, xp_earned integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  user_stats_record record;
  badge_record record;
  stat_value integer;
  inserted integer;
BEGIN
  IF auth.uid() IS NOT NULL AND auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'check_and_award_badges: callers may only evaluate their own badges';
  END IF;

  SELECT * INTO user_stats_record FROM public.user_stats WHERE user_id = p_user_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  FOR badge_record IN
    SELECT * FROM public.badge_definitions
     WHERE is_active AND requirement_count IS NOT NULL
  LOOP
    CASE badge_record.requirement_type
      WHEN 'venues_visited'  THEN stat_value := user_stats_record.venues_visited;
      WHEN 'events_attended' THEN stat_value := user_stats_record.events_attended;
      WHEN 'reviews_written' THEN stat_value := user_stats_record.reviews_written;
      WHEN 'photos_uploaded' THEN stat_value := user_stats_record.photos_uploaded;
      WHEN 'posts_created'   THEN stat_value := user_stats_record.posts_created;
      ELSE CONTINUE;
    END CASE;

    IF stat_value >= badge_record.requirement_count THEN
      INSERT INTO public.user_badges (user_id, badge_id)
      VALUES (p_user_id, badge_record.id)
      ON CONFLICT (user_id, badge_id) DO NOTHING;
      GET DIAGNOSTICS inserted = ROW_COUNT;

      IF inserted > 0 THEN
        badge_name := badge_record.name;
        badge_icon := badge_record.icon_emoji;
        xp_earned  := badge_record.points;
        RETURN NEXT;
      END IF;
    END IF;
  END LOOP;

  RETURN;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.check_and_award_badges(uuid) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.check_and_award_badges(uuid) TO authenticated, service_role;

COMMENT ON TABLE public.badges IS
  'Unused since 2026-12: badge_definitions is the badge catalogue (user_badges references it). Safe to drop.';
REVOKE ALL ON public.badges FROM anon, authenticated;
