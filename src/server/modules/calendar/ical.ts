import type { RecurrenceRule } from "../../../shared/calendar.js";
import type { UpcomingEvent } from "../../../shared/upcoming.js";
import { toRRuleString } from "./recurrence.js";

export type ICalPrivacyMode = "full" | "titles_only" | "busy_only";

export interface ICalPersonalSeriesInput {
  id: string;
  title: string;
  description: string | null;
  allDay: boolean;
  startsAt: Date;
  endsAt: Date | null;
  allDayStart: string | null;
  allDayEnd: string | null;
  timezone: string;
  recurrenceRule: RecurrenceRule;
  updatedAt: Date;
  exceptions: Array<{
    recurrenceDate: string;
    kind: string;
    title: string | null;
    description: string | null;
    allDay: boolean | null;
    startsAt: Date | null;
    endsAt: Date | null;
    allDayStart: string | null;
    allDayEnd: string | null;
  }>;
}

export function escapeICalText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/**
 * RFC 5545 §3.1: fold lines at <= 75 UTF-8 octets using CRLF + single space,
 * never splitting multi-byte UTF-8 sequences.
 */
export function foldICalLine(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;

  const chunks: string[] = [];
  let offset = 0;
  let maxBytes = 75;

  while (offset < bytes.length) {
    let end = Math.min(offset + maxBytes, bytes.length);
    // Avoid splitting inside a multi-byte UTF-8 continuation byte (10xxxxxx)
    while (
      end > offset &&
      end < bytes.length &&
      (bytes[end]! & 0xc0) === 0x80
    ) {
      end--;
    }
    chunks.push(bytes.subarray(offset, end).toString("utf8"));
    offset = end;
    maxBytes = 74; // subsequent lines have a leading space
  }
  return chunks.join("\r\n ");
}

function formatUtcTimestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function nextIsoDay(dayIso: string): string {
  const [y, m, d] = dayIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, (d || 1) + 1));
  return dt.toISOString().slice(0, 10);
}

function formatDateValue(dayIso: string): string {
  return dayIso.replace(/-/g, "");
}

function pushProp(lines: string[], name: string, value: string): void {
  lines.push(foldICalLine(`${name}:${value}`));
}

export function serializeEventsToIcs(
  events: UpcomingEvent[],
  options: {
    calendarName?: string;
    timeZone?: string;
    privacyMode?: ICalPrivacyMode;
    appUrl?: string;
    personalSeries?: ICalPersonalSeriesInput[];
    now?: Date;
  } = {},
): string {
  const calName = options.calendarName ?? "Feylore Calendar";
  const tz = options.timeZone ?? "UTC";
  const privacy = options.privacyMode ?? "full";
  const dtstamp = formatUtcTimestamp(options.now ?? new Date());
  const seriesParentIds = new Set(
    (options.personalSeries ?? []).map((s) => s.id),
  );

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Feylore//Calendar 20.1//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];
  pushProp(lines, "X-WR-CALNAME", escapeICalText(calName));
  pushProp(lines, "X-WR-TIMEZONE", escapeICalText(tz));

  // 1. Emit master VEVENT + EXDATE + RECURRENCE-ID for recurring personal series
  for (const series of options.personalSeries ?? []) {
    const cancelledDates = series.exceptions
      .filter((ex) => ex.kind === "cancelled")
      .map((ex) => ex.recurrenceDate);
    const modified = series.exceptions.filter((ex) => ex.kind === "modified");

    lines.push("BEGIN:VEVENT");
    pushProp(lines, "UID", `personal:${series.id}@feylore`);
    pushProp(lines, "DTSTAMP", dtstamp);
    pushProp(lines, "LAST-MODIFIED", formatUtcTimestamp(series.updatedAt));

    if (series.allDay && series.allDayStart) {
      pushProp(
        lines,
        "DTSTART;VALUE=DATE",
        formatDateValue(series.allDayStart),
      );
      pushProp(
        lines,
        "DTEND;VALUE=DATE",
        formatDateValue(nextIsoDay(series.allDayEnd ?? series.allDayStart)),
      );
    } else {
      pushProp(lines, "DTSTART", formatUtcTimestamp(series.startsAt));
      if (series.endsAt) {
        pushProp(lines, "DTEND", formatUtcTimestamp(series.endsAt));
      }
    }

    pushProp(lines, "RRULE", toRRuleString(series.recurrenceRule));
    if (cancelledDates.length > 0) {
      if (series.allDay) {
        pushProp(
          lines,
          "EXDATE;VALUE=DATE",
          cancelledDates.map(formatDateValue).join(","),
        );
      } else {
        const hhmm = series.startsAt
          .toISOString()
          .slice(11, 19)
          .replace(/:/g, "");
        pushProp(
          lines,
          "EXDATE",
          cancelledDates.map((d) => `${formatDateValue(d)}T${hhmm}Z`).join(","),
        );
      }
    }

    const summary = privacy === "busy_only" ? "Busy" : series.title;
    pushProp(lines, "SUMMARY", escapeICalText(summary));
    if (privacy === "full" && series.description) {
      pushProp(lines, "DESCRIPTION", escapeICalText(series.description));
    }
    pushProp(lines, "STATUS", "CONFIRMED");
    lines.push("END:VEVENT");

    for (const ex of modified) {
      lines.push("BEGIN:VEVENT");
      pushProp(lines, "UID", `personal:${series.id}@feylore`);
      pushProp(lines, "DTSTAMP", dtstamp);
      if (series.allDay) {
        pushProp(
          lines,
          "RECURRENCE-ID;VALUE=DATE",
          formatDateValue(ex.recurrenceDate),
        );
      } else {
        const hhmm = series.startsAt
          .toISOString()
          .slice(11, 19)
          .replace(/:/g, "");
        pushProp(
          lines,
          "RECURRENCE-ID",
          `${formatDateValue(ex.recurrenceDate)}T${hhmm}Z`,
        );
      }
      const exAllDay = ex.allDay ?? series.allDay;
      if (exAllDay) {
        const sDay = ex.allDayStart ?? ex.recurrenceDate;
        pushProp(lines, "DTSTART;VALUE=DATE", formatDateValue(sDay));
        pushProp(
          lines,
          "DTEND;VALUE=DATE",
          formatDateValue(nextIsoDay(ex.allDayEnd ?? sDay)),
        );
      } else if (ex.startsAt) {
        pushProp(lines, "DTSTART", formatUtcTimestamp(ex.startsAt));
        if (ex.endsAt) pushProp(lines, "DTEND", formatUtcTimestamp(ex.endsAt));
      }
      pushProp(
        lines,
        "SUMMARY",
        escapeICalText(
          privacy === "busy_only" ? "Busy" : (ex.title ?? series.title),
        ),
      );
      if (privacy === "full" && (ex.description ?? series.description)) {
        pushProp(
          lines,
          "DESCRIPTION",
          escapeICalText((ex.description ?? series.description)!),
        );
      }
      pushProp(lines, "STATUS", "CONFIRMED");
      lines.push("END:VEVENT");
    }
  }

  // 2. Emit standalone & projected events (never fabricate days for partial dates)
  for (const ev of events) {
    if (ev.recurrenceParentId && seriesParentIds.has(ev.recurrenceParentId)) {
      continue;
    }
    if (ev.datePrecision !== "day" && ev.datePrecision !== "timestamp") {
      continue;
    }

    lines.push("BEGIN:VEVENT");
    pushProp(lines, "UID", `${ev.id}@feylore`);
    pushProp(lines, "DTSTAMP", dtstamp);
    const updatedDate = new Date(ev.updatedAt);
    if (!Number.isNaN(updatedDate.getTime())) {
      pushProp(lines, "LAST-MODIFIED", formatUtcTimestamp(updatedDate));
    }

    if (ev.datePrecision === "day" && ev.releaseDate) {
      pushProp(lines, "DTSTART;VALUE=DATE", formatDateValue(ev.releaseDate));
      pushProp(
        lines,
        "DTEND;VALUE=DATE",
        formatDateValue(nextIsoDay(ev.releaseEndDate ?? ev.releaseDate)),
      );
    } else if (ev.startsAt) {
      const startDt = new Date(ev.startsAt);
      pushProp(lines, "DTSTART", formatUtcTimestamp(startDt));
      const endDt = ev.endsAt
        ? new Date(ev.endsAt)
        : new Date(startDt.getTime() + 60 * 60_000);
      pushProp(lines, "DTEND", formatUtcTimestamp(endDt));
    } else {
      lines.pop();
      continue;
    }

    const summary = privacy === "busy_only" ? "Busy" : (ev.title ?? ev.label);
    pushProp(lines, "SUMMARY", escapeICalText(summary));

    if (privacy === "full") {
      if (ev.description) {
        pushProp(lines, "DESCRIPTION", escapeICalText(ev.description));
      }
      if (options.appUrl && ev.href) {
        const base = options.appUrl.replace(/\/$/, "");
        pushProp(lines, "URL", `${base}${ev.href}`);
      }
    }

    pushProp(
      lines,
      "STATUS",
      ev.status === "cancelled" ? "CANCELLED" : "CONFIRMED",
    );
    pushProp(lines, "CATEGORIES", ev.domain.toUpperCase());
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}
