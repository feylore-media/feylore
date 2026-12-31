import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "../../../db/client.js";
import * as schema from "../../../db/schema.js";
import { NOTIFICATION_TYPES } from "../../../../shared/notifications.js";
import type { DomainEvent } from "../events.js";
import type { NotificationDraft, NotificationSource } from "../sources.js";

interface WatchPartyNotificationPayload {
  partyId?: unknown;
  clubId?: unknown;
  title?: unknown;
  recipientUserIds?: unknown;
  actorUsername?: unknown;
  actorDisplayName?: unknown;
  scheduledStartAt?: unknown;
}

function buildWatchPartySource(
  eventType:
    | "playback.party.invited"
    | "playback.party.started"
    | "playback.party.reminder"
    | "playback.party.cancelled",
  db: Database,
): NotificationSource {
  return {
    eventType,
    async resolve(event: DomainEvent): Promise<NotificationDraft[]> {
      const payload = event.payload as WatchPartyNotificationPayload;
      if (
        typeof payload.partyId !== "string" ||
        !Array.isArray(payload.recipientUserIds) ||
        !payload.recipientUserIds.every((id) => typeof id === "string")
      ) {
        return [];
      }
      const rawIds = [...new Set(payload.recipientUserIds as string[])];
      if (rawIds.length === 0) return [];

      const party = await db.query.playbackParties.findFirst({
        where: eq(schema.playbackParties.id, payload.partyId),
      });
      if (!party) return [];

      // Recheck active users & Club membership at delivery time.
      const activeUsers = await db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(
          and(
            inArray(schema.users.id, rawIds),
            isNull(schema.users.disabledAt),
          ),
        );
      let recipientIds = activeUsers.map((u) => u.id);
      if (party.clubId && recipientIds.length > 0) {
        const members = await db
          .select({ userId: schema.clubMembers.userId })
          .from(schema.clubMembers)
          .where(
            and(
              eq(schema.clubMembers.clubId, party.clubId),
              inArray(schema.clubMembers.userId, recipientIds),
            ),
          );
        recipientIds = members.map((m) => m.userId);
      }
      if (recipientIds.length === 0) return [];

      const actorName =
        typeof payload.actorDisplayName === "string" && payload.actorDisplayName
          ? payload.actorDisplayName
          : typeof payload.actorUsername === "string" && payload.actorUsername
            ? `@${payload.actorUsername}`
            : "A host";

      const titleLabel = party.title;
      const href = party.clubId
        ? `/clubs/${party.clubId}/watch-parties/${party.id}`
        : `/watch-parties/${party.id}`;

      const typeMap = {
        "playback.party.invited": NOTIFICATION_TYPES.WATCH_PARTY_INVITED,
        "playback.party.started": NOTIFICATION_TYPES.WATCH_PARTY_STARTED,
        "playback.party.reminder": NOTIFICATION_TYPES.WATCH_PARTY_REMINDER,
        "playback.party.cancelled": NOTIFICATION_TYPES.WATCH_PARTY_CANCELLED,
      } as const;

      const titleMap = {
        "playback.party.invited": `${actorName} invited you to watch "${titleLabel}"`,
        "playback.party.started": `Watch party started: "${titleLabel}"`,
        "playback.party.reminder": `Watch party starting soon: "${titleLabel}"`,
        "playback.party.cancelled": `Watch party cancelled: "${titleLabel}"`,
      } as const;

      return [
        {
          recipient: { kind: "users", userIds: recipientIds },
          type: typeMap[eventType],
          title: titleMap[eventType],
          body:
            typeof payload.scheduledStartAt === "string"
              ? `Scheduled for ${new Date(payload.scheduledStartAt).toLocaleString()}`
              : undefined,
          href,
          actorUserId: event.actorUserId,
          subjectType: "playback_party",
          subjectId: party.id,
          payload: {
            partyId: party.id,
            clubId: party.clubId,
          },
          dedupeKey: `${eventType}:${party.id}`,
          excludeUserIds: event.actorUserId ? [event.actorUserId] : [],
        },
      ];
    },
  };
}

export function createWatchPartyNotificationSources(
  db: Database,
): NotificationSource[] {
  return [
    buildWatchPartySource("playback.party.invited", db),
    buildWatchPartySource("playback.party.started", db),
    buildWatchPartySource("playback.party.reminder", db),
    buildWatchPartySource("playback.party.cancelled", db),
  ];
}
