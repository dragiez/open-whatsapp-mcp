/** Offset of a time zone from UTC at a given moment, in minutes. */
function offsetMinutes(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - at.getTime()) / 60000);
}

/**
 * Parse a date/time the way a person means it. "2026-12-20 09:00" is 9am in `timeZone`,
 * not in whatever zone the server happens to run in. Strings with Z or an offset are used as is.
 * Returns unix seconds, or null if it can't be read.
 */
export function parseUserTime(input: string, timeZone: string): number | null {
  const s = input.trim();
  if (/^\d{9,11}$/.test(s)) return Number(s);
  if (/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : Math.floor(t / 1000);
  }
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', se = '0'] = m;
  const wall = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
  // Two passes handle the hour around daylight-saving changes.
  let guess = wall - offsetMinutes(timeZone, new Date(wall)) * 60000;
  guess = wall - offsetMinutes(timeZone, new Date(guess)) * 60000;
  return Math.floor(guess / 1000);
}
