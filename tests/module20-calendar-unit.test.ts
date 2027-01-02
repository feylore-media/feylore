import { describe, it, expect } from "vitest";
import { parseReleaseDate } from "../src/shared/calendar.js";
import { eventDay, type UpcomingEvent } from "../src/shared/upcoming.js";
import { localDayKey, zonedWallTimeToUtc } from "../src/shared/timezone.js";
import {
  expandRecurrenceDays,
  toRRuleString,
} from "../src/server/modules/calendar/recurrence.js";
import {
  escapeICalText,
  foldICalLine,
  serializeEventsToIcs,
} from "../src/server/modules/calendar/ical.js";
import { isInsideQuietHours } from "../src/server/modules/calendar/reminders.js";

describe("Module 20 — Timezone, Date Precision, Recurrence & iCal", () => {
  it("parses partial release dates and quarters without fabricating days", () => {
    expect(parseReleaseDate("2027-06-15")).toEqual({
      precision: "day",
      day: "2027-06-15",
      bucket: "2027-06-15",
      label: null,
    });
    expect(parseReleaseDate("2027-09")).toEqual({
      precision: "month",
      day: null,
      bucket: "2027-09",
      label: null,
    });
    expect(parseReleaseDate("Fall 2027")).toEqual({
      precision: "season",
      day: null,
      bucket: "2027-10",
      label: "Fall 2027",
    });
    expect(parseReleaseDate("Q2 2027")).toEqual({
      precision: "season",
      day: null,
      bucket: "2027-04",
      label: "Q2 2027",
    });
    expect(parseReleaseDate("TBA").precision).toBe("unknown");
  });

  it("projects timestamp events into viewer timezone while keeping floating days fixed", () => {
    const timedEvent = {
      id: "ev-1",
      datePrecision: "timestamp",
      releaseDate: null,
      startsAt: "2027-03-15T02:30:00.000Z", // 2027-03-14 19:30 PDT / 2027-03-15 11:30 JST
    } as UpcomingEvent;

    expect(eventDay(timedEvent, "UTC")).toBe("2027-03-15");
    expect(eventDay(timedEvent, "America/Los_Angeles")).toBe("2027-03-14");
    expect(eventDay(timedEvent, "Asia/Tokyo")).toBe("2027-03-15");

    const dayEvent = {
      id: "ev-2",
      datePrecision: "day",
      releaseDate: "2027-03-15",
      startsAt: null,
    } as UpcomingEvent;

    expect(eventDay(dayEvent, "America/Los_Angeles")).toBe("2027-03-15");
    expect(eventDay(dayEvent, "Asia/Tokyo")).toBe("2027-03-15");
  });

  it("handles DST spring-forward and fall-back transitions deterministically", () => {
    // 2027-03-14 is US DST spring-forward (2:00 AM -> 3:00 AM)
    const spring = zonedWallTimeToUtc(
      "2027-03-14",
      "02:30",
      "America/Los_Angeles",
    );
    expect(localDayKey(spring, "America/Los_Angeles")).toBe("2027-03-14");

    // 2027-11-07 is US DST fall-back
    const fall = zonedWallTimeToUtc(
      "2027-11-07",
      "01:30",
      "America/Los_Angeles",
    );
    expect(localDayKey(fall, "America/Los_Angeles")).toBe("2027-11-07");
  });

  it("agrees with RFC 5545 monthly and leap-year recurrence semantics", () => {
    // BYMONTHDAY=31 skips Feb, Apr, Jun
    const days31 = expandRecurrenceDays(
      "2027-01-31",
      { freq: "monthly", interval: 1, byMonthDay: 31 },
      "2027-01-01",
      "2027-06-30",
    );
    expect(days31).toEqual(["2027-01-31", "2027-03-31", "2027-05-31"]);
    expect(
      toRRuleString({ freq: "monthly", interval: 1, byMonthDay: 31 }),
    ).toBe("FREQ=MONTHLY;BYMONTHDAY=31");

    // BYMONTHDAY=-1 hits last day of every month
    const lastDays = expandRecurrenceDays(
      "2027-01-31",
      { freq: "monthly", interval: 1, byMonthDay: -1 },
      "2027-01-01",
      "2027-04-30",
    );
    expect(lastDays).toEqual([
      "2027-01-31",
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);

    // Yearly on Feb 29 skips non-leap years
    const leap = expandRecurrenceDays(
      "2024-02-29",
      { freq: "yearly", interval: 1 },
      "2024-01-01",
      "2028-12-31",
    );
    expect(leap).toEqual(["2024-02-29", "2028-02-29"]);
  });

  it("serializes RFC 5545 iCalendar with CRLF, UTF-8 folding, escaping, privacy modes & partial exclusion", () => {
    expect(escapeICalText("A, B; C\\D\nE")).toBe("A\\, B\\; C\\\\D\\nE");

    const longUtf8 = "SUMMARY:" + "日本語テスト".repeat(15);
    const folded = foldICalLine(longUtf8);
    const physicalLines = folded.split("\r\n");
    for (const line of physicalLines) {
      expect(Buffer.byteLength(line, "utf8")).toBeLessThanOrEqual(75);
    }
    expect(folded.replace(/\r\n /g, "")).toBe(longUtf8);

    const events: UpcomingEvent[] = [
      {
        id: "book:release:1",
        domain: "book",
        kind: "release",
        startsAt: null,
        endsAt: null,
        datePrecision: "day",
        releaseDate: "2027-06-15",
        releaseEndDate: null,
        releaseBucket: "2027-06-15",
        releaseWindowLabel: null,
        timezone: null,
        label: "Secret Book Title",
        title: "Secret Book Title",
        href: "/books/secret",
        description: "Private notes",
        artworkFileId: null,
        workId: "1",
        expressionId: null,
        manifestationId: null,
        people: [],
        series: [],
        reasons: ["library"],
        userIntent: null,
        status: "confirmed",
        source: "library.book",
        discoveredAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
      },
      {
        id: "book:partial:2",
        domain: "book",
        kind: "release",
        startsAt: null,
        endsAt: null,
        datePrecision: "month",
        releaseDate: null,
        releaseEndDate: null,
        releaseBucket: "2027-09",
        releaseWindowLabel: null,
        timezone: null,
        label: "Partial Month Book",
        title: "Partial Month Book",
        href: "/books/partial",
        description: null,
        artworkFileId: null,
        workId: "2",
        expressionId: null,
        manifestationId: null,
        people: [],
        series: [],
        reasons: ["library"],
        userIntent: null,
        status: "tentative",
        source: "library.book",
        discoveredAt: "2027-01-01T00:00:00.000Z",
        updatedAt: "2027-01-01T00:00:00.000Z",
      },
    ];

    const fullIcs = serializeEventsToIcs(events, { privacyMode: "full" });
    expect(fullIcs).toContain("UID:book:release:1@feylore");
    expect(fullIcs).toContain("DTSTART;VALUE=DATE:20270615");
    expect(fullIcs).toContain("DTEND;VALUE=DATE:20270616");
    expect(fullIcs).not.toContain("Partial Month Book");

    const busyIcs = serializeEventsToIcs(events, { privacyMode: "busy_only" });
    expect(busyIcs).toContain("SUMMARY:Busy");
    expect(busyIcs).not.toContain("Secret Book Title");
    expect(busyIcs).not.toContain("Private notes");
  });

  it("evaluates overnight quiet hours accurately in user timezone", () => {
    const qh = { enabled: true, startLocal: "22:00", endLocal: "08:00" };
    // 2027-06-15T06:30:00Z = 2027-06-14 23:30 PDT (inside 22:00-08:00)
    const inside = isInsideQuietHours(
      new Date("2027-06-15T06:30:00.000Z"),
      "America/Los_Angeles",
      qh,
    );
    expect(inside.inQuiet).toBe(true);
    expect(inside.nextEndUtc.toISOString()).toBe("2027-06-15T15:00:00.000Z");

    // 2027-06-15T20:00:00Z = 2027-06-15 13:00 PDT (outside)
    const outside = isInsideQuietHours(
      new Date("2027-06-15T20:00:00.000Z"),
      "America/Los_Angeles",
      qh,
    );
    expect(outside.inQuiet).toBe(false);
  });
});
