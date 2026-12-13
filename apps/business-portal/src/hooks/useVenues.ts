import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';
import { useBusinessAuth } from '../contexts/BusinessAuthContext';

export interface Venue {
  id: string;
  name: string;
  description: string;
  location: string;
  category: string;
  contact_phone?: string;
  contact_email?: string;
  website_url?: string;
  instagram_handle?: string;
  opening_hours?: any;
  price_range?: string;
  tags?: string[];
  amenities?: string[];
  professional_media_urls?: string[];
  owner_id: string;
  is_verified: boolean;
  is_promoted: boolean;
  promoted_until?: string | null;
  promotion_label?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateVenueData {
  name: string;
  description: string;
  location: string;
  category: string;
  contact_phone?: string;
  contact_email?: string;
  website_url?: string;
  instagram_handle?: string;
  opening_hours?: any;
  price_range?: string;
  tags?: string[];
  amenities?: string[];
}

export interface UpdateVenueData extends Partial<CreateVenueData> {
  id: string;
}

/**
 * Hook to fetch all venues owned by the current user
 */
export function useVenues() {
  const { user } = useBusinessAuth();

  return useQuery({
    queryKey: ['venues', user?.id],
    queryFn: async () => {
      if (!user) throw new Error('User not authenticated');

      const { data, error } = await supabase
        .from('venues')
        .select('*')
        .eq('owner_id', user.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data as Venue[];
    },
    enabled: !!user,
  });
}

/**
 * Hook to fetch a single venue by ID
 */
export function useVenue(venueId: string | undefined) {
  const { user, profile } = useBusinessAuth();
  const isAdmin = profile?.role === 'Admin' || profile?.role === 'Super Admin';

  return useQuery({
    queryKey: ['venue', venueId],
    queryFn: async () => {
      if (!venueId) throw new Error('Venue ID is required');

      let query = supabase
        .from('venues')
        .select('*')
        .eq('id', venueId);

      // Non-admins are scoped to their own venues; admins can view any venue
      if (!isAdmin) {
        query = query.eq('owner_id', user?.id);
      }

      const { data, error } = await query.single();

      if (error) throw error;
      return data as Venue;
    },
    enabled: !!venueId && !!user,
  });
}

/**
 * Hook to create a new venue
 */
export function useCreateVenue() {
  const queryClient = useQueryClient();
  const { user } = useBusinessAuth();

  return useMutation({
    mutationFn: async (venueData: CreateVenueData) => {
      if (!user) throw new Error('User not authenticated');

      const session = (await supabase.auth.getSession()).data.session;
      if (!session) throw new Error('No active session — please sign in again');

      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/create-venue`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${session.access_token}`,
            'apikey': import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY,
          },
          body: JSON.stringify(venueData),
        }
      );

      if (!response.ok) {
        const err = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
        throw new Error(err.error || `Failed to create venue (${response.status})`);
      }

      const data = await response.json();
      return data as Venue;
    },
    onSuccess: () => {
      // Invalidate and refetch venues list
      queryClient.invalidateQueries({ queryKey: ['venues'] });
    },
  });
}

/**
 * Hook to update an existing venue
 */
export function useUpdateVenue() {
  const queryClient = useQueryClient();
  const { user } = useBusinessAuth();

  return useMutation({
    mutationFn: async ({ id, ...venueData }: UpdateVenueData) => {
      if (!user) throw new Error('User not authenticated');

      const { data, error } = await supabase
        .from('venues')
        .update({
          ...venueData,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('owner_id', user.id) // Ensure user owns this venue
        .select()
        .single();

      if (error) throw error;
      return data as Venue;
    },
    onSuccess: (data) => {
      // Invalidate both the list and individual venue queries
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      queryClient.invalidateQueries({ queryKey: ['venue', data.id] });
    },
  });
}

/**
 * Hook to delete a venue
 */
export function useDeleteVenue() {
  const queryClient = useQueryClient();
  const { user } = useBusinessAuth();

  return useMutation({
    mutationFn: async (venueId: string) => {
      if (!user) throw new Error('User not authenticated');

      const { error } = await supabase
        .from('venues')
        .delete()
        .eq('id', venueId)
        .eq('owner_id', user.id); // Ensure user owns this venue

      if (error) throw error;
      return venueId;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['venues'] });
    },
  });
}

/**
 * Hook to upload venue photos
 */
export function useUploadVenuePhoto() {
  const queryClient = useQueryClient();
  const { user, subscription } = useBusinessAuth();

  return useMutation({
    mutationFn: async ({
      venueId,
      file,
    }: {
      venueId: string;
      file: File;
    }) => {
      if (!user) throw new Error('User not authenticated');

      // Get current venue to check photo count
      const { data: venue, error: venueError } = await supabase
        .from('venues')
        .select('professional_media_urls')
        .eq('id', venueId)
        .eq('owner_id', user.id)
        .single();

      if (venueError) throw venueError;

      const currentPhotoCount = venue.professional_media_urls?.length || 0;
      const maxPhotos = subscription?.max_photos_per_venue || 10;

      if (currentPhotoCount >= maxPhotos) {
        throw new Error(
          `Photo limit reached. You can upload up to ${maxPhotos} photo(s) per venue on your ${subscription?.tier || 'Free'} plan. Upgrade to add more photos.`
        );
      }

      // Upload file to Supabase Storage
      const fileExt = file.name.split('.').pop();
      const fileName = `${venueId}/${Date.now()}.${fileExt}`;

      const { error: uploadError } = await supabase.storage
        .from('venue-photos')
        .upload(fileName, file, {
          cacheControl: '3600',
          upsert: false,
        });

      if (uploadError) throw uploadError;

      // Get public URL
      const {
        data: { publicUrl },
      } = supabase.storage.from('venue-photos').getPublicUrl(fileName);

      // Update venue's professional_media_urls array
      const updatedUrls = [...(venue.professional_media_urls || []), publicUrl];

      const { data, error: updateError } = await supabase
        .from('venues')
        .update({
          professional_media_urls: updatedUrls,
          updated_at: new Date().toISOString(),
        })
        .eq('id', venueId)
        .eq('owner_id', user.id)
        .select()
        .single();

      if (updateError) throw updateError;
      return data as Venue;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      queryClient.invalidateQueries({ queryKey: ['venue', data.id] });
    },
  });
}

/**
 * Hook to delete a venue photo
 */
export function useDeleteVenuePhoto() {
  const queryClient = useQueryClient();
  const { user } = useBusinessAuth();

  return useMutation({
    mutationFn: async ({
      venueId,
      photoUrl,
    }: {
      venueId: string;
      photoUrl: string;
    }) => {
      if (!user) throw new Error('User not authenticated');

      // Get current venue
      const { data: venue, error: venueError } = await supabase
        .from('venues')
        .select('professional_media_urls')
        .eq('id', venueId)
        .eq('owner_id', user.id)
        .single();

      if (venueError) throw venueError;

      // Remove the photo URL from the array
      const updatedUrls = (venue.professional_media_urls || []).filter(
        (url: string) => url !== photoUrl
      );

      // Extract file path from URL for storage deletion
      const urlParts = photoUrl.split('/venue-photos/');
      if (urlParts.length > 1) {
        const filePath = urlParts[1];
        await supabase.storage.from('venue-photos').remove([filePath]);
      }

      // Update venue
      const { data, error: updateError } = await supabase
        .from('venues')
        .update({
          professional_media_urls: updatedUrls,
          updated_at: new Date().toISOString(),
        })
        .eq('id', venueId)
        .eq('owner_id', user.id)
        .select()
        .single();

      if (updateError) throw updateError;
      return data as Venue;
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['venues'] });
      queryClient.invalidateQueries({ queryKey: ['venue', data.id] });
    },
  });
}

/**
 * Hook to get venue statistics for dashboard
 */
export function useVenueStats() {
  const { user } = useBusinessAuth();

  return useQuery({
    queryKey: ['venue-stats', user?.id],
    queryFn: async () => {
      if (!user) throw new Error('User not authenticated');

      // Get total venues count
      const { count: totalVenues, error: countError } = await supabase
        .from('venues')
        .select('*', { count: 'exact', head: true })
        .eq('owner_id', user.id);

      if (countError) throw countError;

      // Get total profile views (last 30 days)
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

      // A failed venue lookup used to become an empty id list, so the views
      // card read 0 instead of failing (BIZ-09).
      const { data: owned, error: ownedError } = await supabase
        .from('venues')
        .select('id')
        .eq('owner_id', user.id);
      if (ownedError) throw ownedError;

      const { data: analyticsData, error: analyticsError } = await supabase
        .from('venue_analytics')
        .select('profile_views, venue_id')
        .gte('date', thirtyDaysAgo.toISOString().split('T')[0])
        .in('venue_id', (owned ?? []).map((v: { id: string }) => v.id));

      if (analyticsError) throw analyticsError;

      const totalViews = analyticsData?.reduce(
        (sum, record) => sum + (record.profile_views || 0),
        0
      ) || 0;

      return {
        totalVenues: totalVenues || 0,
        totalViews,
      };
    },
    enabled: !!user,
  });
}

/**
 * 7-day daily view series for the dashboard chart, plus the preceding 7 days
 * for the "last week" comparison line. Returns zero-filled arrays so the
 * chart always renders a full week even on sparse days.
 */
export function useWeeklyViews() {
  const { user } = useBusinessAuth();

  return useQuery({
    queryKey: ['weekly-views', user?.id],
    queryFn: async () => {
      if (!user) throw new Error('User not authenticated');

      const { data: venues, error: venuesError } = await supabase
        .from('venues')
        .select('id')
        .eq('owner_id', user.id);
      // A failed lookup is not "no venues": that would chart zeros (BIZ-09).
      if (venuesError) throw venuesError;

      const venueIds = (venues ?? []).map((v: { id: string }) => v.id);
      const empty = { current: Array(7).fill(0), previous: Array(7).fill(0), total: 0 };
      if (venueIds.length === 0) return empty;

      // 14 days back, so we get this week and the comparison week in one query.
      const start = new Date();
      start.setDate(start.getDate() - 13);
      const startKey = start.toISOString().split('T')[0];

      const { data, error } = await supabase
        .from('venue_analytics')
        .select('date, profile_views')
        .in('venue_id', venueIds)
        .gte('date', startKey);

      if (error) throw error;

      // Bucket by day offset from `start` (0..13).
      const buckets = Array(14).fill(0);
      for (const row of data ?? []) {
        const offset = Math.floor(
          (new Date((row as any).date).getTime() - start.getTime()) / 86_400_000,
        );
        if (offset >= 0 && offset < 14) buckets[offset] += (row as any).profile_views || 0;
      }

      const previous = buckets.slice(0, 7);
      const current = buckets.slice(7);
      return { current, previous, total: current.reduce((a, b) => a + b, 0) };
    },
    enabled: !!user,
  });
}

/**
 * Real activity across the owner's venues — check-ins, reviews, and RSVPs to
 * their events — merged into one recency-sorted feed.
 */
export function useVenueActivity(limit = 5) {
  const { user } = useBusinessAuth();

  return useQuery({
    queryKey: ['venue-activity', user?.id, limit],
    // Widening the list keeps the current rows on screen while the longer
    // one loads, rather than flashing "Loading activity…".
    placeholderData: keepPreviousData,
    queryFn: async () => {
      if (!user) throw new Error('User not authenticated');

      const [venuesRes, eventsRes] = await Promise.all([
        supabase.from('venues').select('id, name').eq('owner_id', user.id),
        supabase.from('events').select('id, title').eq('organizer_id', user.id),
      ]);
      // Every lookup here throws on failure, so the panel says "Couldn't load"
      // instead of "No activity yet" (BIZ-09).
      if (venuesRes.error) throw venuesRes.error;
      if (eventsRes.error) throw eventsRes.error;
      const venues = venuesRes.data;
      const events = eventsRes.data;

      const venueIds = (venues ?? []).map((v: any) => v.id);
      const eventIds = (events ?? []).map((e: any) => e.id);
      if (venueIds.length === 0 && eventIds.length === 0) return [];

      const venueName = new Map((venues ?? []).map((v: any) => [v.id, v.name]));
      const eventName = new Map((events ?? []).map((e: any) => [e.id, e.title]));

      const [checkIns, reviews, rsvps] = await Promise.all([
        venueIds.length
          ? supabase
              .from('venue_check_ins')
              .select('user_id, venue_id, checked_in_at')
              .in('venue_id', venueIds)
              .order('checked_in_at', { ascending: false })
              .limit(limit)
          : Promise.resolve({ data: [] as any[] }),
        venueIds.length
          ? supabase
              .from('venue_reviews')
              .select('user_id, venue_id, rating, created_at')
              .in('venue_id', venueIds)
              .order('created_at', { ascending: false })
              .limit(limit)
          : Promise.resolve({ data: [] as any[] }),
        eventIds.length
          ? supabase
              .from('event_rsvps')
              // `rsvp_at`, not `created_at` — that column does not exist on
              // this table. PostgREST rejected the whole query, `data` came
              // back null, and `?? []` turned the failure into an empty lane,
              // so RSVPs silently never appeared in the activity feed.
              .select('user_id, event_id, rsvp_at')
              .in('event_id', eventIds)
              // A withdrawn RSVP stays as status 'not_going'.
              .eq('status', 'going')
              .order('rsvp_at', { ascending: false })
              .limit(limit)
          : Promise.resolve({ data: [] as any[] }),
      ]);
      for (const res of [checkIns, reviews, rsvps] as { error?: unknown }[]) {
        if (res.error) throw res.error;
      }

      const rows = [
        ...(checkIns.data ?? []).map((r: any) => ({
          user_id: r.user_id,
          verb: 'checked in at',
          what: venueName.get(r.venue_id) ?? 'your venue',
          at: r.checked_in_at,
          color: '#22C55E',
        })),
        ...(reviews.data ?? []).map((r: any) => ({
          user_id: r.user_id,
          verb: `left a ${r.rating}★ review for`,
          what: venueName.get(r.venue_id) ?? 'your venue',
          at: r.created_at,
          color: '#EAB308',
        })),
        ...(rsvps.data ?? []).map((r: any) => ({
          user_id: r.user_id,
          verb: "RSVP'd to",
          what: eventName.get(r.event_id) ?? 'your event',
          at: r.rsvp_at,
          color: '#3B82F6',
        })),
      ]
        .filter(r => r.at)
        .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
        .slice(0, limit);

      if (rows.length === 0) return [];

      // Resolve display names in one round-trip.
      const userIds = [...new Set(rows.map(r => r.user_id).filter(Boolean))];
      const { data: profiles, error: profilesError } = await supabase
        .from('profiles')
        .select('user_id, full_name')
        .in('user_id', userIds);
      if (profilesError) throw profilesError;
      const nameMap = new Map((profiles ?? []).map((p: any) => [p.user_id, p.full_name]));

      return rows.map(r => ({ ...r, who: nameMap.get(r.user_id) || 'Someone' }));
    },
    enabled: !!user,
  });
}

/**
 * Check-ins across the owner's venues: this week, last week, and a 7-point
 * daily series.
 *
 * The Dashboard card previously read `value="612"` with a `delta="18%"` and a
 * twelve-point sparkline, none of which came from anywhere — the whole venue
 * table has five check-ins in it. A fabricated number on an owner's own
 * dashboard is worse than a zero: zero is a prompt to go and get customers,
 * 612 is a reason to believe the product is working.
 */
export function useCheckInStats() {
  const { user } = useBusinessAuth();

  return useQuery({
    queryKey: ['check-in-stats', user?.id],
    queryFn: async () => {
      if (!user) throw new Error('User not authenticated');

      const { data: venues, error: venuesError } = await supabase
        .from('venues')
        .select('id')
        .eq('owner_id', user.id);
      // A failed lookup is not "no venues": that would chart zeros (BIZ-09).
      if (venuesError) throw venuesError;

      const venueIds = (venues ?? []).map((v: { id: string }) => v.id);
      const empty = { total: 0, previous: 0, deltaPct: null as number | null, series: [] as number[] };
      if (venueIds.length === 0) return empty;

      // Midnight 13 days ago, so "this week" is the last 7 whole days and the
      // comparison week is the 7 before it — the same shape as useWeeklyViews.
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      start.setDate(start.getDate() - 13);

      const { data, error } = await supabase
        .from('venue_check_ins')
        .select('checked_in_at')
        .in('venue_id', venueIds)
        .gte('checked_in_at', start.toISOString());

      if (error) throw error;

      const buckets = Array(14).fill(0);
      for (const row of data ?? []) {
        const offset = Math.floor(
          (new Date((row as any).checked_in_at).getTime() - start.getTime()) / 86_400_000,
        );
        if (offset >= 0 && offset < 14) buckets[offset] += 1;
      }

      const previous = buckets.slice(0, 7).reduce((a, b) => a + b, 0);
      const series = buckets.slice(7);
      const total = series.reduce((a, b) => a + b, 0);

      // No delta from a zero baseline. "+100%" off one check-in last week is
      // noise dressed as a trend, and dividing by zero would render "Infinity%".
      const deltaPct = previous > 0 ? Math.round(((total - previous) / previous) * 100) : null;

      return { total, previous, deltaPct, series };
    },
    enabled: !!user,
  });
}

/**
 * Cumulative venue count over the last 7 days, from `venues.created_at`.
 * Real, unlike the [3,3,4,4,4,5,5] it replaces, and flat for most owners —
 * which is the honest shape of a venue count.
 */
export function useVenueGrowth() {
  const { user } = useBusinessAuth();

  return useQuery({
    queryKey: ['venue-growth', user?.id],
    queryFn: async () => {
      if (!user) throw new Error('User not authenticated');

      const { data, error } = await supabase
        .from('venues')
        .select('created_at')
        .eq('owner_id', user.id);
      if (error) throw error;

      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date();
        d.setHours(23, 59, 59, 999);
        d.setDate(d.getDate() - (6 - i));
        return d.getTime();
      });

      return days.map(
        cutoff => (data ?? []).filter((v: any) => new Date(v.created_at).getTime() <= cutoff).length,
      );
    },
    enabled: !!user,
  });
}
