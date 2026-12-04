// Business-timezone calendar helpers (CLAUDE.md section 11, decision 6).
//
// Every "which day is it" question - date-range filters, chart buckets,
// expiry countdowns, receivable age - is answered in the BUSINESS's
// timezone, not the server's (UTC on Vercel) or the browser's. Dates are
// passed around as "YYYY-MM-DD" calendar strings; only the edges convert to
// instants. Pure Intl - no library - and safe to import on server and client.

export const DEFAULT_TIMEZONE = "Asia/Manila";

const DAY_MS = 24 * 60 * 60 * 1000;

export function isValidTimeZone(tz: string): boolean {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** All IANA zone names the runtime knows, for a picker. */
export function supportedTimeZones(): string[] {
  return Intl.supportedValuesOf("timeZone");
}

const partsFormatterCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(tz: string) {
  let f = partsFormatterCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsFormatterCache.set(tz, f);
  }
  return f;
}

function zonedParts(instant: Date, tz: string) {
  const out: Record<string, number> = {};
  for (const p of partsFormatter(tz).formatToParts(instant)) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return out as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** The calendar date ("YYYY-MM-DD") of an instant, as seen in `tz`. */
export function calendarDateInZone(instant: Date, tz: string): string {
  const p = zonedParts(instant, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/** Today's calendar date in `tz`. */
export function todayInZone(tz: string, now: Date = new Date()): string {
  return calendarDateInZone(now, tz);
}

function parseYmd(ymd: string): [number, number, number] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) throw new Error(`Invalid calendar date "${ymd}" (expected YYYY-MM-DD).`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** True for a real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isValidYmd(ymd: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

function ymdFromUtcMs(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function utcMsFromYmd(ymd: string): number {
  const [y, m, d] = parseYmd(ymd);
  return Date.UTC(y, m - 1, d);
}

/** The calendar date of a date-only value stored at UTC midnight (e.g.
 * Variant.expiresAt) - read in UTC, never shifted by any timezone. */
export function storedCalendarDate(d: Date): string {
  return ymdFromUtcMs(d.getTime());
}

/** Calendar arithmetic: ymd plus n days (n may be negative). */
export function addDays(ymd: string, n: number): string {
  return ymdFromUtcMs(utcMsFromYmd(ymd) + n * DAY_MS);
}

/** Whole calendar days from `a` to `b` (b - a); negative if b is earlier. */
export function daysBetween(a: string, b: string): number {
  return Math.round((utcMsFromYmd(b) - utcMsFromYmd(a)) / DAY_MS);
}

/** The Sunday on or before ymd (weeks start Sunday, as before). */
export function startOfWeek(ymd: string): string {
  const dow = new Date(utcMsFromYmd(ymd)).getUTCDay(); // 0 = Sunday
  return addDays(ymd, -dow);
}

export function startOfMonth(ymd: string): string {
  return `${ymd.slice(0, 8)}01`;
}

// Offset of `tz` from UTC at `instant`, in ms (Manila = +8h).
function zoneOffsetMs(instant: number, tz: string): number {
  const p = zonedParts(new Date(instant), tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant a calendar day begins in `tz` (its local midnight). Handles
 * DST: the offset is re-evaluated at the candidate instant, and on a day
 * where midnight doesn't exist the result is the first instant that does.
 */
export function startOfDayInZone(ymd: string, tz: string): Date {
  const guess = utcMsFromYmd(ymd);
  let result = guess - zoneOffsetMs(guess, tz);
  const corrected = guess - zoneOffsetMs(result, tz);
  if (corrected !== result) result = corrected;
  return new Date(result);
}

/**
 * Prisma `where` bounds for an inclusive calendar-date range in `tz`:
 * gte = start of `from`, lt = start of the day after `to`. Invalid or
 * missing dates are ignored (that side stays open).
 */
export function dayRangeFilter(
  from: string | undefined | null,
  to: string | undefined | null,
  tz: string,
): { gte?: Date; lt?: Date } {
  const range: { gte?: Date; lt?: Date } = {};
  if (from && isValidYmd(from)) range.gte = startOfDayInZone(from, tz);
  if (to && isValidYmd(to)) range.lt = startOfDayInZone(addDays(to, 1), tz);
  return range;
}

/** Short day label ("Dec 3") for a calendar date - formatted as a pure
 * date, so the viewer's own timezone can't shift it. */
export function formatYmdShort(ymd: string): string {
  return new Date(utcMsFromYmd(ymd)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** "Nov 27, 2026" in the business timezone. */
export function formatDateInZone(instant: Date, tz: string): string {
  return instant.toLocaleDateString("en-US", { timeZone: tz, year: "numeric", month: "short", day: "numeric" });
}

/** "7:40 PM" in the business timezone. */
export function formatTimeInZone(instant: Date, tz: string): string {
  return instant.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" });
}

/** "YYYY-MM-DD HH:MM" in the business timezone - sortable, for CSV. */
export function formatDateTimeForCsv(instant: Date, tz: string): string {
  const p = zonedParts(instant, tz);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
}
