import { describe, it, expect } from 'vitest';
import { lagosClock, lagosDateKey, endOfLagosDay, formatLagos } from './lagosTime';

// The audit's own observations. 16:15 on a Sunday in New York is 22:15 in
// Lagos: night, not afternoon.
const SUN_2215_LAGOS = Date.parse('2026-12-13T21:15:00Z');
// 03:10 Monday in Lagos is 21:10 Sunday in New York.
const MON_0310_LAGOS = Date.parse('2026-12-14T02:10:00Z');

describe('lagosClock', () => {
  it('reads the Lagos hour and day, not the device ones', () => {
    expect(lagosClock(SUN_2215_LAGOS)).toEqual({ hour: 22, weekday: 'Sunday' });
    // A New York phone here would say Sunday night: wrong day.
    expect(lagosClock(MON_0310_LAGOS)).toEqual({ hour: 3, weekday: 'Monday' });
  });

  it('accepts ISO strings and Dates', () => {
    expect(lagosClock('2026-12-14T02:10:00Z').weekday).toBe('Monday');
    expect(lagosClock(new Date(MON_0310_LAGOS)).hour).toBe(3);
  });
});

describe('lagosDateKey', () => {
  it('rolls over at Lagos midnight, an hour before UTC', () => {
    expect(lagosDateKey('2026-12-13T22:59:59Z')).toBe('2026-12-13');
    expect(lagosDateKey('2026-12-13T23:00:00Z')).toBe('2026-12-14');
  });
});

describe('endOfLagosDay', () => {
  it('is 22:59:59.999 UTC', () => {
    expect(new Date(endOfLagosDay('2026-12-31')).toISOString()).toBe('2026-12-31T22:59:59.999Z');
  });
});

describe('formatLagos', () => {
  // The CORE-11 case: a 21:00 Lagos event must not read 3:00 PM.
  it('formats an event time in Lagos', () => {
    expect(formatLagos('2026-12-19T20:00:00Z', { hour: 'numeric', minute: '2-digit', hour12: true }, 'en-US'))
      .toBe('9:00 PM');
  });

  it('formats the Lagos calendar date', () => {
    expect(formatLagos('2026-12-19T23:30:00Z', { weekday: 'short', month: 'short', day: 'numeric' }, 'en-US'))
      .toBe('Sun, Dec 20');
  });

  it('returns an empty string for a bad date', () => {
    expect(formatLagos('not a date', { day: 'numeric' })).toBe('');
  });
});
