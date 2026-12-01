/**
 * Event times are Lagos wall-clock times, whatever timezone the owner's
 * browser is in. A `datetime-local` value ("2026-12-05T21:00") carries no
 * zone, and `new Date(value)` would read it in the browser's zone — and a
 * bare date ("2026-12-05") as midnight UTC, which is 01:00 in Lagos and drops
 * the event out of the app at 07:00 that day. Africa/Lagos is UTC+1 with no
 * daylight saving, so the offset is fixed.
 */

const LOCAL_VALUE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** "2026-12-05T21:00" (Lagos) → "2026-12-05T20:00:00.000Z". Throws on a malformed value. */
export function lagosInputToISO(value: string): string {
  if (!LOCAL_VALUE.test(value)) throw new Error(`Not a date and time: "${value}"`);
  return new Date(`${value}:00+01:00`).toISOString();
}

/** Any ISO timestamp → the "YYYY-MM-DDTHH:mm" a datetime-local input shows, in Lagos. */
export function isoToLagosInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Lagos',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
