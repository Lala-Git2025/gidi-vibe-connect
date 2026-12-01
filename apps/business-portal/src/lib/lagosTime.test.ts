import { describe, expect, it } from 'vitest';
import { isoToLagosInput, lagosInputToISO } from './lagosTime';

describe('lagosInputToISO', () => {
  it('reads the value as Lagos time, one hour ahead of UTC', () => {
    expect(lagosInputToISO('2026-12-05T21:00')).toBe('2026-12-05T20:00:00.000Z');
  });

  it('moves a just-after-midnight Lagos time to the previous UTC day', () => {
    expect(lagosInputToISO('2026-12-06T00:30')).toBe('2026-12-05T23:30:00.000Z');
  });

  it('rejects a bare date, the shape that used to become 01:00', () => {
    expect(() => lagosInputToISO('2026-12-05')).toThrow();
  });
});

describe('isoToLagosInput', () => {
  it('shows a stored UTC timestamp in Lagos', () => {
    expect(isoToLagosInput('2026-12-05T20:00:00.000Z')).toBe('2026-12-05T21:00');
  });

  it('shows the old date-only events at the 01:00 they were saved as', () => {
    expect(isoToLagosInput('2026-12-05T00:00:00+00:00')).toBe('2026-12-05T01:00');
  });

  it('round-trips with lagosInputToISO', () => {
    for (const v of ['2026-01-01T00:00', '2026-06-30T23:59', '2026-12-31T12:15']) {
      expect(isoToLagosInput(lagosInputToISO(v))).toBe(v);
    }
  });

  it('returns an empty string for missing or invalid input', () => {
    expect(isoToLagosInput(null)).toBe('');
    expect(isoToLagosInput('not a date')).toBe('');
  });
});
