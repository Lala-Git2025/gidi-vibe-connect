import { describe, it, expect } from 'vitest';
import { isPromotionLive, isPromotionLapsed, shortLagosDate } from './promotion';

const NOW = Date.parse('2026-12-13T12:00:00Z');

describe('isPromotionLive / isPromotionLapsed', () => {
  it('is live inside the window', () => {
    const v = { is_promoted: true, promoted_until: '2027-01-02T04:18:51Z' };
    expect(isPromotionLive(v, NOW)).toBe(true);
    expect(isPromotionLapsed(v, NOW)).toBe(false);
  });

  // BIZ-06: the flag stays set after the window passes.
  it('is lapsed, not live, once promoted_until has passed', () => {
    const v = { is_promoted: true, promoted_until: '2026-11-07T03:06:45Z' };
    expect(isPromotionLive(v, NOW)).toBe(false);
    expect(isPromotionLapsed(v, NOW)).toBe(true);
  });

  it('treats a null end date as open-ended, like the app', () => {
    const v = { is_promoted: true, promoted_until: null };
    expect(isPromotionLive(v, NOW)).toBe(true);
    expect(isPromotionLapsed(v, NOW)).toBe(false);
  });

  it('is neither when not promoted', () => {
    const v = { is_promoted: false, promoted_until: '2027-01-02T00:00:00Z' };
    expect(isPromotionLive(v, NOW)).toBe(false);
    expect(isPromotionLapsed(v, NOW)).toBe(false);
  });
});

describe('shortLagosDate', () => {
  // 23:30 UTC on 6 Nov is 00:30 on 7 Nov in Lagos.
  it('dates in Lagos time', () => {
    expect(shortLagosDate('2026-11-06T23:30:00Z')).toBe('7 Nov');
  });
});
