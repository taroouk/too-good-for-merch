// The team works in Egypt, the server runs in UTC: every admin date is shown, filtered and grouped by the Cairo day. DB-free (unit tested).
export const ADMIN_TIME_ZONE = "Africa/Cairo";

const DAY = 24 * 60 * 60 * 1000;

const parts = new Intl.DateTimeFormat("en-CA", {
  timeZone: ADMIN_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function offsetMs(at: Date): number {
  const p = Object.fromEntries(parts.formatToParts(at).map((x) => [x.type, x.value]));
  const local = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return local - Math.floor(at.getTime() / 1000) * 1000;
}

/** The Cairo calendar day of a moment, as "YYYY-MM-DD". */
export function adminDay(at: Date): string {
  return new Date(at.getTime() + offsetMs(at)).toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" plus n calendar days. */
export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

// The first moment of a Cairo day. Summer time starts at midnight there, so 00:00 can be missing: the day then starts at 01:00 local time,
// which is the same moment as 24:00 of the day before.
export function adminDayStart(day: string): Date {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const before = utc - offsetMs(new Date(utc - DAY));
  const after = utc - offsetMs(new Date(utc + DAY));
  for (const candidate of [Math.min(before, after), Math.max(before, after)]) if (adminDay(new Date(candidate)) === day) return new Date(candidate);
  return new Date(before);
}
