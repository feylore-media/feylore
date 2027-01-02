import type { RecurrenceRule } from "../../../shared/calendar.js";

const WEEKDAY_ICS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const MAX_INSTANCES = 400;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function parseDay(dayIso: string): [number, number, number] {
  const [y, m, d] = dayIso.split("-").map(Number);
  return [y || 1970, m || 1, d || 1];
}

function formatDay(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, "0")}-${pad(m)}-${pad(d)}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addDaysIso(dayIso: string, delta: number): string {
  const [y, m, d] = parseDay(dayIso);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return formatDay(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function dayOfWeek(dayIso: string): number {
  const [y, m, d] = parseDay(dayIso);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Convert an internal `RecurrenceRule` to an RFC 5545 `RRULE` string (without
 * the `RRULE:` prefix) so internal expansion and `.ics` export always agree.
 */
export function toRRuleString(rule: RecurrenceRule): string {
  const parts = [`FREQ=${rule.freq.toUpperCase()}`];
  if (rule.interval > 1) parts.push(`INTERVAL=${rule.interval}`);
  if (rule.byWeekday && rule.byWeekday.length > 0) {
    const days = [...new Set(rule.byWeekday)]
      .sort((a, b) => a - b)
      .map((d) => WEEKDAY_ICS[d])
      .filter(Boolean);
    if (days.length > 0) parts.push(`BYDAY=${days.join(",")}`);
  }
  if (rule.byMonthDay !== undefined) {
    parts.push(`BYMONTHDAY=${rule.byMonthDay}`);
  }
  if (rule.count !== undefined && rule.count !== null) {
    parts.push(`COUNT=${rule.count}`);
  } else if (rule.until) {
    parts.push(`UNTIL=${rule.until.replace(/-/g, "")}T235959Z`);
  }
  return parts.join(";");
}

/**
 * Expand occurrence start dates (`YYYY-MM-DD`) in the event's local timezone
 * within `[fromDay, toDay]` using strict RFC 5545 semantics:
 * - Monthly `byMonthDay: 31` skips months with < 31 days (no clamping).
 * - Monthly `byMonthDay: -1` targets the last day of each month.
 * - Yearly on Feb 29 skips non-leap years.
 * - Bounded by `MAX_INSTANCES` (400) and optional `rule.count` / `rule.until`.
 */
export function expandRecurrenceDays(
  startDay: string,
  rule: RecurrenceRule,
  fromDay: string,
  toDay: string,
): string[] {
  const effectiveTo = rule.until && rule.until < toDay ? rule.until : toDay;
  if (effectiveTo < startDay || effectiveTo < fromDay) return [];

  const interval = Math.max(1, rule.interval || 1);
  const maxCount = rule.count ?? Infinity;
  const out: string[] = [];
  let producedTotal = 0;

  if (rule.freq === "daily") {
    let cur = startDay;
    // Fast-forward near fromDay when no count limit, or step cleanly when count is set
    if (maxCount === Infinity && cur < fromDay) {
      const [sy, sm, sd] = parseDay(startDay);
      const [fy, fm, fd] = parseDay(fromDay);
      const diffDays = Math.floor(
        (Date.UTC(fy, fm - 1, fd) - Date.UTC(sy, sm - 1, sd)) / 86_400_000,
      );
      if (diffDays > 0) {
        const jumps = Math.floor(diffDays / interval);
        cur = addDaysIso(startDay, jumps * interval);
      }
    }
    while (
      cur <= effectiveTo &&
      producedTotal < maxCount &&
      out.length < MAX_INSTANCES
    ) {
      producedTotal++;
      if (cur >= fromDay) out.push(cur);
      cur = addDaysIso(cur, interval);
    }
    return out;
  }

  if (rule.freq === "weekly") {
    const weekdays =
      rule.byWeekday && rule.byWeekday.length > 0
        ? [...new Set(rule.byWeekday)].sort((a, b) => a - b)
        : [dayOfWeek(startDay)];
    const startDow = dayOfWeek(startDay);
    const weekSunday = addDaysIso(startDay, -startDow);
    let weekIndex = 0;

    if (maxCount === Infinity && weekSunday < fromDay) {
      const [wy, wm, wd] = parseDay(weekSunday);
      const [fy, fm, fd] = parseDay(fromDay);
      const diffWeeks = Math.floor(
        (Date.UTC(fy, fm - 1, fd) - Date.UTC(wy, wm - 1, wd)) /
          (7 * 86_400_000),
      );
      if (diffWeeks > 0) {
        weekIndex = Math.max(0, Math.floor(diffWeeks / interval) - 1);
      }
    }

    while (out.length < MAX_INSTANCES && producedTotal < maxCount) {
      const baseSun = addDaysIso(weekSunday, weekIndex * interval * 7);
      if (baseSun > effectiveTo) break;
      for (const wd of weekdays) {
        const candidate = addDaysIso(baseSun, wd);
        if (candidate < startDay) continue;
        if (candidate > effectiveTo) return out;
        producedTotal++;
        if (producedTotal > maxCount) return out;
        if (candidate >= fromDay) out.push(candidate);
        if (out.length >= MAX_INSTANCES) return out;
      }
      weekIndex++;
    }
    return out;
  }

  if (rule.freq === "monthly") {
    const [sy, sm, sd] = parseDay(startDay);
    const targetDay = rule.byMonthDay ?? sd;
    let monthOffset = 0;
    const maxMonths = 1200;

    while (
      monthOffset < maxMonths &&
      out.length < MAX_INSTANCES &&
      producedTotal < maxCount
    ) {
      const totalMonths = sy * 12 + (sm - 1) + monthOffset * interval;
      const y = Math.floor(totalMonths / 12);
      const m = (totalMonths % 12) + 1;
      const dim = daysInMonth(y, m);
      const resolvedDay = targetDay === -1 ? dim : targetDay;
      if (resolvedDay >= 1 && resolvedDay <= dim) {
        const candidate = formatDay(y, m, resolvedDay);
        if (candidate > effectiveTo) break;
        if (candidate >= startDay) {
          producedTotal++;
          if (candidate >= fromDay) out.push(candidate);
        }
      }
      monthOffset++;
    }
    return out;
  }

  // yearly
  const [sy, sm, sd] = parseDay(startDay);
  let yearOffset = 0;
  const maxYears = 200;
  while (
    yearOffset < maxYears &&
    out.length < MAX_INSTANCES &&
    producedTotal < maxCount
  ) {
    const y = sy + yearOffset * interval;
    const dim = daysInMonth(y, sm);
    if (sd <= dim) {
      const candidate = formatDay(y, sm, sd);
      if (candidate > effectiveTo) break;
      if (candidate >= startDay) {
        producedTotal++;
        if (candidate >= fromDay) out.push(candidate);
      }
    }
    yearOffset++;
  }
  return out;
}
