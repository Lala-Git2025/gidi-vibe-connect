/**
 * Lagos time, whatever the phone's clock says (audit CORE-11).
 *
 * Every time the app shows is a Lagos time: the greeting says "in Lagos",
 * events start at a Lagos hour, offers end on a Lagos day. Formatting them in
 * the device's zone showed a diaspora user, a traveller or a tester the wrong
 * daypart, the wrong day and wrong event times: a 21:00 Lagos event read
 * 3:00 PM on a phone set to New York. The business portal already buckets
 * dates in Africa/Lagos for the same reason.
 *
 * Nigeria is UTC+1 all year with no daylight saving, so the calendar parts are
 * plain arithmetic rather than Intl, which keeps them exact on any engine.
 * Formatted strings go through Intl with `timeZone`, as lib/traffic.ts does.
 */

export const LAGOS_TZ = 'Africa/Lagos';
const LAGOS_OFFSET_MS = 60 * 60 * 1000;

type When = number | string | Date;
const toMs = (t: When): number => (t instanceof Date ? t.getTime() : typeof t === 'number' ? t : Date.parse(t));

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Hour (0-23) and weekday name in Lagos at `t`. */
export const lagosClock = (t: When = Date.now()) => {
  const shifted = new Date(toMs(t) + LAGOS_OFFSET_MS);
  return { hour: shifted.getUTCHours(), weekday: WEEKDAYS[shifted.getUTCDay()] };
};

/** 'YYYY-MM-DD' of the Lagos calendar day containing `t`. */
export const lagosDateKey = (t: When = Date.now()): string =>
  new Date(toMs(t) + LAGOS_OFFSET_MS).toISOString().slice(0, 10);

/** The last millisecond of a Lagos calendar day given as 'YYYY-MM-DD'. */
export const endOfLagosDay = (dateKey: string): number => Date.parse(`${dateKey}T23:59:59.999+01:00`);

/** Intl formatting pinned to Lagos. Pass the same options you would to toLocaleString. */
export const formatLagos = (t: When, options: Intl.DateTimeFormatOptions, locale = 'en-GB'): string => {
  const ms = toMs(t);
  if (Number.isNaN(ms)) return '';
  return new Date(ms).toLocaleString(locale, { ...options, timeZone: LAGOS_TZ });
};
