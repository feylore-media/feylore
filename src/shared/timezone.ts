import { z } from "zod";

export const DEFAULT_TIMEZONE = "UTC";

const validTzCache = new Map<string, boolean>();
const dayFormatterCache = new Map<string, Intl.DateTimeFormat>();
const offsetFormatterCache = new Map<string, Intl.DateTimeFormat>();

export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== "string") return false;
  const trimmed = tz.trim();
  if (trimmed.length === 0) return false;
  const cached = validTzCache.get(trimmed);
  if (cached !== undefined) return cached;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    if (validTzCache.size < 512) validTzCache.set(trimmed, true);
    return true;
  } catch {
    if (validTzCache.size < 512) validTzCache.set(trimmed, false);
    return false;
  }
}

function getDayFormatter(timeZone: string): Intl.DateTimeFormat {
  const safeTz = isValidIanaTimeZone(timeZone)
    ? timeZone.trim()
    : DEFAULT_TIMEZONE;
  let fmt = dayFormatterCache.get(safeTz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    if (dayFormatterCache.size < 128) dayFormatterCache.set(safeTz, fmt);
  }
  return fmt;
}

function getOffsetFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = offsetFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    if (offsetFormatterCache.size < 128)
      offsetFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function isValidIanaTimezone(tz: string): boolean {
  return isValidIanaTimeZone(tz);
}

/**
 * Resolve a local wall-clock date (`YYYY-MM-DD`) + time (`HH:MM`) in `timeZone`
 * to a UTC `Date`. Handles DST spring-forward gaps by advancing forward and
 * fall-back ambiguities by selecting the first (daylight) occurrence.
 */
export function zonedWallTimeToUtc(
  dayIso: string,
  timeHHMM: string,
  timeZone: string = DEFAULT_TIMEZONE,
): Date {
  const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const [y, m, d] = dayIso.split("-").map((s) => Number.parseInt(s, 10));
  const [hh, mm] = timeHHMM.split(":").map((s) => Number.parseInt(s, 10));
  if (!y || !m || !d) return new Date();
  const hour = Number.isFinite(hh) ? hh : 0;
  const minute = Number.isFinite(mm) ? mm : 0;

  if (safeTz === DEFAULT_TIMEZONE || safeTz === "Etc/UTC") {
    return new Date(Date.UTC(y, m - 1, d, hour, minute, 0, 0));
  }

  let guess = Date.UTC(y, m - 1, d, hour, minute, 0, 0);
  for (let i = 0; i < 3; i++) {
    const offsetMs = getTimeZoneOffsetMs(new Date(guess), safeTz);
    guess = Date.UTC(y, m - 1, d, hour, minute, 0, 0) - offsetMs;
  }

  // Verify whether `guess` lands in a spring-forward gap where wall clock jumped ahead.
  const observed = getOffsetFormatter(safeTz).formatToParts(new Date(guess));
  const obsVal = (type: string) =>
    Number.parseInt(observed.find((p) => p.type === type)?.value ?? "0", 10);
  const obsH = obsVal("hour") === 24 ? 0 : obsVal("hour");
  const obsM = obsVal("minute");
  const targetMinutes = hour * 60 + minute;
  const observedMinutes = obsH * 60 + obsM;
  if (
    obsVal("year") === y &&
    obsVal("month") === m &&
    obsVal("day") === d &&
    observedMinutes !== targetMinutes
  ) {
    // Advance past the gap if our guess fell on the earlier side
    const deltaMs = (targetMinutes - observedMinutes) * 60_000;
    if (deltaMs > 0) {
      guess += deltaMs;
    }
  }
  return new Date(guess);
}

/**
 * Format a UTC `Date` or ISO timestamp as `HH:MM` (24h) in `timeZone`.
 */
export function localTimeKey(
  date: Date,
  timeZone: string = DEFAULT_TIMEZONE,
): string {
  const safeTz = isValidIanaTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;
  const parts = getOffsetFormatter(safeTz).formatToParts(date);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "00";
  const h = get("hour") === "24" ? "00" : get("hour");
  return `${h}:${get("minute")}`;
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
  if (timeZone === DEFAULT_TIMEZONE || timeZone === "Etc/UTC") {
    return date.toISOString().slice(0, 10);
  }
  const parts = getDayFormatter(timeZone).formatToParts(date);
  let year = "1970";
  let month = "01";
  let day = "01";
  for (const p of parts) {
    if (p.type === "year") year = p.value;
    else if (p.type === "month") month = p.value;
    else if (p.type === "day") day = p.value;
  }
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
  const dtf = getOffsetFormatter(timeZone);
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
