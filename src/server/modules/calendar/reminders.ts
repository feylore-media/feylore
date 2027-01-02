import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import { NOTIFICATION_TYPES } from "../../../shared/notifications.js";
import {
  DEFAULT_TIMEZONE,
  localDayKey,
  localTimeKey,
  zonedWallTimeToUtc,
} from "../../../shared/timezone.js";
import type { NotificationService } from "../notifications/service.js";
import type { CalendarService } from "./service.js";
import {
  readUserPreferenceJsonKey,
  setUserPreferenceJsonKey,
} from "../settings/user-preference-json.js";

export const REMINDER_TARGET_KINDS = [
  "personal_event",
  "club_occurrence",
  "club_read",
  "club_selection_round",
  "playback_party",
  "goal",
  "challenge",
  "live_tv_program",
  "feylore_channel_block",
  "release",
  "wishlist_item",
] as const;

export type ReminderTargetKind = (typeof REMINDER_TARGET_KINDS)[number];

export const createReminderSchema = z.object({
  targetKind: z.enum(REMINDER_TARGET_KINDS),
  targetId: z.string().min(1).max(200),
  occurrenceKey: z.string().max(100).default(""),
  offsetMinutes: z.number().int().min(0).max(43200).default(60),
  eventAt: z.string().datetime({ offset: true }),
  titleSnapshot: z.string().trim().min(1).max(300),
  hrefSnapshot: z.string().max(500).nullable().optional(),
});

export const snoozeReminderSchema = z.object({
  minutes: z.number().int().min(1).max(10080).optional(),
  until: z.string().datetime({ offset: true }).optional(),
});

export const quietHoursSchema = z.object({
  enabled: z.boolean().default(false),
  startLocal: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("22:00"),
  endLocal: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("08:00"),
});

export type QuietHoursSettings = z.infer<typeof quietHoursSchema>;

export const digestSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  frequency: z.enum(["daily", "weekly"]).default("daily"),
  dayOfWeek: z.number().int().min(0).max(6).default(1),
  timeLocal: z
    .string()
    .regex(/^\d{2}:\d{2}$/)
    .default("08:00"),
  includeReleases: z.boolean().default(true),
  includeEvents: z.boolean().default(true),
  includeWishlist: z.boolean().default(true),
});

export type DigestSettings = z.infer<typeof digestSettingsSchema>;

const QUIET_HOURS_PREF_KEY = "notificationsQuietHours";

export function isInsideQuietHours(
  now: Date,
  timeZone: string,
  qh: QuietHoursSettings,
): { inQuiet: boolean; nextEndUtc: Date } {
  if (!qh.enabled) return { inQuiet: false, nextEndUtc: now };
  const localTime = localTimeKey(now, timeZone);
  const today = localDayKey(now, timeZone);
  const start = qh.startLocal;
  const end = qh.endLocal;

  let inQuiet = false;
  if (start < end) {
    inQuiet = localTime >= start && localTime < end;
  } else if (start > end) {
    // Overnight window e.g. 22:00 -> 08:00
    inQuiet = localTime >= start || localTime < end;
  }
  if (!inQuiet) return { inQuiet: false, nextEndUtc: now };

  let endUtc = zonedWallTimeToUtc(today, end, timeZone);
  if (endUtc <= now) {
    const [y, m, d] = today.split("-").map(Number);
    const tomorrow = new Date(Date.UTC(y, m - 1, d + 1))
      .toISOString()
      .slice(0, 10);
    endUtc = zonedWallTimeToUtc(tomorrow, end, timeZone);
  }
  return { inQuiet: true, nextEndUtc: endUtc };
}

export class ReminderService {
  constructor(
    private readonly db: Database,
    private readonly notifications: NotificationService,
    private readonly calendar?: CalendarService,
  ) {}

  async listForUser(userId: string) {
    const rows = await this.db
      .select()
      .from(schema.userReminders)
      .where(
        and(
          eq(schema.userReminders.userId, userId),
          inArray(schema.userReminders.status, ["pending", "snoozed"]),
        ),
      )
      .orderBy(asc(schema.userReminders.fireAt));
    return rows.map((r) => ({
      id: r.id,
      targetKind: r.targetKind,
      targetId: r.targetId,
      occurrenceKey: r.occurrenceKey,
      offsetMinutes: r.offsetMinutes,
      fireAt: r.fireAt.toISOString(),
      snoozedUntil: r.snoozedUntil?.toISOString() ?? null,
      status: r.status,
      titleSnapshot: r.titleSnapshot,
      hrefSnapshot: r.hrefSnapshot,
    }));
  }

  async createReminder(
    userId: string,
    raw: z.infer<typeof createReminderSchema>,
  ) {
    const input = createReminderSchema.parse(raw);
    const eventTime = new Date(input.eventAt);
    if (Number.isNaN(eventTime.getTime())) {
      throw new ValidationError("Invalid eventAt");
    }
    const fireAt = new Date(eventTime.getTime() - input.offsetMinutes * 60_000);
    const dedupeKey = `${input.targetKind}:${input.targetId}:${input.occurrenceKey}:${input.offsetMinutes}`;
    const id = generateId();
    const now = new Date();

    const [row] = await this.db
      .insert(schema.userReminders)
      .values({
        id,
        userId,
        targetKind: input.targetKind,
        targetId: input.targetId,
        occurrenceKey: input.occurrenceKey,
        offsetMinutes: input.offsetMinutes,
        fireAt,
        status: "pending",
        dedupeKey,
        titleSnapshot: input.titleSnapshot,
        hrefSnapshot: input.hrefSnapshot ?? null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [schema.userReminders.userId, schema.userReminders.dedupeKey],
        set: {
          fireAt,
          snoozedUntil: null,
          status: "pending",
          titleSnapshot: input.titleSnapshot,
          hrefSnapshot: input.hrefSnapshot ?? null,
          updatedAt: now,
        },
      })
      .returning();

    return row!;
  }

  async snoozeReminder(
    userId: string,
    reminderId: string,
    raw: z.infer<typeof snoozeReminderSchema>,
  ) {
    const input = snoozeReminderSchema.parse(raw);
    const until = input.until
      ? new Date(input.until)
      : new Date(Date.now() + (input.minutes ?? 15) * 60_000);
    const [updated] = await this.db
      .update(schema.userReminders)
      .set({
        snoozedUntil: until,
        status: "snoozed",
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(schema.userReminders.id, reminderId),
          eq(schema.userReminders.userId, userId),
        ),
      )
      .returning();
    if (!updated) throw new NotFoundError("Reminder not found");
    return updated;
  }

  async dismissReminder(userId: string, reminderId: string) {
    const [updated] = await this.db
      .update(schema.userReminders)
      .set({ status: "dismissed", updatedAt: new Date() })
      .where(
        and(
          eq(schema.userReminders.id, reminderId),
          eq(schema.userReminders.userId, userId),
        ),
      )
      .returning();
    if (!updated) throw new NotFoundError("Reminder not found");
    return updated;
  }

  async deleteReminder(userId: string, reminderId: string) {
    const deleted = await this.db
      .delete(schema.userReminders)
      .where(
        and(
          eq(schema.userReminders.id, reminderId),
          eq(schema.userReminders.userId, userId),
        ),
      )
      .returning({ id: schema.userReminders.id });
    if (deleted.length === 0) throw new NotFoundError("Reminder not found");
  }

  async getQuietHours(userId: string): Promise<QuietHoursSettings> {
    const raw = await readUserPreferenceJsonKey(
      this.db,
      userId,
      QUIET_HOURS_PREF_KEY,
    );
    const parsed = quietHoursSchema.safeParse(raw ?? {});
    return parsed.success
      ? parsed.data
      : { enabled: false, startLocal: "22:00", endLocal: "08:00" };
  }

  async saveQuietHours(
    userId: string,
    raw: QuietHoursSettings,
  ): Promise<QuietHoursSettings> {
    const parsed = quietHoursSchema.parse(raw);
    await setUserPreferenceJsonKey(
      this.db,
      userId,
      QUIET_HOURS_PREF_KEY,
      parsed,
    );
    return parsed;
  }

  async getDigestSettings(userId: string): Promise<DigestSettings> {
    const row = await this.db.query.userDigestState.findFirst({
      where: eq(schema.userDigestState.userId, userId),
    });
    if (!row) {
      return {
        enabled: false,
        frequency: "daily",
        dayOfWeek: 1,
        timeLocal: "08:00",
        includeReleases: true,
        includeEvents: true,
        includeWishlist: true,
      };
    }
    return {
      enabled: row.enabled,
      frequency: row.frequency as "daily" | "weekly",
      dayOfWeek: row.dayOfWeek,
      timeLocal: row.timeLocal,
      includeReleases: row.includeReleases,
      includeEvents: row.includeEvents,
      includeWishlist: row.includeWishlist,
    };
  }

  async saveDigestSettings(
    userId: string,
    raw: Partial<DigestSettings>,
  ): Promise<DigestSettings> {
    const current = await this.getDigestSettings(userId);
    const next = digestSettingsSchema.parse({ ...current, ...raw });
    const now = new Date();
    await this.db
      .insert(schema.userDigestState)
      .values({
        userId,
        ...next,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.userDigestState.userId,
        set: { ...next, updatedAt: now },
      });
    return next;
  }

  /**
   * Concurrency-safe worker sweep (`FOR UPDATE SKIP LOCKED`) with delivery-time
   * permission, cancellation, mute, and quiet-hours revalidation.
   */
  async processDueReminders(now = new Date()): Promise<{
    fired: number;
    deferred: number;
    cancelled: number;
  }> {
    let fired = 0;
    let deferred = 0;
    let cancelled = 0;

    const claimed = await this.db.transaction(async (tx) => {
      const res = await tx.execute(sql`
        SELECT * FROM user_reminders
        WHERE status IN ('pending', 'snoozed')
          AND COALESCE(snoozed_until, fire_at) <= ${now}
        ORDER BY COALESCE(snoozed_until, fire_at) ASC
        LIMIT 100
        FOR UPDATE SKIP LOCKED
      `);
      return res.rows;
    });

    for (const rawRow of claimed) {
      // Map snake_case PG row to camelCase fields cleanly
      const r = rawRow as unknown as {
        id: string;
        user_id: string;
        target_kind: ReminderTargetKind;
        target_id: string;
        occurrence_key: string;
        title_snapshot: string;
        href_snapshot: string | null;
      };

      const valid = await this.revalidateTarget(
        r.user_id,
        r.target_kind,
        r.target_id,
      );
      if (!valid) {
        await this.db
          .update(schema.userReminders)
          .set({ status: "cancelled", updatedAt: now })
          .where(eq(schema.userReminders.id, r.id));
        cancelled++;
        continue;
      }

      const [pref] = await this.db
        .select({ timezone: schema.userPreferences.timezone })
        .from(schema.userPreferences)
        .where(eq(schema.userPreferences.userId, r.user_id))
        .limit(1);
      const tz = pref?.timezone || DEFAULT_TIMEZONE;
      const qh = await this.getQuietHours(r.user_id);
      const { inQuiet, nextEndUtc } = isInsideQuietHours(now, tz, qh);

      if (inQuiet) {
        await this.db
          .update(schema.userReminders)
          .set({
            status: "snoozed",
            snoozedUntil: nextEndUtc,
            updatedAt: now,
          })
          .where(eq(schema.userReminders.id, r.id));
        deferred++;
        continue;
      }

      await this.notifications.deliverDraft({
        recipient: { kind: "users", userIds: [r.user_id] },
        type: NOTIFICATION_TYPES.CALENDAR_REMINDER,
        title: `Reminder: ${r.title_snapshot}`,
        href: r.href_snapshot ?? "/calendar",
        subjectType: r.target_kind,
        subjectId: r.target_id,
        dedupeKey: `reminder:${r.id}:${r.occurrence_key || "0"}`,
      });

      await this.db
        .update(schema.userReminders)
        .set({ status: "fired", firedAt: now, updatedAt: now })
        .where(eq(schema.userReminders.id, r.id));
      fired++;
    }

    return { fired, deferred, cancelled };
  }

  private async revalidateTarget(
    userId: string,
    kind: ReminderTargetKind,
    targetId: string,
  ): Promise<boolean> {
    const user = await this.db.query.users.findFirst({
      where: and(eq(schema.users.id, userId), isNull(schema.users.disabledAt)),
      columns: { id: true },
    });
    if (!user) return false;

    const override = await this.db.query.userCalendarEventOverrides.findFirst({
      where: and(
        eq(schema.userCalendarEventOverrides.userId, userId),
        eq(schema.userCalendarEventOverrides.eventKey, targetId),
      ),
    });
    if (override?.hidden || override?.mutedNotifications) return false;

    switch (kind) {
      case "personal_event": {
        const ev = await this.db.query.calendarPersonalEvents.findFirst({
          where: and(
            eq(schema.calendarPersonalEvents.id, targetId),
            eq(schema.calendarPersonalEvents.userId, userId),
          ),
          columns: { status: true },
        });
        return Boolean(ev && ev.status !== "cancelled");
      }
      case "club_occurrence": {
        const row = await this.db.query.clubScheduleOccurrences.findFirst({
          where: eq(schema.clubScheduleOccurrences.id, targetId),
          columns: { clubId: true, status: true },
        });
        if (!row || row.status === "skipped") return false;
        const member = await this.db.query.clubMembers.findFirst({
          where: and(
            eq(schema.clubMembers.clubId, row.clubId),
            eq(schema.clubMembers.userId, userId),
          ),
          columns: { userId: true },
        });
        return Boolean(member);
      }
      case "playback_party": {
        const party = await this.db.query.playbackParties.findFirst({
          where: eq(schema.playbackParties.id, targetId),
          columns: { status: true, clubId: true, hostUserId: true },
        });
        if (!party || party.status === "cancelled" || party.status === "ended")
          return false;
        if (party.clubId) {
          const member = await this.db.query.clubMembers.findFirst({
            where: and(
              eq(schema.clubMembers.clubId, party.clubId),
              eq(schema.clubMembers.userId, userId),
            ),
            columns: { userId: true },
          });
          return Boolean(member);
        }
        return party.hostUserId === userId;
      }
      case "goal": {
        const goal = await this.db.query.goals.findFirst({
          where: and(
            eq(schema.goals.id, targetId),
            isNull(schema.goals.archivedAt),
          ),
          columns: { userId: true },
        });
        if (!goal) return false;
        if (goal.userId === userId) return true;
        const part = await this.db.query.goalParticipants.findFirst({
          where: and(
            eq(schema.goalParticipants.goalId, targetId),
            eq(schema.goalParticipants.userId, userId),
          ),
          columns: { userId: true },
        });
        return Boolean(part);
      }
      case "challenge": {
        const ch = await this.db.query.challenges.findFirst({
          where: eq(schema.challenges.id, targetId),
          columns: { state: true, creatorUserId: true },
        });
        if (!ch || ch.state === "cancelled" || ch.state === "draft")
          return false;
        if (ch.creatorUserId === userId) return true;
        const part = await this.db.query.challengeParticipants.findFirst({
          where: and(
            eq(schema.challengeParticipants.challengeId, targetId),
            eq(schema.challengeParticipants.userId, userId),
          ),
          columns: { state: true },
        });
        return Boolean(part && part.state !== "left");
      }
      case "wishlist_item": {
        const item = await this.db.query.wishlistItems.findFirst({
          where: eq(schema.wishlistItems.id, targetId),
          columns: { status: true },
        });
        return Boolean(
          item &&
          item.status !== "acquired" &&
          item.status !== "no_longer_wanted",
        );
      }
      default:
        return true;
    }
  }

  async processDueDigests(now = new Date()): Promise<number> {
    if (!this.calendar) return 0;
    const rows = await this.db
      .select({
        digest: schema.userDigestState,
        timezone: schema.userPreferences.timezone,
      })
      .from(schema.userDigestState)
      .innerJoin(
        schema.userPreferences,
        eq(schema.userPreferences.userId, schema.userDigestState.userId),
      )
      .where(eq(schema.userDigestState.enabled, true));

    let sent = 0;
    for (const { digest, timezone } of rows) {
      const tz = timezone || DEFAULT_TIMEZONE;
      const localDay = localDayKey(now, tz);
      const localTime = localTimeKey(now, tz);
      if (localTime < digest.timeLocal) continue;

      const [y, m, d] = localDay.split("-").map(Number);
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      if (digest.frequency === "weekly" && dow !== digest.dayOfWeek) continue;

      const periodKey = `${digest.frequency}:${localDay}`;
      if (digest.lastSentPeriodKey === periodKey) continue;

      await this.notifications.deliverDraft({
        recipient: { kind: "users", userIds: [digest.userId] },
        type: NOTIFICATION_TYPES.CALENDAR_DIGEST,
        title:
          digest.frequency === "weekly"
            ? "Your weekly upcoming digest"
            : "Today's upcoming digest",
        body: "View your upcoming releases, scheduled events, and deadlines in Calendar.",
        href: "/calendar",
        dedupeKey: `digest:${digest.userId}:${periodKey}`,
      });

      await this.db
        .update(schema.userDigestState)
        .set({
          lastSentPeriodKey: periodKey,
          lastSentAt: now,
          updatedAt: now,
        })
        .where(eq(schema.userDigestState.userId, digest.userId));
      sent++;
    }
    return sent;
  }
}
