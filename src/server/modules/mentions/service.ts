import { and, asc, eq, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import { ForbiddenError, NotFoundError } from "../../../shared/errors.js";
import {
  parseMentionOccurrences,
  type MentionCandidate,
  type MentionContextType,
  type MentionSourceType,
  type ResolvedMention,
} from "../../../shared/mentions.js";
import { normalizeProfileCosmetics } from "../../../shared/profile-cosmetics.js";
import type { AuthUser } from "../authorization/service.js";
import type { ClubService } from "../clubs/service.js";
import type { ShelfService } from "../shelves/service.js";
import type { UserBlockService } from "../users/blocks-service.js";
import type { DomainEventBus } from "../notifications/events.js";

type DbExecutor = Pick<Database, "delete" | "insert" | "select" | "query">;

export interface PersistMentionsInput {
  authorUserId: string;
  authorDisplayName: string;
  authorDiscriminator?: string | null;
  authorProfileHandle?: string | null;
  sourceType: MentionSourceType;
  sourceId: string;
  contextType: MentionContextType;
  contextId: string;
  body: string;
  href: string;
  spoilerProtected?: boolean;
  contextLabel?: string | null;
  subjectType?: string;
  subjectId?: string;
}

export class MentionService {
  private domainEvents?: DomainEventBus;

  constructor(
    private readonly db: Database,
    private readonly clubs: ClubService,
    private readonly shelves: ShelfService,
    private readonly blocks: UserBlockService,
  ) {}

  setDomainEvents(events: DomainEventBus) {
    this.domainEvents = events;
  }

  private async ensureContextAccess(
    user: AuthUser,
    contextType: MentionContextType,
    contextId: string,
  ): Promise<void> {
    if (contextType === "club") {
      await this.clubs.requireView(user, contextId);
      const membership = await this.clubs.getMembership(contextId, user.id);
      if (!membership) throw new ForbiddenError("Club membership required");
      return;
    }
    if (contextType === "universe") {
      await this.shelves.requireView(user, contextId);
      return;
    }
    if (contextType === "playback_party") {
      const party = await this.db.query.playbackParties.findFirst({
        where: eq(schema.playbackParties.id, contextId),
      });
      if (!party) throw new NotFoundError("Playback party not found");
      if (party.clubId) {
        await this.clubs.requireView(user, party.clubId);
        const membership = await this.clubs.getMembership(
          party.clubId,
          user.id,
        );
        if (!membership) throw new ForbiddenError("Club membership required");
        return;
      }
      const participant =
        await this.db.query.playbackPartyParticipants.findFirst({
          where: and(
            eq(schema.playbackPartyParticipants.partyId, contextId),
            eq(schema.playbackPartyParticipants.userId, user.id),
          ),
        });
      if (!participant && party.hostUserId !== user.id) {
        throw new ForbiddenError("Playback party access required");
      }
      return;
    }
    if (contextType === "conversation") {
      const participant =
        await this.db.query.conversationParticipants.findFirst({
          where: and(
            eq(schema.conversationParticipants.conversationId, contextId),
            eq(schema.conversationParticipants.userId, user.id),
            eq(schema.conversationParticipants.membershipState, "active"),
          ),
        });
      if (!participant) {
        throw new ForbiddenError("Conversation participation required");
      }
      return;
    }
    throw new ForbiddenError("Unsupported mention context");
  }

  async searchCandidates(
    viewer: AuthUser,
    params: {
      contextType: MentionContextType;
      contextId: string;
      q: string;
      limit?: number;
    },
  ): Promise<MentionCandidate[]> {
    await this.ensureContextAccess(
      viewer,
      params.contextType,
      params.contextId,
    );

    const limit = Math.min(Math.max(params.limit ?? 8, 1), 10);
    const rawQuery = params.q.trim().replace(/^@+/, "").toLowerCase();
    const hashIdx = rawQuery.lastIndexOf("#");
    const namePart =
      hashIdx >= 0 ? rawQuery.slice(0, hashIdx).trim() : rawQuery;
    const discPart =
      hashIdx >= 0 && /^\d{1,4}$/.test(rawQuery.slice(hashIdx + 1).trim())
        ? rawQuery.slice(hashIdx + 1).trim()
        : null;
    const pattern = namePart ? `${namePart}%` : "%";
    const discPattern = discPart ? `${discPart}%` : null;
    const blockedIds = await this.blocks.getBlockedPartnerIds(viewer.id);

    const searchPredicate =
      namePart || discPattern
        ? and(
            namePart
              ? or(
                  ilike(schema.users.displayNameNormalized, pattern),
                  ilike(schema.users.displayName, pattern),
                  ilike(schema.users.profileHandle, pattern),
                )
              : undefined,
            discPattern
              ? ilike(schema.users.discriminator, discPattern)
              : undefined,
          )
        : undefined;

    const toCandidate = (r: {
      userId: string;
      displayName: string;
      discriminator: string;
      profileHandle: string;
      pronouns: string | null;
      avatarFileId: string | null;
      cosmetics: unknown;
    }): MentionCandidate => ({
      userId: r.userId,
      displayName: r.displayName,
      discriminator: r.discriminator,
      profileHandle: r.profileHandle,
      pronouns: r.pronouns,
      avatarUrl: r.avatarFileId
        ? `/api/v1/users/${encodeURIComponent(r.userId)}/avatar?v=${encodeURIComponent(r.avatarFileId)}`
        : null,
      cosmetics: normalizeProfileCosmetics(r.cosmetics),
    });

    if (params.contextType === "club") {
      const rows = await this.db
        .select({
          userId: schema.users.id,
          displayName: schema.users.displayName,
          discriminator: schema.users.discriminator,
          profileHandle: schema.users.profileHandle,
          pronouns: schema.userProfiles.pronouns,
          avatarFileId: schema.users.avatarFileId,
          cosmetics: schema.userProfiles.cosmetics,
        })
        .from(schema.clubMembers)
        .innerJoin(schema.users, eq(schema.users.id, schema.clubMembers.userId))
        .leftJoin(
          schema.userProfiles,
          eq(schema.userProfiles.userId, schema.users.id),
        )
        .where(
          and(
            eq(schema.clubMembers.clubId, params.contextId),
            isNull(schema.users.disabledAt),
            searchPredicate,
          ),
        )
        .orderBy(
          asc(schema.users.displayNameNormalized),
          asc(schema.users.discriminator),
        )
        .limit(limit + blockedIds.size);

      return rows
        .filter((r) => !blockedIds.has(r.userId))
        .slice(0, limit)
        .map(toCandidate);
    }

    if (params.contextType === "universe") {
      const rows = await this.db
        .select({
          userId: schema.users.id,
          displayName: schema.users.displayName,
          discriminator: schema.users.discriminator,
          profileHandle: schema.users.profileHandle,
          pronouns: schema.userProfiles.pronouns,
          avatarFileId: schema.users.avatarFileId,
          cosmetics: schema.userProfiles.cosmetics,
        })
        .from(schema.users)
        .leftJoin(
          schema.userProfiles,
          eq(schema.userProfiles.userId, schema.users.id),
        )
        .where(
          and(
            isNull(schema.users.disabledAt),
            ne(schema.users.profileVisibility, "private"),
            searchPredicate,
          ),
        )
        .orderBy(
          asc(schema.users.displayNameNormalized),
          asc(schema.users.discriminator),
        )
        .limit(limit + blockedIds.size);

      return rows
        .filter((r) => !blockedIds.has(r.userId))
        .slice(0, limit)
        .map(toCandidate);
    }

    if (params.contextType === "playback_party") {
      const party = await this.db.query.playbackParties.findFirst({
        where: eq(schema.playbackParties.id, params.contextId),
      });
      if (!party) return [];

      const rows = party.clubId
        ? await this.db
            .select({
              userId: schema.users.id,
              displayName: schema.users.displayName,
              discriminator: schema.users.discriminator,
              profileHandle: schema.users.profileHandle,
              pronouns: schema.userProfiles.pronouns,
              avatarFileId: schema.users.avatarFileId,
              cosmetics: schema.userProfiles.cosmetics,
            })
            .from(schema.clubMembers)
            .innerJoin(
              schema.users,
              eq(schema.users.id, schema.clubMembers.userId),
            )
            .leftJoin(
              schema.userProfiles,
              eq(schema.userProfiles.userId, schema.users.id),
            )
            .where(
              and(
                eq(schema.clubMembers.clubId, party.clubId),
                isNull(schema.users.disabledAt),
                searchPredicate,
              ),
            )
            .orderBy(
              asc(schema.users.displayNameNormalized),
              asc(schema.users.discriminator),
            )
            .limit(limit + blockedIds.size)
        : await this.db
            .select({
              userId: schema.users.id,
              displayName: schema.users.displayName,
              discriminator: schema.users.discriminator,
              profileHandle: schema.users.profileHandle,
              pronouns: schema.userProfiles.pronouns,
              avatarFileId: schema.users.avatarFileId,
              cosmetics: schema.userProfiles.cosmetics,
            })
            .from(schema.playbackPartyParticipants)
            .innerJoin(
              schema.users,
              eq(schema.users.id, schema.playbackPartyParticipants.userId),
            )
            .leftJoin(
              schema.userProfiles,
              eq(schema.userProfiles.userId, schema.users.id),
            )
            .where(
              and(
                eq(schema.playbackPartyParticipants.partyId, params.contextId),
                isNull(schema.users.disabledAt),
                searchPredicate,
              ),
            )
            .orderBy(
              asc(schema.users.displayNameNormalized),
              asc(schema.users.discriminator),
            )
            .limit(limit + blockedIds.size);

      return rows
        .filter((r) => !blockedIds.has(r.userId))
        .slice(0, limit)
        .map(toCandidate);
    }

    if (params.contextType === "conversation") {
      const rows = await this.db
        .select({
          userId: schema.users.id,
          displayName: schema.users.displayName,
          discriminator: schema.users.discriminator,
          profileHandle: schema.users.profileHandle,
          pronouns: schema.userProfiles.pronouns,
          avatarFileId: schema.users.avatarFileId,
          cosmetics: schema.userProfiles.cosmetics,
        })
        .from(schema.conversationParticipants)
        .innerJoin(
          schema.users,
          eq(schema.users.id, schema.conversationParticipants.userId),
        )
        .leftJoin(
          schema.userProfiles,
          eq(schema.userProfiles.userId, schema.users.id),
        )
        .where(
          and(
            eq(
              schema.conversationParticipants.conversationId,
              params.contextId,
            ),
            eq(schema.conversationParticipants.membershipState, "active"),
            isNull(schema.users.disabledAt),
            searchPredicate,
          ),
        )
        .orderBy(
          asc(schema.users.displayNameNormalized),
          asc(schema.users.discriminator),
        )
        .limit(limit + blockedIds.size);

      return rows
        .filter((r) => !blockedIds.has(r.userId))
        .slice(0, limit)
        .map(toCandidate);
    }

    return [];
  }

  async resolveAndPersist(
    executor: DbExecutor,
    input: PersistMentionsInput,
  ): Promise<{ mentions: ResolvedMention[]; notifyUserIds: string[] }> {
    await executor
      .delete(schema.userMentions)
      .where(
        and(
          eq(schema.userMentions.sourceType, input.sourceType),
          eq(schema.userMentions.sourceId, input.sourceId),
        ),
      );

    const parsed = parseMentionOccurrences(input.body);
    // Remote mentions remain plain text while federation is disabled.
    const localOccurrences = parsed.filter((o) => !o.remoteInstance);
    if (localOccurrences.length === 0) {
      return { mentions: [], notifyUserIds: [] };
    }

    const candidateUserIds = [
      ...new Set(localOccurrences.map((o) => o.mentionedUserId)),
    ];

    const userRows = await executor
      .select({
        userId: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        profileVisibility: schema.users.profileVisibility,
        cosmetics: schema.userProfiles.cosmetics,
      })
      .from(schema.users)
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          inArray(schema.users.id, candidateUserIds),
          isNull(schema.users.disabledAt),
        ),
      );

    if (userRows.length === 0) {
      return { mentions: [], notifyUserIds: [] };
    }

    const blockedIds = await this.blocks.getBlockedPartnerIds(
      input.authorUserId,
    );

    let eligibleUserIds: Set<string>;
    if (input.contextType === "club") {
      const members = await executor
        .select({ userId: schema.clubMembers.userId })
        .from(schema.clubMembers)
        .where(
          and(
            eq(schema.clubMembers.clubId, input.contextId),
            inArray(
              schema.clubMembers.userId,
              userRows.map((u) => u.userId),
            ),
          ),
        );
      eligibleUserIds = new Set(members.map((m) => m.userId));
    } else if (input.contextType === "universe") {
      eligibleUserIds = new Set(
        userRows
          .filter(
            (u) =>
              u.userId === input.authorUserId ||
              u.profileVisibility !== "private",
          )
          .map((u) => u.userId),
      );
    } else if (input.contextType === "playback_party") {
      const party = await executor.query.playbackParties.findFirst({
        where: eq(schema.playbackParties.id, input.contextId),
      });
      if (party?.clubId) {
        const members = await executor
          .select({ userId: schema.clubMembers.userId })
          .from(schema.clubMembers)
          .where(
            and(
              eq(schema.clubMembers.clubId, party.clubId),
              inArray(
                schema.clubMembers.userId,
                userRows.map((u) => u.userId),
              ),
            ),
          );
        eligibleUserIds = new Set(members.map((m) => m.userId));
      } else {
        const participants = await executor
          .select({ userId: schema.playbackPartyParticipants.userId })
          .from(schema.playbackPartyParticipants)
          .where(
            and(
              eq(schema.playbackPartyParticipants.partyId, input.contextId),
              inArray(
                schema.playbackPartyParticipants.userId,
                userRows.map((u) => u.userId),
              ),
            ),
          );
        eligibleUserIds = new Set(participants.map((p) => p.userId));
      }
    } else if (input.contextType === "conversation") {
      const participants = await executor
        .select({ userId: schema.conversationParticipants.userId })
        .from(schema.conversationParticipants)
        .where(
          and(
            eq(schema.conversationParticipants.conversationId, input.contextId),
            eq(schema.conversationParticipants.membershipState, "active"),
            inArray(
              schema.conversationParticipants.userId,
              userRows.map((u) => u.userId),
            ),
          ),
        );
      eligibleUserIds = new Set(participants.map((p) => p.userId));
    } else if (input.contextType === "journal") {
      // Strictly fail-closed for private or missing journal entries.
      const entryRows = await executor
        .select({
          userId: schema.journalEntries.userId,
          visibility: sql<string>`COALESCE((SELECT visibility FROM journal_entries WHERE id = ${input.sourceId}), 'private')`,
        })
        .from(schema.users)
        .where(eq(schema.users.id, input.authorUserId))
        .limit(1);
      const visibility = entryRows[0]?.visibility ?? "private";
      if (visibility === "private") {
        eligibleUserIds = new Set();
      } else if (visibility === "followers") {
        const followers = await executor
          .select({ followerUserId: schema.userFollows.followerUserId })
          .from(schema.userFollows)
          .where(
            and(
              eq(schema.userFollows.followedUserId, input.authorUserId),
              inArray(
                schema.userFollows.followerUserId,
                userRows.map((u) => u.userId),
              ),
            ),
          );
        eligibleUserIds = new Set(followers.map((f) => f.followerUserId));
      } else if (visibility === "app") {
        eligibleUserIds = new Set(
          userRows
            .filter(
              (u) =>
                u.userId === input.authorUserId ||
                u.profileVisibility !== "private",
            )
            .map((u) => u.userId),
        );
      } else {
        eligibleUserIds = new Set();
      }
    } else {
      // Fail closed for unknown mention contexts instead of exposing all users.
      eligibleUserIds = new Set();
    }

    const byUserId = new Map(
      userRows
        .filter(
          (u) => eligibleUserIds.has(u.userId) && !blockedIds.has(u.userId),
        )
        .map((u) => [u.userId.toLowerCase(), u]),
    );

    const toInsert: Array<{
      id: string;
      sourceType: string;
      sourceId: string;
      contextType: string;
      contextId: string;
      authorUserId: string;
      mentionedUserId: string;
      rawHandle: string;
      startOffset: number;
      endOffset: number;
      remoteInstance: string | null;
    }> = [];
    const mentions: ResolvedMention[] = [];
    const notifySet = new Set<string>();

    for (const occ of localOccurrences) {
      const target = byUserId.get(occ.mentionedUserId);
      if (!target) continue;
      const id = generateId();
      toInsert.push({
        id,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        contextType: input.contextType,
        contextId: input.contextId,
        authorUserId: input.authorUserId,
        mentionedUserId: target.userId,
        rawHandle: occ.rawHandle,
        startOffset: occ.startOffset,
        endOffset: occ.endOffset,
        remoteInstance: null,
      });
      mentions.push({
        id,
        userId: target.userId,
        displayName: target.displayName,
        discriminator: target.discriminator,
        profileHandle: target.profileHandle,
        avatarUrl: target.avatarFileId
          ? `/api/v1/users/${encodeURIComponent(target.userId)}/avatar?v=${encodeURIComponent(target.avatarFileId)}`
          : null,
        rawHandle: occ.rawHandle,
        startOffset: occ.startOffset,
        endOffset: occ.endOffset,
        cosmetics: normalizeProfileCosmetics(target.cosmetics),
        remoteInstance: null,
      });
      if (target.userId !== input.authorUserId) {
        notifySet.add(target.userId);
      }
    }

    if (toInsert.length > 0) {
      await executor.insert(schema.userMentions).values(toInsert);
    }

    return {
      mentions,
      notifyUserIds: [...notifySet],
    };
  }

  async emitMentionNotifications(
    input: PersistMentionsInput,
    notifyUserIds: string[],
  ): Promise<void> {
    if (!this.domainEvents || notifyUserIds.length === 0) return;
    await this.domainEvents.publish(
      "mention.created",
      {
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        contextType: input.contextType,
        contextId: input.contextId,
        mentionedUserIds: notifyUserIds,
        actorDisplayName: input.authorDisplayName,
        actorDiscriminator: input.authorDiscriminator ?? null,
        actorProfileHandle: input.authorProfileHandle ?? null,
        href: input.href,
        spoilerProtected: Boolean(input.spoilerProtected),
        contextLabel: input.contextLabel ?? null,
        subjectType: input.subjectType ?? input.sourceType,
        subjectId: input.subjectId ?? input.sourceId,
        excerpt: input.spoilerProtected ? null : input.body.slice(0, 160),
      },
      { actorUserId: input.authorUserId },
    );
  }

  async deleteForSource(
    executor: DbExecutor,
    sourceType: MentionSourceType,
    sourceId: string,
  ): Promise<void> {
    await executor
      .delete(schema.userMentions)
      .where(
        and(
          eq(schema.userMentions.sourceType, sourceType),
          eq(schema.userMentions.sourceId, sourceId),
        ),
      );
  }

  async loadForSources(
    sourceType: MentionSourceType,
    sourceIds: string[],
  ): Promise<Map<string, ResolvedMention[]>> {
    const map = new Map<string, ResolvedMention[]>();
    if (sourceIds.length === 0) return map;

    const rows = await this.db
      .select({
        id: schema.userMentions.id,
        sourceId: schema.userMentions.sourceId,
        userId: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        rawHandle: schema.userMentions.rawHandle,
        startOffset: schema.userMentions.startOffset,
        endOffset: schema.userMentions.endOffset,
        remoteInstance: schema.userMentions.remoteInstance,
        cosmetics: schema.userProfiles.cosmetics,
      })
      .from(schema.userMentions)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.userMentions.mentionedUserId),
      )
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          eq(schema.userMentions.sourceType, sourceType),
          inArray(schema.userMentions.sourceId, sourceIds),
          sql`${schema.users.disabledAt} IS NULL`,
        ),
      )
      .orderBy(asc(schema.userMentions.startOffset));

    for (const row of rows) {
      const list = map.get(row.sourceId) ?? [];
      list.push({
        id: row.id,
        userId: row.userId,
        displayName: row.displayName,
        discriminator: row.discriminator,
        profileHandle: row.profileHandle,
        avatarUrl: row.avatarFileId
          ? `/api/v1/users/${encodeURIComponent(row.userId)}/avatar?v=${encodeURIComponent(row.avatarFileId)}`
          : null,
        rawHandle: row.rawHandle,
        startOffset: row.startOffset,
        endOffset: row.endOffset,
        remoteInstance: row.remoteInstance,
        cosmetics: normalizeProfileCosmetics(row.cosmetics),
      });
      map.set(row.sourceId, list);
    }
    return map;
  }
}
