import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "../../../db/client.js";
import * as schema from "../../../db/schema.js";
import { NOTIFICATION_TYPES } from "../../../../shared/notifications.js";
import type { UserBlockService } from "../../users/blocks-service.js";
import type { DomainEvent } from "../events.js";
import type { NotificationDraft, NotificationSource } from "../sources.js";

export interface UniversalMentionPayload {
  sourceType?: unknown;
  sourceId?: unknown;
  contextType?: unknown;
  contextId?: unknown;
  mentionedUserIds?: unknown;
  actorUsername?: unknown;
  actorDisplayName?: unknown;
  href?: unknown;
  spoilerProtected?: unknown;
  contextLabel?: unknown;
  subjectType?: unknown;
  subjectId?: unknown;
  excerpt?: unknown;
}

/**
 * Renders `mention.created` domain events into notifications while rechecking
 * context membership/access, active account state, bidirectional user blocks,
 * and spoiler-safe payload redaction at delivery time.
 */
export class MentionNotificationSource implements NotificationSource {
  readonly eventType = "mention.created";

  constructor(
    private readonly db: Database,
    private readonly blocks: UserBlockService,
  ) {}

  async resolve(event: DomainEvent): Promise<NotificationDraft[]> {
    const payload = event.payload as UniversalMentionPayload;
    if (
      typeof payload.sourceType !== "string" ||
      typeof payload.sourceId !== "string" ||
      typeof payload.contextType !== "string" ||
      typeof payload.contextId !== "string" ||
      !Array.isArray(payload.mentionedUserIds) ||
      !payload.mentionedUserIds.every((id) => typeof id === "string")
    ) {
      return [];
    }

    const mentionIds = [...new Set(payload.mentionedUserIds as string[])];
    if (mentionIds.length === 0) return [];

    // Filter out disabled users and anyone with a bidirectional block to the actor.
    const activeUsers = await this.db
      .select({
        id: schema.users.id,
        profileVisibility: schema.users.profileVisibility,
      })
      .from(schema.users)
      .where(
        and(
          inArray(schema.users.id, mentionIds),
          isNull(schema.users.disabledAt),
        ),
      );
    let candidateIds = activeUsers.map((u) => u.id);
    if (event.actorUserId) {
      candidateIds = await this.blocks.filterUnblockedRecipients(
        event.actorUserId,
        candidateIds,
      );
    }
    if (candidateIds.length === 0) return [];

    let recipientIds: string[] = [];
    let resolvedLabel =
      typeof payload.contextLabel === "string" && payload.contextLabel.trim()
        ? payload.contextLabel.trim()
        : "a discussion";

    if (payload.contextType === "club") {
      const club = await this.db.query.clubs.findFirst({
        where: eq(schema.clubs.id, payload.contextId),
      });
      if (!club) return [];
      resolvedLabel = club.name;
      const members = await this.db
        .select({ userId: schema.clubMembers.userId })
        .from(schema.clubMembers)
        .where(
          and(
            eq(schema.clubMembers.clubId, payload.contextId),
            inArray(schema.clubMembers.userId, candidateIds),
          ),
        );
      recipientIds = members.map((m) => m.userId);
    } else if (payload.contextType === "universe") {
      const shelf = await this.db.query.shelves.findFirst({
        where: eq(schema.shelves.id, payload.contextId),
      });
      if (!shelf) return [];
      resolvedLabel = shelf.name;
      const grants = await this.db
        .select({ userId: schema.shelfGrants.userId })
        .from(schema.shelfGrants)
        .where(
          and(
            eq(schema.shelfGrants.shelfId, payload.contextId),
            inArray(schema.shelfGrants.userId, candidateIds),
          ),
        );
      const allowed = new Set([
        shelf.ownerUserId,
        ...grants.map((g) => g.userId),
      ]);
      recipientIds =
        shelf.visibility === "private"
          ? candidateIds.filter((id) => id === shelf.ownerUserId)
          : candidateIds.filter((id) => allowed.has(id));
    } else if (payload.contextType === "playback_party") {
      const party = await this.db.query.playbackParties.findFirst({
        where: eq(schema.playbackParties.id, payload.contextId),
      });
      if (!party) return [];
      resolvedLabel = party.title;
      if (party.clubId) {
        const members = await this.db
          .select({ userId: schema.clubMembers.userId })
          .from(schema.clubMembers)
          .where(
            and(
              eq(schema.clubMembers.clubId, party.clubId),
              inArray(schema.clubMembers.userId, candidateIds),
            ),
          );
        recipientIds = members.map((m) => m.userId);
      } else {
        const participants = await this.db
          .select({ userId: schema.playbackPartyParticipants.userId })
          .from(schema.playbackPartyParticipants)
          .where(
            and(
              eq(schema.playbackPartyParticipants.partyId, payload.contextId),
              inArray(schema.playbackPartyParticipants.userId, candidateIds),
            ),
          );
        recipientIds = participants.map((p) => p.userId);
      }
    } else {
      recipientIds = candidateIds;
    }

    if (recipientIds.length === 0) return [];

    const actorName =
      typeof payload.actorDisplayName === "string" && payload.actorDisplayName
        ? payload.actorDisplayName
        : typeof payload.actorUsername === "string" && payload.actorUsername
          ? `@${payload.actorUsername}`
          : "Someone";

    const spoilerProtected = Boolean(payload.spoilerProtected);
    const title = spoilerProtected
      ? `${actorName} mentioned you in a spoiler-protected post in ${resolvedLabel}`
      : `${actorName} mentioned you in ${resolvedLabel}`;
    const body =
      !spoilerProtected &&
      typeof payload.excerpt === "string" &&
      payload.excerpt.trim()
        ? payload.excerpt.slice(0, 160).trim()
        : undefined;

    const href =
      typeof payload.href === "string" && payload.href.startsWith("/")
        ? payload.href
        : "/";

    const notifType =
      payload.contextType === "club"
        ? NOTIFICATION_TYPES.CLUB_MENTION
        : NOTIFICATION_TYPES.USER_MENTION;

    return [
      {
        recipient: { kind: "users", userIds: recipientIds },
        type: notifType,
        title,
        body,
        href,
        actorUserId: event.actorUserId,
        subjectType:
          typeof payload.subjectType === "string"
            ? payload.subjectType
            : payload.sourceType,
        subjectId:
          typeof payload.subjectId === "string"
            ? payload.subjectId
            : payload.sourceId,
        payload: {
          sourceType: payload.sourceType,
          sourceId: payload.sourceId,
          contextType: payload.contextType,
          contextId: payload.contextId,
          spoilerProtected,
          actorUsername:
            typeof payload.actorUsername === "string"
              ? payload.actorUsername
              : null,
        },
        dedupeKey: `mention:${payload.sourceType}:${payload.sourceId}`,
        excludeUserIds: event.actorUserId ? [event.actorUserId] : [],
      },
    ];
  }
}
