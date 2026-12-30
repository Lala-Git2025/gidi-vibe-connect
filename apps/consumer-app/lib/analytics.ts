import { supabase } from '../config/supabase';

export type VenueEventType =
  | 'profile_views'
  | 'phone_clicks'
  | 'website_clicks'
  | 'direction_clicks'
  | 'offer_views'
  | 'offer_clicks'
  | 'event_views';

// Fire-and-forget. We never await this from the UI — analytics failures
// must not block a user opening a venue or tapping a phone number.
//
// Signed-in users only. The RPC refuses anon on purpose (migration
// 20260915132655): open to the publishable key, anyone could inflate a venue's
// numbers with curl. So a guest's call is skipped instead of sent to fail.
export function trackVenueEvent(venueId: string, eventType: VenueEventType): void {
  if (!venueId) return;
  supabase.auth.getSession().then(({ data: { session } }) => {
    if (!session) return;
    supabase
      .rpc('track_venue_event', { p_venue_id: venueId, p_event_type: eventType })
      .then(({ error }) => {
        if (error) console.log('[analytics] track failed:', eventType, error.message);
      });
  });
}
