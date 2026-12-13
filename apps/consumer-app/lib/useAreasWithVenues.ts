import { useCallback, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { supabase } from '../config/supabase';
import { LAGOS_AREAS, countByArea, type LagosArea } from './areas';

/**
 * The Lagos areas that have at least one venue, busiest first (audit CORE-12).
 *
 * Area shortcuts were hardcoded lists, and only 5 of the 25 areas hold any
 * venue, so half the chips on Search and Discover opened "No venues listed in
 * X yet". A chip that leads to an empty list reads as a broken screen; derive
 * the list from the data, as Explore's category chips and the area screen
 * already do. Counting goes through `countByArea`, so one venue is one area.
 *
 * `failed` is set when the lookup fails, so a screen can hide its shortcuts
 * rather than show none as though Lagos had no venues.
 */
export const useAreasWithVenues = () => {
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('venues').select('location');
    if (error || !data) {
      setFailed(true);
      return;
    }
    setCounts(countByArea(data.map((v: { location: string | null }) => v.location)));
    setFailed(false);
  }, []);

  // Refetch on focus: these screens stay mounted, and a venue added since the
  // last visit should be able to light up its area.
  useFocusEffect(useCallback(() => { load(); }, [load]));

  const areas: (LagosArea & { venueCount: number })[] = counts
    ? LAGOS_AREAS
        .filter(a => counts[a.id])
        .map(a => ({ ...a, venueCount: counts[a.id] }))
        .sort((a, b) => b.venueCount - a.venueCount)
    : [];

  return { areas, loading: counts === null && !failed, failed, reload: load };
};
