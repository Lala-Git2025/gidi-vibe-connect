/**
 * Whether a venue's promotion is running right now (audit BIZ-06).
 *
 * The same rule as the consumer app's `isPromotionLive` (lib/trending.ts):
 * `is_promoted` alone is not enough, because the flag stays set after
 * `promoted_until` passes. A null `promoted_until` is open-ended. The portal
 * used the flag alone, so an owner whose placement had lapsed was still told
 * "1 promoted" for a venue the app no longer featured. Keep the two in step.
 */
export const isPromotionLive = (
  v: { is_promoted?: boolean | null; promoted_until?: string | null },
  now = Date.now(),
): boolean => !!v.is_promoted && (!v.promoted_until || Date.parse(v.promoted_until) > now);

/** The flag is still set but the window has passed. */
export const isPromotionLapsed = (
  v: { is_promoted?: boolean | null; promoted_until?: string | null },
  now = Date.now(),
): boolean => !!v.is_promoted && !!v.promoted_until && Date.parse(v.promoted_until) <= now;

/** "7 Nov", in Lagos time. */
export const shortLagosDate = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });
