import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { requireAuth } from "./auth-hooks.js";
import { createFeedTokenSchema } from "../modules/calendar/feeds.js";
import { serializeEventsToIcs } from "../modules/calendar/ical.js";
import {
  createReminderSchema,
  digestSettingsSchema,
  quietHoursSchema,
  snoozeReminderSchema,
} from "../modules/calendar/reminders.js";
import {
  CALENDAR_DOMAINS,
  CALENDAR_MAX_WINDOW_DAYS,
  CALENDAR_SOURCES,
  eventOverrideSchema,
  personalEventCreateSchema,
  personalEventExceptionSchema,
  personalEventUpdateSchema,
  type CalendarFilters,
  type CalendarPreferences,
  type CalendarSourceId,
} from "../../shared/calendar.js";
import type { CalendarDomain } from "../../shared/upcoming.js";
import { ValidationError } from "../../shared/errors.js";

function isValidIsoDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const isoDaySchema = z
  .string()
  .refine(isValidIsoDay, { message: "Invalid ISO date (YYYY-MM-DD)" });

const calendarQuerySchema = z.object({
  from: isoDaySchema,
  to: isoDaySchema,
  media: z.string().optional(),
  sources: z.string().optional(),
  limit: z.coerce.number().int().positive().max(1000).optional(),
});

const preferencesSchema = z.object({
  view: z.enum(["agenda", "month", "week", "day"]),
  domains: z.array(
    z.enum(CALENDAR_DOMAINS as [CalendarDomain, ...CalendarDomain[]]),
  ),
  sources: z.array(
    z.enum(CALENDAR_SOURCES as [CalendarSourceId, ...CalendarSourceId[]]),
  ),
});

const dayStr = (date: Date) => date.toISOString().slice(0, 10);

function splitList(
  raw: string,
  allowed: readonly string[],
  alias?: Record<string, string>,
): string[] | null {
  if (!raw) return null;
  const values = raw
    .split(",")
    .map((v) => v.trim())
    .map((v) => (alias && alias[v] ? alias[v] : v))
    .filter((v) => allowed.includes(v));
  return values.length > 0 ? values : null;
}

export async function registerCalendarRoutes(
  app: FastifyInstance,
  ctx: AppContext,
) {
  app.get("/api/v1/calendar", async (request) => {
    const user = requireAuth(request);
    const query = calendarQuerySchema.parse(request.query);
    const from = query.from;
    let to = query.to;
    if (to < from) {
      throw new ValidationError("'to' date must be on or after 'from' date");
    }
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    const maxTo = new Date(
      fromDate.getTime() + CALENDAR_MAX_WINDOW_DAYS * 86400000,
    );
    if (new Date(`${to}T00:00:00.000Z`) > maxTo) to = dayStr(maxTo);
    const filters: CalendarFilters = {
      domains: splitList(query.media ?? "", CALENDAR_DOMAINS) as
        CalendarDomain[] | null,
      sources: splitList(query.sources ?? "", CALENDAR_SOURCES, {
        people: "following",
      }) as CalendarSourceId[] | null,
      from,
      to,
      limit: query.limit ?? null,
    };
    return { data: await ctx.calendar.list(user, filters) };
  });

  app.get("/api/v1/calendar/preferences", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.calendar.getPreferences(user.id) };
  });

  app.put("/api/v1/calendar/preferences", async (request) => {
    const user = requireAuth(request);
    const prefs = preferencesSchema.parse(request.body) as CalendarPreferences;
    await ctx.calendar.savePreferences(user.id, prefs);
    return { data: prefs };
  });

  app.get("/api/v1/calendar/personal-events", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.personalCalendar.list(user.id) };
  });

  app.post("/api/v1/calendar/personal-events", async (request, reply) => {
    const user = requireAuth(request);
    const body = personalEventCreateSchema.parse(request.body);
    const created = await ctx.personalCalendar.create(user.id, body);
    return reply.status(201).send({ data: created });
  });

  app.patch("/api/v1/calendar/personal-events/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = personalEventUpdateSchema.parse(request.body);
    return { data: await ctx.personalCalendar.update(user.id, id, body) };
  });

  app.delete("/api/v1/calendar/personal-events/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.personalCalendar.delete(user.id, id);
    return { data: { deleted: true } };
  });

  app.put(
    "/api/v1/calendar/personal-events/:id/exceptions/:recurrenceDate",
    async (request) => {
      const user = requireAuth(request);
      const { id, recurrenceDate } = z
        .object({ id: z.string().uuid(), recurrenceDate: z.string() })
        .parse(request.params);
      const body = personalEventExceptionSchema.parse(request.body);
      return {
        data: await ctx.personalCalendar.upsertException(
          user.id,
          id,
          recurrenceDate,
          body,
        ),
      };
    },
  );

  app.delete(
    "/api/v1/calendar/personal-events/:id/exceptions/:recurrenceDate",
    async (request) => {
      const user = requireAuth(request);
      const { id, recurrenceDate } = z
        .object({ id: z.string().uuid(), recurrenceDate: z.string() })
        .parse(request.params);
      await ctx.personalCalendar.deleteException(user.id, id, recurrenceDate);
      return { data: { deleted: true } };
    },
  );

  app.put("/api/v1/calendar/events/:eventKey/override", async (request) => {
    const user = requireAuth(request);
    const { eventKey } = z
      .object({ eventKey: z.string().min(1).max(300) })
      .parse(request.params);
    const body = eventOverrideSchema.parse(request.body);
    return {
      data: await ctx.personalCalendar.setEventOverride(
        user.id,
        eventKey,
        body,
      ),
    };
  });

  app.get("/api/v1/reminders", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.reminders.listForUser(user.id) };
  });

  app.post("/api/v1/reminders", async (request, reply) => {
    const user = requireAuth(request);
    const body = createReminderSchema.parse(request.body);
    const created = await ctx.reminders.createReminder(user.id, body);
    return reply.status(201).send({ data: created });
  });

  app.post("/api/v1/reminders/:id/snooze", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = snoozeReminderSchema.parse(request.body ?? {});
    return { data: await ctx.reminders.snoozeReminder(user.id, id, body) };
  });

  app.post("/api/v1/reminders/:id/dismiss", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    return { data: await ctx.reminders.dismissReminder(user.id, id) };
  });

  app.delete("/api/v1/reminders/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.reminders.deleteReminder(user.id, id);
    return { data: { deleted: true } };
  });

  app.get("/api/v1/settings/notifications/calendar", async (request) => {
    const user = requireAuth(request);
    const [quietHours, digest] = await Promise.all([
      ctx.reminders.getQuietHours(user.id),
      ctx.reminders.getDigestSettings(user.id),
    ]);
    return { data: { quietHours, digest } };
  });

  app.patch("/api/v1/settings/notifications/calendar", async (request) => {
    const user = requireAuth(request);
    const body = z
      .object({
        quietHours: quietHoursSchema.partial().optional(),
        digest: digestSettingsSchema.partial().optional(),
      })
      .parse(request.body ?? {});
    const quietHours = body.quietHours
      ? await ctx.reminders.saveQuietHours(user.id, {
          ...(await ctx.reminders.getQuietHours(user.id)),
          ...body.quietHours,
        })
      : await ctx.reminders.getQuietHours(user.id);
    const digest = body.digest
      ? await ctx.reminders.saveDigestSettings(user.id, body.digest)
      : await ctx.reminders.getDigestSettings(user.id);
    return { data: { quietHours, digest } };
  });

  // --- iCalendar Export & Revocable Subscription Feeds ---

  app.get("/api/v1/calendar/export.ics", async (request, reply) => {
    const user = requireAuth(request);
    const query = calendarQuerySchema.parse(request.query);
    const from = query.from;
    let to = query.to;
    if (to < from) {
      throw new ValidationError("'to' date must be on or after 'from' date");
    }
    const fromDate = new Date(`${from}T00:00:00.000Z`);
    const maxTo = new Date(
      fromDate.getTime() + CALENDAR_MAX_WINDOW_DAYS * 86400000,
    );
    if (new Date(`${to}T00:00:00.000Z`) > maxTo) to = dayStr(maxTo);

    const filters: CalendarFilters = {
      domains: splitList(query.media ?? "", CALENDAR_DOMAINS) as
        CalendarDomain[] | null,
      sources: splitList(query.sources ?? "", CALENDAR_SOURCES, {
        people: "following",
      }) as CalendarSourceId[] | null,
      from,
      to,
      limit: query.limit ?? 1000,
    };
    const events = await ctx.calendar.list(user, filters);
    const personalSeries =
      !filters.sources || filters.sources.includes("personal")
        ? await ctx.calendarFeeds.loadPersonalSeries(user.id)
        : [];
    const ics = serializeEventsToIcs(events, {
      calendarName: "Feylore Calendar",
      personalSeries,
    });
    return reply
      .header("Content-Type", "text/calendar; charset=utf-8")
      .header(
        "Content-Disposition",
        'attachment; filename="feylore-calendar.ics"',
      )
      .send(ics);
  });

  app.get("/api/v1/calendar/feeds", async (request) => {
    const user = requireAuth(request);
    return { data: await ctx.calendarFeeds.listFeeds(user.id) };
  });

  app.post("/api/v1/calendar/feeds", async (request, reply) => {
    const user = requireAuth(request);
    const body = createFeedTokenSchema.parse(request.body);
    const created = await ctx.calendarFeeds.createFeed(user.id, body);
    return reply.status(201).send({ data: created });
  });

  app.delete("/api/v1/calendar/feeds/:id", async (request) => {
    const user = requireAuth(request);
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    await ctx.calendarFeeds.revokeFeed(user.id, id);
    return { data: { revoked: true } };
  });

  app.get("/api/v1/calendar/feeds/:token", async (request, reply) => {
    const { token } = z
      .object({ token: z.string().min(16).max(128) })
      .parse(request.params);
    const { ics, etag } = await ctx.calendarFeeds.renderFeedByToken(token);
    if (request.headers["if-none-match"] === etag) {
      return reply.status(304).send();
    }
    return reply
      .header("Content-Type", "text/calendar; charset=utf-8")
      .header("Cache-Control", "private, max-age=900")
      .header("ETag", etag)
      .send(ics);
  });
}
