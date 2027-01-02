import type { GoalPeriod } from "./goal-registry.js";
import { isValidIanaTimeZone } from "./timezone.js";

export { isValidIanaTimeZone as isValidIanaTimezone } from "./timezone.js";
const isValidIanaTimezone = isValidIanaTimeZone;

export const GOAL_RECURRENCE_KINDS = [
  "none",
  "daily",
  "weekly",
  "monthly",
  "yearly",
  "rolling_days",
] as const;
export type GoalRecurrenceKind = (typeof GOAL_RECURRENCE_KINDS)[number];

export interface ResolvedGoalPeriod extends GoalPeriod {
  periodKey: string;
}

/** Extract YYYY-MM-DD and weekday in the given IANA timezone (DST-safe). */
export function getLocalDateParts(
  date: Date,
  timezone = "UTC",
): {
  year: number;
  month: number;
  day: number;
  weekday: number;
  dateKey: string;
} {
  const tz = isValidIanaTimeZone(timezone) ? timezone : "UTC";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const year = Number.parseInt(get("year"), 10);
  const month = Number.parseInt(get("month"), 10);
  const day = Number.parseInt(get("day"), 10);
  const wdMap: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  const weekday = wdMap[get("weekday")] ?? 1;
  const dateKey = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { year, month, day, weekday, dateKey };
}

/** Convert a local midnight (YYYY-MM-DD 00:00:00) in `timezone` to an exact UTC Date (DST-aware). */
export function zonedMidnightToUtc(
  year: number,
  month: number,
  day: number,
  timezone = "UTC",
): Date {
  const tz = isValidIanaTimezone(timezone) ? timezone : "UTC";
  const approxUtc = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date(approxUtc));

  const get = (t: string) =>
    Number.parseInt(parts.find((p) => p.type === t)?.value ?? "0", 10);
  const h = get("hour") === 24 ? 0 : get("hour");
  const localAsUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    h,
    get("minute"),
    get("second"),
  );
  const offsetMs = localAsUtc - approxUtc;
  const exact = new Date(approxUtc - offsetMs);
  // Second pass handles exact DST transition boundaries cleanly.
  const checkParts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(exact);
  const ch = Number.parseInt(
    checkParts.find((p) => p.type === "hour")?.value ?? "0",
    10,
  );
  const cHour = ch === 24 ? 0 : ch;
  const cLocal = Date.UTC(
    Number.parseInt(
      checkParts.find((p) => p.type === "year")?.value ?? "0",
      10,
    ),
    Number.parseInt(
      checkParts.find((p) => p.type === "month")?.value ?? "0",
      10,
    ) - 1,
    Number.parseInt(checkParts.find((p) => p.type === "day")?.value ?? "0", 10),
    cHour,
    Number.parseInt(
      checkParts.find((p) => p.type === "minute")?.value ?? "0",
      10,
    ),
    Number.parseInt(
      checkParts.find((p) => p.type === "second")?.value ?? "0",
      10,
    ),
  );
  const diff = cLocal - approxUtc;
  return diff === 0 ? exact : new Date(exact.getTime() - diff);
}

/**
 * Resolve the active evaluation window `[startsAt, endsAt)` and stable `periodKey`
 * for a goal in its configured IANA timezone.
 */
export function resolveGoalPeriodWindow(
  input: {
    recurrenceKind?: GoalRecurrenceKind | null;
    recurrenceInterval?: number | null;
    timezone?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
  },
  referenceDate: Date = new Date(),
): ResolvedGoalPeriod {
  const kind = input.recurrenceKind ?? "none";
  const tz =
    input.timezone && isValidIanaTimezone(input.timezone)
      ? input.timezone
      : "UTC";

  if (kind === "none") {
    const startKey = input.startsAt ? input.startsAt.slice(0, 10) : "open";
    const endKey = input.endsAt ? input.endsAt.slice(0, 10) : "open";
    return {
      startsAt: input.startsAt ?? null,
      endsAt: input.endsAt ?? null,
      periodKey: `fixed:${startKey}:${endKey}`,
    };
  }

  if (kind === "rolling_days") {
    const days = Math.max(1, Math.min(input.recurrenceInterval ?? 30, 3650));
    const end = new Date(referenceDate);
    const start = new Date(referenceDate.getTime() - days * 86_400_000);
    const local = getLocalDateParts(referenceDate, tz);
    return {
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      periodKey: `rolling:${days}d:${local.dateKey}`,
    };
  }

  const local = getLocalDateParts(referenceDate, tz);

  if (kind === "daily") {
    const start = zonedMidnightToUtc(local.year, local.month, local.day, tz);
    const nextDay = new Date(
      Date.UTC(local.year, local.month - 1, local.day + 1),
    );
    const end = zonedMidnightToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      tz,
    );
    return {
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      periodKey: `daily:${local.dateKey}`,
    };
  }

  if (kind === "weekly") {
    // ISO week: Monday (1) to next Monday (1)
    const mondayUtc = new Date(
      Date.UTC(local.year, local.month - 1, local.day - (local.weekday - 1)),
    );
    const nextMondayUtc = new Date(mondayUtc.getTime() + 7 * 86_400_000);
    const start = zonedMidnightToUtc(
      mondayUtc.getUTCFullYear(),
      mondayUtc.getUTCMonth() + 1,
      mondayUtc.getUTCDate(),
      tz,
    );
    const end = zonedMidnightToUtc(
      nextMondayUtc.getUTCFullYear(),
      nextMondayUtc.getUTCMonth() + 1,
      nextMondayUtc.getUTCDate(),
      tz,
    );
    const mondayKey = `${mondayUtc.getUTCFullYear()}-${String(mondayUtc.getUTCMonth() + 1).padStart(2, "0")}-${String(mondayUtc.getUTCDate()).padStart(2, "0")}`;
    return {
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      periodKey: `weekly:${mondayKey}`,
    };
  }

  if (kind === "monthly") {
    const start = zonedMidnightToUtc(local.year, local.month, 1, tz);
    const nextMonth = new Date(Date.UTC(local.year, local.month, 1));
    const end = zonedMidnightToUtc(
      nextMonth.getUTCFullYear(),
      nextMonth.getUTCMonth() + 1,
      1,
      tz,
    );
    return {
      startsAt: start.toISOString(),
      endsAt: end.toISOString(),
      periodKey: `monthly:${String(local.year).padStart(4, "0")}-${String(local.month).padStart(2, "0")}`,
    };
  }

  // yearly
  const start = zonedMidnightToUtc(local.year, 1, 1, tz);
  const end = zonedMidnightToUtc(local.year + 1, 1, 1, tz);
  return {
    startsAt: start.toISOString(),
    endsAt: end.toISOString(),
    periodKey: `yearly:${local.year}`,
  };
}

/**
 * Generate the last `count` historical period windows (including current)
 * for recurring goals, ordered newest-first.
 */
export function listHistoricalGoalPeriods(
  input: {
    recurrenceKind: GoalRecurrenceKind;
    recurrenceInterval?: number | null;
    timezone?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
  },
  count = 6,
  referenceDate: Date = new Date(),
): ResolvedGoalPeriod[] {
  if (
    input.recurrenceKind === "none" ||
    input.recurrenceKind === "rolling_days"
  ) {
    return [resolveGoalPeriodWindow(input, referenceDate)];
  }
  const tz =
    input.timezone && isValidIanaTimezone(input.timezone)
      ? input.timezone
      : "UTC";
  const local = getLocalDateParts(referenceDate, tz);
  const periods: ResolvedGoalPeriod[] = [];
  const bounded = Math.min(Math.max(count, 1), 24);

  for (let i = 0; i < bounded; i++) {
    let ref: Date;
    if (input.recurrenceKind === "daily") {
      ref = new Date(Date.UTC(local.year, local.month - 1, local.day - i, 12));
    } else if (input.recurrenceKind === "weekly") {
      ref = new Date(
        Date.UTC(local.year, local.month - 1, local.day - i * 7, 12),
      );
    } else if (input.recurrenceKind === "monthly") {
      ref = new Date(Date.UTC(local.year, local.month - 1 - i, 15, 12));
    } else {
      ref = new Date(Date.UTC(local.year - i, 6, 1, 12));
    }
    const win = resolveGoalPeriodWindow(input, ref);
    if (
      input.startsAt &&
      win.endsAt &&
      new Date(win.endsAt) <= new Date(input.startsAt)
    ) {
      break;
    }
    periods.push(win);
  }
  return periods;
}

/**
 * Compute consecutive active-day streak (ending today or yesterday in `timezone`)
 * and longest streak over a set of activity timestamps.
 */
export function computeActiveDayStreaks(
  timestamps: ReadonlyArray<Date | string>,
  timezone = "UTC",
  referenceDate: Date = new Date(),
): { currentStreak: number; longestStreak: number; activeDays: number } {
  if (timestamps.length === 0) {
    return { currentStreak: 0, longestStreak: 0, activeDays: 0 };
  }
  const dayNumbers = new Set<number>();
  for (const ts of timestamps) {
    const d = ts instanceof Date ? ts : new Date(ts);
    if (Number.isNaN(d.getTime())) continue;
    const parts = getLocalDateParts(d, timezone);
    const dayNum = Math.floor(
      Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000,
    );
    dayNumbers.add(dayNum);
  }
  if (dayNumbers.size === 0) {
    return { currentStreak: 0, longestStreak: 0, activeDays: 0 };
  }
  const sorted = [...dayNumbers].sort((a, b) => a - b);
  let longest = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1]! + 1) {
      run += 1;
      if (run > longest) longest = run;
    } else {
      run = 1;
    }
  }

  const refParts = getLocalDateParts(referenceDate, timezone);
  const todayNum = Math.floor(
    Date.UTC(refParts.year, refParts.month - 1, refParts.day) / 86_400_000,
  );
  let cursor = dayNumbers.has(todayNum)
    ? todayNum
    : dayNumbers.has(todayNum - 1)
      ? todayNum - 1
      : null;
  let current = 0;
  while (cursor !== null && dayNumbers.has(cursor)) {
    current += 1;
    cursor -= 1;
  }

  return {
    currentStreak: current,
    longestStreak: longest,
    activeDays: dayNumbers.size,
  };
}
