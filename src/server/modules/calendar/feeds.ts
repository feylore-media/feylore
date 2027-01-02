import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError } from "../../../shared/errors.js";
import {
  CALENDAR_DOMAINS,
  CALENDAR_SOURCES,
  type CalendarSourceId,
  type RecurrenceRule,
} from "../../../shared/calendar.js";
import type { CalendarDomain } from "../../../shared/upcoming.js";
import type { AuthorizationService } from "../authorization/service.js";
import type { CalendarService } from "./service.js";
import {
  serializeEventsToIcs,
  type ICalPersonalSeriesInput,
  type ICalPrivacyMode,
} from "./ical.js";

export const createFeedTokenSchema = z.object({
  name: z.string().trim().min(1).max(100),
  domains: z.array(z.enum(CALENDAR_DOMAINS)).nullable().optional(),
  sources: z.array(z.enum(CALENDAR_SOURCES)).nullable().optional(),
  privacyMode: z.enum(["full", "titles_only", "busy_only"]).default("full"),
  windowPastDays: z.number().int().min(0).max(90).default(14),
  windowFutureDays: z.number().int().min(7).max(365).default(180),
});

function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

function addDaysUtc(date: Date, days: number): string {
  const dt = new Date(date.getTime() + days * 86_400_000);
  return dt.toISOString().slice(0, 10);
}

export class CalendarFeedService {
  constructor(
    private readonly db: Database,
    private readonly calendar: CalendarService,
    private readonly authz: AuthorizationService,
  ) {}

  async listFeeds(userId: string) {
    const rows = await this.db
      .select()
      .from(schema.calendarFeedTokens)
      .where(
        and(
          eq(schema.calendarFeedTokens.userId, userId),
          isNull(schema.calendarFeedTokens.revokedAt),
        ),
      )
      .orderBy(desc(schema.calendarFeedTokens.createdAt));

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      domains: r.domains ?? null,
      sources: r.sources ?? null,
      privacyMode: r.privacyMode as ICalPrivacyMode,
      windowPastDays: r.windowPastDays,
      windowFutureDays: r.windowFutureDays,
      lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  async createFeed(userId: string, raw: z.infer<typeof createFeedTokenSchema>) {
    const input = createFeedTokenSchema.parse(raw);
    const rawToken = randomBytes(24).toString("base64url");
    const tokenHash = hashToken(rawToken);
    const id = generateId();
    const now = new Date();

    await this.db.insert(schema.calendarFeedTokens).values({
      id,
      userId,
      name: input.name,
      tokenHash,
      domains: input.domains ?? null,
      sources: input.sources ?? null,
      privacyMode: input.privacyMode,
      windowPastDays: input.windowPastDays,
      windowFutureDays: input.windowFutureDays,
      createdAt: now,
    });

    return {
      id,
      name: input.name,
      rawToken,
      feedPath: `/api/v1/calendar/feeds/${rawToken}.ics`,
      privacyMode: input.privacyMode,
    };
  }

  async revokeFeed(userId: string, feedId: string): Promise<void> {
    const updated = await this.db
      .update(schema.calendarFeedTokens)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(schema.calendarFeedTokens.id, feedId),
          eq(schema.calendarFeedTokens.userId, userId),
          isNull(schema.calendarFeedTokens.revokedAt),
        ),
      )
      .returning({ id: schema.calendarFeedTokens.id });
    if (updated.length === 0)
      throw new NotFoundError("Calendar feed not found");
  }

  async renderFeedByToken(rawToken: string, appUrl?: string) {
    const cleanToken = rawToken.replace(/\.ics$/, "");
    const tokenHash = hashToken(cleanToken);

    const feed = await this.db.query.calendarFeedTokens.findFirst({
      where: and(
        eq(schema.calendarFeedTokens.tokenHash, tokenHash),
        isNull(schema.calendarFeedTokens.revokedAt),
      ),
    });
    if (!feed) throw new NotFoundError("Calendar feed not found");

    const userRow = await this.db.query.users.findFirst({
      where: and(
        eq(schema.users.id, feed.userId),
        isNull(schema.users.disabledAt),
      ),
    });
    if (!userRow) throw new NotFoundError("Calendar feed not found");

    const permissions = await this.authz.loadUserPermissions(userRow.id);
    const authUser = {
      id: userRow.id,
      email: userRow.email,
      displayName: userRow.displayName,
      profileHandle: userRow.profileHandle,
      discriminator: userRow.discriminator,
      locale: userRow.locale ?? "en",
      roleNames: [],
      sessionId: `feed:${feed.id}`,
      permissions,
    };

    const now = new Date();
    const from = addDaysUtc(now, -feed.windowPastDays);
    const to = addDaysUtc(now, feed.windowFutureDays);

    const events = await this.calendar.list(authUser, {
      from,
      to,
      domains: (feed.domains as CalendarDomain[] | null) ?? null,
      sources: (feed.sources as CalendarSourceId[] | null) ?? null,
      limit: 1000,
    });

    const includePersonal =
      (!feed.sources || feed.sources.includes("personal")) &&
      (!feed.domains || feed.domains.includes("personal"));

    const personalSeries = includePersonal
      ? await this.loadPersonalSeries(userRow.id)
      : [];

    const pref = await this.db.query.userPreferences.findFirst({
      where: eq(schema.userPreferences.userId, userRow.id),
      columns: { timezone: true },
    });

    const ics = serializeEventsToIcs(events, {
      calendarName: feed.name,
      timeZone: pref?.timezone ?? "UTC",
      privacyMode: feed.privacyMode as ICalPrivacyMode,
      appUrl,
      personalSeries,
      now,
    });

    await this.db
      .update(schema.calendarFeedTokens)
      .set({ lastUsedAt: now })
      .where(eq(schema.calendarFeedTokens.id, feed.id));

    const etag = `"${createHash("sha256").update(ics).digest("hex").slice(0, 24)}"`;
    return { ics, etag };
  }

  async loadPersonalSeries(userId: string): Promise<ICalPersonalSeriesInput[]> {
    const rows = await this.db
      .select()
      .from(schema.calendarPersonalEvents)
      .where(eq(schema.calendarPersonalEvents.userId, userId));

    const recurring = rows.filter((r) => r.recurrenceRule !== null);
    if (recurring.length === 0) return [];

    const exceptions = await this.db
      .select()
      .from(schema.calendarEventExceptions)
      .where(
        inArray(
          schema.calendarEventExceptions.eventId,
          recurring.map((r) => r.id),
        ),
      );
    const exByEvent = new Map<
      string,
      (typeof schema.calendarEventExceptions.$inferSelect)[]
    >();
    for (const ex of exceptions) {
      const list = exByEvent.get(ex.eventId) ?? [];
      list.push(ex);
      exByEvent.set(ex.eventId, list);
    }

    return recurring.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      allDay: r.allDay,
      startsAt: r.startsAt,
      endsAt: r.endsAt,
      allDayStart: r.allDayStart,
      allDayEnd: r.allDayEnd,
      timezone: r.timezone,
      recurrenceRule: r.recurrenceRule as RecurrenceRule,
      updatedAt: r.updatedAt,
      exceptions: exByEvent.get(r.id) ?? [],
    }));
  }
}
