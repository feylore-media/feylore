import { z } from "zod";

export const DEFAULT_TIMEZONE = "UTC";

export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== "string" || tz.trim().length === 0) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

export const ianaTimezoneSchema = z
  .string()
  .min(1)
  .max(100)
  .refine(isValidIanaTimeZone, { message: "Invalid IANA timezone identifier" });

/**
 * Format a UTC `Date` as a DST-safe local calendar date key `YYYY-MM-DD`
 * in the user's configured IANA timezone.
 */
export function localDayKey(
  date: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: safeTz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function localMonthKey(
  date: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  return localDayKey(date, timeZone).slice(0, 7);
}

/**
 * Resolve the UTC start (`inclusive`) and end (`inclusive` ms) instants for a
 * local calendar date `YYYY-MM-DD` in `timeZone`, handling DST spring-forward
 * and fall-back transitions accurately.
 */
export function localDayBoundsUtc(
  dayIso: string,
  timeZone: string = DEFAULT_TIMEZONE,
): { start: Date; end: Date } {
  const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const [y, m, d] = dayIso.split("-").map((s) => Number.parseInt(s, 10));
  if (!y || !m || !d) {
    const now = new Date();
    return { start: now, end: now };
  }

  const start = zonedLocalMidnightUtc(y, m, d, safeTz);
  const nextLocal = new Date(Date.UTC(y, m - 1, d + 1));
  const nextStart = zonedLocalMidnightUtc(
    nextLocal.getUTCFullYear(),
    nextLocal.getUTCMonth() + 1,
    nextLocal.getUTCDate(),
    safeTz,
  );
  return {
    start,
    end: new Date(nextStart.getTime() - 1),
  };
}

function zonedLocalMidnightUtc(
  year: number,
  month: number,
  day: number,
  timeZone: string,
): Date {
  // Start with UTC midnight guess and refine by observed offset (2 passes handles DST transitions)
  let guess = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  for (let i = 0; i < 2; i++) {
    const offsetMs = getTimeZoneOffsetMs(new Date(guess), timeZone);
    guess = Date.UTC(year, month - 1, day, 0, 0, 0, 0) - offsetMs;
  }
  return new Date(guess);
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(date);
  const val = (type: string) =>
    Number.parseInt(parts.find((p) => p.type === type)?.value ?? "0", 10);
  const hour = val("hour") === 24 ? 0 : val("hour");
  const asUtc = Date.UTC(
    val("year"),
    val("month") - 1,
    val("day"),
    hour,
    val("minute"),
    val("second"),
  );
  return asUtc - date.getTime();
}
