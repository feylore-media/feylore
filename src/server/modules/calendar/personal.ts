import { and, asc, eq, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import {
  isValidIanaTimeZone,
  localDayKey,
  localTimeKey,
  zonedWallTimeToUtc,
} from "../../../shared/timezone.js";
import type {
  CalendarColorToken,
  PersonalEventPublic,
  RecurrenceRule,
} from "../../../shared/calendar.js";
import {
  personalEventCreateSchema,
  personalEventExceptionSchema,
  personalEventUpdateSchema,
  eventOverrideSchema,
} from "../../../shared/calendar.js";
import type { UpcomingEvent } from "../../../shared/upcoming.js";
import { expandRecurrenceDays } from "./recurrence.js";
import type { z } from "zod";

export class PersonalCalendarService {
  constructor(private readonly db: Database) {}

  private toPublic(
    row: typeof schema.calendarPersonalEvents.$inferSelect,
  ): PersonalEventPublic {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      allDay: row.allDay,
      startsAt: row.startsAt.toISOString(),
      endsAt: row.endsAt ? row.endsAt.toISOString() : null,
      allDayStart: row.allDayStart,
      allDayEnd: row.allDayEnd,
      timezone: row.timezone,
      recurrenceRule: (row.recurrenceRule as RecurrenceRule | null) ?? null,
      linkedSubjectType: row.linkedSubjectType,
      linkedSubjectId: row.linkedSubjectId,
      colorToken: (row.colorToken as CalendarColorToken | null) ?? null,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async list(userId: string): Promise<PersonalEventPublic[]> {
    const rows = await this.db
      .select()
      .from(schema.calendarPersonalEvents)
      .where(eq(schema.calendarPersonalEvents.userId, userId))
      .orderBy(asc(schema.calendarPersonalEvents.startsAt));
    return rows.map((r) => this.toPublic(r));
  }

  async create(
    userId: string,
    raw: z.infer<typeof personalEventCreateSchema>,
  ): Promise<PersonalEventPublic> {
    const input = personalEventCreateSchema.parse(raw);
    const tz = isValidIanaTimeZone(input.timezone) ? input.timezone : "UTC";

    let startsAt: Date;
    let endsAt: Date | null = null;
    let allDayStart: string | null = null;
    let allDayEnd: string | null = null;

    if (input.allDay) {
      allDayStart =
        input.allDayStart ??
        (input.startsAt ? input.startsAt.slice(0, 10) : null);
      if (!allDayStart) {
        throw new ValidationError("allDayStart is required for all-day events");
      }
      allDayEnd = input.allDayEnd ?? allDayStart;
      if (allDayEnd < allDayStart) {
        throw new ValidationError("allDayEnd must be on or after allDayStart");
      }
      startsAt = zonedWallTimeToUtc(allDayStart, "00:00", tz);
      endsAt = zonedWallTimeToUtc(allDayEnd, "23:59", tz);
    } else {
      if (!input.startsAt) {
        throw new ValidationError("startsAt is required for timed events");
      }
      startsAt = new Date(input.startsAt);
      endsAt = input.endsAt ? new Date(input.endsAt) : null;
      if (endsAt && endsAt < startsAt) {
        throw new ValidationError("endsAt must be on or after startsAt");
      }
    }

    const id = generateId();
    const now = new Date();
    const [inserted] = await this.db
      .insert(schema.calendarPersonalEvents)
      .values({
        id,
        userId,
        title: input.title,
        description: input.description ?? null,
        allDay: input.allDay,
        startsAt,
        endsAt,
        allDayStart,
        allDayEnd,
        timezone: tz,
        recurrenceRule: input.recurrenceRule ?? null,
        linkedSubjectType: input.linkedSubjectType ?? null,
        linkedSubjectId: input.linkedSubjectId ?? null,
        colorToken: input.colorToken ?? "personal",
        status: "confirmed",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return this.toPublic(inserted!);
  }

  async update(
    userId: string,
    eventId: string,
    raw: z.infer<typeof personalEventUpdateSchema>,
  ): Promise<PersonalEventPublic> {
    const existing = await this.db.query.calendarPersonalEvents.findFirst({
      where: and(
        eq(schema.calendarPersonalEvents.id, eventId),
        eq(schema.calendarPersonalEvents.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Personal event not found");

    const input = personalEventUpdateSchema.parse(raw);
    const tz =
      input.timezone !== undefined
        ? isValidIanaTimeZone(input.timezone)
          ? input.timezone
          : "UTC"
        : existing.timezone;
    const allDay = input.allDay ?? existing.allDay;

    let startsAt = existing.startsAt;
    let endsAt = existing.endsAt;
    let allDayStart = existing.allDayStart;
    let allDayEnd = existing.allDayEnd;

    if (allDay) {
      allDayStart =
        input.allDayStart ?? existing.allDayStart ?? localDayKey(startsAt, tz);
      allDayEnd =
        input.allDayEnd !== undefined
          ? input.allDayEnd
          : (existing.allDayEnd ?? allDayStart);
      if (allDayEnd && allDayEnd < allDayStart) {
        throw new ValidationError("allDayEnd must be on or after allDayStart");
      }
      startsAt = zonedWallTimeToUtc(allDayStart, "00:00", tz);
      endsAt = zonedWallTimeToUtc(allDayEnd ?? allDayStart, "23:59", tz);
    } else {
      allDayStart = null;
      allDayEnd = null;
      if (input.startsAt !== undefined) startsAt = new Date(input.startsAt);
      if (input.endsAt !== undefined) {
        endsAt = input.endsAt ? new Date(input.endsAt) : null;
      }
      if (endsAt && endsAt < startsAt) {
        throw new ValidationError("endsAt must be on or after startsAt");
      }
    }

    const [updated] = await this.db
      .update(schema.calendarPersonalEvents)
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        allDay,
        startsAt,
        endsAt,
        allDayStart,
        allDayEnd,
        timezone: tz,
        ...(input.recurrenceRule !== undefined
          ? { recurrenceRule: input.recurrenceRule }
          : {}),
        ...(input.linkedSubjectType !== undefined
          ? { linkedSubjectType: input.linkedSubjectType }
          : {}),
        ...(input.linkedSubjectId !== undefined
          ? { linkedSubjectId: input.linkedSubjectId }
          : {}),
        ...(input.colorToken !== undefined
          ? { colorToken: input.colorToken }
          : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.calendarPersonalEvents.id, eventId))
      .returning();

    return this.toPublic(updated!);
  }

  async delete(userId: string, eventId: string): Promise<void> {
    const deleted = await this.db
      .delete(schema.calendarPersonalEvents)
      .where(
        and(
          eq(schema.calendarPersonalEvents.id, eventId),
          eq(schema.calendarPersonalEvents.userId, userId),
        ),
      )
      .returning({ id: schema.calendarPersonalEvents.id });
    if (deleted.length === 0)
      throw new NotFoundError("Personal event not found");
  }

  async upsertException(
    userId: string,
    eventId: string,
    recurrenceDate: string,
    raw: z.infer<typeof personalEventExceptionSchema>,
  ) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(recurrenceDate)) {
      throw new ValidationError("Invalid recurrenceDate");
    }
    const existing = await this.db.query.calendarPersonalEvents.findFirst({
      where: and(
        eq(schema.calendarPersonalEvents.id, eventId),
        eq(schema.calendarPersonalEvents.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Personal event not found");
    const input = personalEventExceptionSchema.parse(raw);
    const now = new Date();
    const [row] = await this.db
      .insert(schema.calendarEventExceptions)
      .values({
        id: generateId(),
        eventId,
        recurrenceDate,
        kind: input.kind,
        title: input.title ?? null,
        description: input.description ?? null,
        allDay: input.allDay ?? null,
        startsAt: input.startsAt ? new Date(input.startsAt) : null,
        endsAt: input.endsAt ? new Date(input.endsAt) : null,
        allDayStart: input.allDayStart ?? null,
        allDayEnd: input.allDayEnd ?? null,
        colorToken: input.colorToken ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.calendarEventExceptions.eventId,
          schema.calendarEventExceptions.recurrenceDate,
        ],
        set: {
          kind: input.kind,
          title: input.title ?? null,
          description: input.description ?? null,
          allDay: input.allDay ?? null,
          startsAt: input.startsAt ? new Date(input.startsAt) : null,
          endsAt: input.endsAt ? new Date(input.endsAt) : null,
          allDayStart: input.allDayStart ?? null,
          allDayEnd: input.allDayEnd ?? null,
          colorToken: input.colorToken ?? null,
          updatedAt: now,
        },
      })
      .returning();
    return row;
  }

  async deleteException(
    userId: string,
    eventId: string,
    recurrenceDate: string,
  ): Promise<void> {
    const existing = await this.db.query.calendarPersonalEvents.findFirst({
      where: and(
        eq(schema.calendarPersonalEvents.id, eventId),
        eq(schema.calendarPersonalEvents.userId, userId),
      ),
    });
    if (!existing) throw new NotFoundError("Personal event not found");
    await this.db
      .delete(schema.calendarEventExceptions)
      .where(
        and(
          eq(schema.calendarEventExceptions.eventId, eventId),
          eq(schema.calendarEventExceptions.recurrenceDate, recurrenceDate),
        ),
      );
  }

  async setEventOverride(
    userId: string,
    eventKey: string,
    raw: z.infer<typeof eventOverrideSchema>,
  ) {
    const input = eventOverrideSchema.parse(raw);
    const now = new Date();
    const [row] = await this.db
      .insert(schema.userCalendarEventOverrides)
      .values({
        userId,
        eventKey,
        hidden: input.hidden ?? false,
        mutedNotifications: input.mutedNotifications ?? false,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.userCalendarEventOverrides.userId,
          schema.userCalendarEventOverrides.eventKey,
        ],
        set: {
          ...(input.hidden !== undefined ? { hidden: input.hidden } : {}),
          ...(input.mutedNotifications !== undefined
            ? { mutedNotifications: input.mutedNotifications }
            : {}),
          updatedAt: now,
        },
      })
      .returning();
    return row;
  }

  async projectEvents(
    userId: string,
    from: string,
    to: string,
    viewerTz: string,
  ): Promise<UpcomingEvent[]> {
    const rows = await this.db
      .select()
      .from(schema.calendarPersonalEvents)
      .where(eq(schema.calendarPersonalEvents.userId, userId));

    if (rows.length === 0) return [];

    const recurringIds = rows
      .filter((r) => r.recurrenceRule !== null)
      .map((r) => r.id);
    const exceptions = recurringIds.length
      ? await this.db
          .select()
          .from(schema.calendarEventExceptions)
          .where(inArray(schema.calendarEventExceptions.eventId, recurringIds))
      : [];

    const exceptionMap = new Map<
      string,
      Map<string, typeof schema.calendarEventExceptions.$inferSelect>
    >();
    for (const ex of exceptions) {
      let map = exceptionMap.get(ex.eventId);
      if (!map) {
        map = new Map();
        exceptionMap.set(ex.eventId, map);
      }
      map.set(ex.recurrenceDate, ex);
    }

    const out: UpcomingEvent[] = [];

    for (const ev of rows) {
      const tz = ev.timezone || viewerTz;
      const rule = ev.recurrenceRule as RecurrenceRule | null;

      if (!rule) {
        if (ev.allDay) {
          const startDay = ev.allDayStart ?? localDayKey(ev.startsAt, tz);
          const endDay = ev.allDayEnd ?? startDay;
          if (endDay < from || startDay > to) continue;
          out.push(this.toUpcomingEvent(ev, startDay, endDay, null, null, tz));
        } else {
          const startDay = localDayKey(ev.startsAt, viewerTz);
          const endDay = ev.endsAt
            ? localDayKey(ev.endsAt, viewerTz)
            : startDay;
          if (endDay < from || startDay > to) continue;
          out.push(
            this.toUpcomingEvent(
              ev,
              startDay,
              null,
              ev.startsAt.toISOString(),
              ev.endsAt?.toISOString() ?? null,
              viewerTz,
            ),
          );
        }
        continue;
      }

      // Recurring event
      const baseStartDay = ev.allDay
        ? (ev.allDayStart ?? localDayKey(ev.startsAt, tz))
        : localDayKey(ev.startsAt, tz);
      const durationMs =
        ev.endsAt && !ev.allDay
          ? Math.max(0, ev.endsAt.getTime() - ev.startsAt.getTime())
          : 0;
      const timeStr = ev.allDay ? "00:00" : localTimeKey(ev.startsAt, tz);
      const exMap = exceptionMap.get(ev.id);

      const days = expandRecurrenceDays(baseStartDay, rule, from, to);
      for (const recDay of days) {
        const ex = exMap?.get(recDay);
        if (ex?.kind === "cancelled") continue;

        const isAllDay = ex?.allDay ?? ev.allDay;
        const title = ex?.title ?? ev.title;
        const description = ex?.description ?? ev.description;
        const colorToken = (ex?.colorToken ??
          ev.colorToken ??
          "personal") as CalendarColorToken;

        if (isAllDay) {
          const sDay = ex?.allDayStart ?? recDay;
          const eDay = ex?.allDayEnd ?? sDay;
          out.push({
            id: `personal:${ev.id}:${recDay}`,
            domain: "personal",
            kind: "personal",
            startsAt: null,
            endsAt: null,
            datePrecision: "day",
            releaseDate: sDay,
            releaseEndDate: eDay !== sDay ? eDay : null,
            releaseBucket: sDay,
            releaseWindowLabel: null,
            timezone: tz,
            label: title,
            title,
            href: `/calendar?event=personal:${ev.id}:${recDay}`,
            description,
            artworkFileId: null,
            workId: ev.linkedSubjectId,
            expressionId: null,
            manifestationId: null,
            people: [],
            series: [],
            reasons: ["personal"],
            userIntent: null,
            status: "confirmed",
            source: "personal",
            discoveredAt: ev.createdAt.toISOString(),
            updatedAt: ev.updatedAt.toISOString(),
            colorToken,
            allDay: true,
            isRecurring: true,
            recurrenceParentId: ev.id,
          });
        } else {
          const occStart =
            ex?.startsAt ?? zonedWallTimeToUtc(recDay, timeStr, tz);
          const occEnd =
            ex?.endsAt ??
            (durationMs > 0 ? new Date(occStart.getTime() + durationMs) : null);
          const localDay = localDayKey(occStart, viewerTz);
          out.push({
            id: `personal:${ev.id}:${recDay}`,
            domain: "personal",
            kind: "personal",
            startsAt: occStart.toISOString(),
            endsAt: occEnd?.toISOString() ?? null,
            datePrecision: "timestamp",
            releaseDate: null,
            releaseEndDate: null,
            releaseBucket: localDay,
            releaseWindowLabel: null,
            timezone: viewerTz,
            label: title,
            title,
            href: `/calendar?event=personal:${ev.id}:${recDay}`,
            description,
            artworkFileId: null,
            workId: ev.linkedSubjectId,
            expressionId: null,
            manifestationId: null,
            people: [],
            series: [],
            reasons: ["personal"],
            userIntent: null,
            status: "confirmed",
            source: "personal",
            discoveredAt: ev.createdAt.toISOString(),
            updatedAt: ev.updatedAt.toISOString(),
            colorToken,
            allDay: false,
            isRecurring: true,
            recurrenceParentId: ev.id,
          });
        }
      }
    }

    return out;
  }

  private toUpcomingEvent(
    ev: typeof schema.calendarPersonalEvents.$inferSelect,
    startDay: string,
    endDay: string | null,
    startsAtIso: string | null,
    endsAtIso: string | null,
    tz: string,
  ): UpcomingEvent {
    return {
      id: `personal:${ev.id}`,
      domain: "personal",
      kind: "personal",
      startsAt: startsAtIso,
      endsAt: endsAtIso,
      datePrecision: ev.allDay ? "day" : "timestamp",
      releaseDate: ev.allDay ? startDay : null,
      releaseEndDate:
        ev.allDay && endDay && endDay !== startDay ? endDay : null,
      releaseBucket: startDay,
      releaseWindowLabel: null,
      timezone: tz,
      label: ev.title,
      title: ev.title,
      href: `/calendar?event=personal:${ev.id}`,
      description: ev.description,
      artworkFileId: null,
      workId: ev.linkedSubjectId,
      expressionId: null,
      manifestationId: null,
      people: [],
      series: [],
      reasons: ["personal"],
      userIntent: null,
      status: ev.status as UpcomingEvent["status"],
      source: "personal",
      discoveredAt: ev.createdAt.toISOString(),
      updatedAt: ev.updatedAt.toISOString(),
      colorToken: (ev.colorToken as CalendarColorToken | null) ?? "personal",
      allDay: ev.allDay,
      isRecurring: false,
      recurrenceParentId: null,
    };
  }
}
