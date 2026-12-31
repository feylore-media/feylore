import { and, desc, eq, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { normalizeProfileCosmetics } from "../../../shared/profile-cosmetics.js";
import { userAvatarUrl } from "../../../shared/user-identity.js";
import {
  createDirectConversationSchema,
  createGroupConversationSchema,
  editMessageSchema,
  messagingPreferencesUpdateSchema,
  sendMessageSchema,
  type ConversationMessagePublic,
  type ConversationParticipantPublic,
  type ConversationParticipantRole,
  type ConversationMembershipState,
  type ConversationPollPublic,
  type ConversationSummaryPublic,
  type DmPolicy,
  type GroupInvitePolicy,
  type MessageReactionSummary,
  type MessagingPreferencesUpdate,
  type StructuredMessageObject,
} from "../../../shared/messaging.js";
import type { AuthUser } from "../authorization/service.js";
import type { UserBlockService } from "../users/blocks-service.js";
import type { SocialRelationshipService } from "../social/relationships.js";
import type { MentionService } from "../mentions/service.js";
import type { RealtimeHub } from "../realtime/hub.js";

function directPairKey(userA: string, userB: string): string {
  return userA < userB ? `${userA}:${userB}` : `${userB}:${userA}`;
}

export class MessagingService {
  private realtimeHub?: RealtimeHub;

  constructor(
    private readonly db: Database,
    private readonly blocks: UserBlockService,
    private readonly relationships: SocialRelationshipService,
    private readonly mentions: MentionService,
  ) {}

  setRealtimeHub(hub: RealtimeHub) {
    this.realtimeHub = hub;
  }

  private async emitConversationEvent(
    conversationId: string,
    eventType: string,
    targetUserIds: string[],
    meta?: Record<string, unknown>,
  ) {
    if (!this.realtimeHub || targetUserIds.length === 0) return;
    await this.realtimeHub.publishSignal({
      topic: "messaging",
      eventType,
      targetUserIds,
      entityId: conversationId,
      meta,
    });
  }

  async getPreferences(userId: string) {
    const row = await this.db.query.userMessagingPreferences.findFirst({
      where: eq(schema.userMessagingPreferences.userId, userId),
    });
    return {
      dmPolicy: (row?.dmPolicy ?? "followers") as DmPolicy,
      groupInvitePolicy: (row?.groupInvitePolicy ??
        "friends") as GroupInvitePolicy,
      readReceiptsEnabled: row?.readReceiptsEnabled ?? true,
      typingIndicatorsEnabled: row?.typingIndicatorsEnabled ?? true,
    };
  }

  async updatePreferences(userId: string, rawInput: unknown) {
    const input: MessagingPreferencesUpdate =
      messagingPreferencesUpdateSchema.parse(rawInput);
    const current = await this.getPreferences(userId);
    const next = {
      dmPolicy: input.dmPolicy ?? current.dmPolicy,
      groupInvitePolicy: input.groupInvitePolicy ?? current.groupInvitePolicy,
      readReceiptsEnabled:
        input.readReceiptsEnabled ?? current.readReceiptsEnabled,
      typingIndicatorsEnabled:
        input.typingIndicatorsEnabled ?? current.typingIndicatorsEnabled,
      updatedAt: new Date(),
    };
    await this.db
      .insert(schema.userMessagingPreferences)
      .values({ userId, ...next })
      .onConflictDoUpdate({
        target: schema.userMessagingPreferences.userId,
        set: next,
      });
    return this.getPreferences(userId);
  }

  private async resolveDirectEligibility(
    senderId: string,
    targetId: string,
  ): Promise<"active" | "pending_request"> {
    if (await this.blocks.isBlockedEitherWay(senderId, targetId)) {
      throw new ForbiddenError("Cannot message this user");
    }
    const prefs = await this.getPreferences(targetId);
    if (prefs.dmPolicy === "nobody") {
      throw new ForbiddenError("User does not accept direct messages");
    }
    if (prefs.dmPolicy === "anyone") return "active";

    const rel = await this.relationships.getRelationship(targetId, senderId);
    if (prefs.dmPolicy === "friends") {
      return rel.isFriend ? "active" : "pending_request";
    }
    // "followers": target follows sender OR sender is friend
    if (rel.isFollowing || rel.isFriend) return "active";
    return "pending_request";
  }

  private async resolveGroupInviteEligibility(
    inviterId: string,
    targetId: string,
  ): Promise<"active" | "pending_request"> {
    if (await this.blocks.isBlockedEitherWay(inviterId, targetId)) {
      throw new ForbiddenError("Cannot invite this user");
    }
    const prefs = await this.getPreferences(targetId);
    if (prefs.groupInvitePolicy === "nobody") {
      throw new ForbiddenError("User does not accept group invitations");
    }
    const rel = await this.relationships.getRelationship(targetId, inviterId);
    if (prefs.groupInvitePolicy === "friends" && rel.isFriend) {
      return "active";
    }
    if (prefs.groupInvitePolicy === "followers" && rel.isFollowing) {
      return "active";
    }
    return "pending_request";
  }

  async createOrOpenDirectConversation(
    viewer: AuthUser,
    rawInput: unknown,
  ): Promise<ConversationSummaryPublic> {
    const { targetUserId } = createDirectConversationSchema.parse(rawInput);
    if (targetUserId === viewer.id) {
      throw new ValidationError("Cannot start a direct conversation with self");
    }
    const target = await this.db.query.users.findFirst({
      where: eq(schema.users.id, targetUserId),
    });
    if (!target || target.disabledAt) {
      throw new NotFoundError("User not found");
    }

    const pairKey = directPairKey(viewer.id, targetUserId);
    const existing = await this.db.query.conversations.findFirst({
      where: eq(schema.conversations.directPairKey, pairKey),
    });

    if (existing) {
      if (await this.blocks.isBlockedEitherWay(viewer.id, targetUserId)) {
        throw new ForbiddenError("Cannot message this user");
      }
      await this.db
        .update(schema.conversationParticipants)
        .set({ archivedAt: null, membershipState: "active" })
        .where(
          and(
            eq(schema.conversationParticipants.conversationId, existing.id),
            eq(schema.conversationParticipants.userId, viewer.id),
          ),
        );
      return this.getConversationSummary(viewer.id, existing.id);
    }

    const targetState = await this.resolveDirectEligibility(
      viewer.id,
      targetUserId,
    );
    const id = generateId();
    const now = new Date();

    await this.db.transaction(async (tx) => {
      await tx.insert(schema.conversations).values({
        id,
        kind: "direct",
        directPairKey: pairKey,
        title: null,
        createdByUserId: viewer.id,
        ownerUserId: null,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(schema.conversationParticipants).values([
        {
          conversationId: id,
          userId: viewer.id,
          role: "member",
          membershipState: "active",
          historyVisibleFrom: now,
          joinedAt: now,
        },
        {
          conversationId: id,
          userId: targetUserId,
          role: "member",
          membershipState: targetState,
          historyVisibleFrom: now,
          joinedAt: now,
        },
      ]);
    });

    await this.emitConversationEvent(id, "conversation.created", [
      viewer.id,
      targetUserId,
    ]);
    return this.getConversationSummary(viewer.id, id);
  }

  async createGroupConversation(
    viewer: AuthUser,
    rawInput: unknown,
  ): Promise<ConversationSummaryPublic> {
    const input = createGroupConversationSchema.parse(rawInput);
    const uniqueTargets = [
      ...new Set(input.participantUserIds.filter((id) => id !== viewer.id)),
    ];
    if (uniqueTargets.length === 0) {
      throw new ValidationError("At least one other participant is required");
    }

    const targetUsers = await this.db
      .select({ id: schema.users.id, disabledAt: schema.users.disabledAt })
      .from(schema.users)
      .where(inArray(schema.users.id, uniqueTargets));
    const activeTargetIds = targetUsers
      .filter((u) => !u.disabledAt)
      .map((u) => u.id);
    if (activeTargetIds.length !== uniqueTargets.length) {
      throw new NotFoundError("One or more participants were not found");
    }

    const states = new Map<string, "active" | "pending_request">();
    for (const tid of activeTargetIds) {
      states.set(tid, await this.resolveGroupInviteEligibility(viewer.id, tid));
    }

    const id = generateId();
    const now = new Date();

    await this.db.transaction(async (tx) => {
      await tx.insert(schema.conversations).values({
        id,
        kind: "group",
        directPairKey: null,
        title: input.title,
        createdByUserId: viewer.id,
        ownerUserId: viewer.id,
        createdAt: now,
        updatedAt: now,
      });
      await tx.insert(schema.conversationParticipants).values([
        {
          conversationId: id,
          userId: viewer.id,
          role: "owner",
          membershipState: "active",
          historyVisibleFrom: now,
          joinedAt: now,
        },
        ...activeTargetIds.map((uid) => ({
          conversationId: id,
          userId: uid,
          role: "member" as const,
          membershipState: states.get(uid) ?? ("pending_request" as const),
          historyVisibleFrom: now,
          joinedAt: now,
        })),
      ]);
    });

    await this.emitConversationEvent(id, "conversation.created", [
      viewer.id,
      ...activeTargetIds,
    ]);
    return this.getConversationSummary(viewer.id, id);
  }

  async requireParticipant(
    userId: string,
    conversationId: string,
    options?: { allowPending?: boolean },
  ) {
    const conv = await this.db.query.conversations.findFirst({
      where: eq(schema.conversations.id, conversationId),
    });
    if (!conv) throw new NotFoundError("Conversation not found");

    const part = await this.db.query.conversationParticipants.findFirst({
      where: and(
        eq(schema.conversationParticipants.conversationId, conversationId),
        eq(schema.conversationParticipants.userId, userId),
      ),
    });
    if (!part) throw new ForbiddenError("Not a conversation participant");
    if (part.membershipState === "removed" || part.membershipState === "left") {
      throw new ForbiddenError("Not an active conversation participant");
    }
    if (part.membershipState === "pending_request" && !options?.allowPending) {
      throw new ForbiddenError("Accept the message request first");
    }
    return { conv, part };
  }

  async respondToRequest(
    viewer: AuthUser,
    conversationId: string,
    accept: boolean,
  ): Promise<ConversationSummaryPublic | null> {
    const { part } = await this.requireParticipant(viewer.id, conversationId, {
      allowPending: true,
    });
    if (part.membershipState !== "pending_request") {
      return this.getConversationSummary(viewer.id, conversationId);
    }

    const now = new Date();
    if (accept) {
      await this.db
        .update(schema.conversationParticipants)
        .set({
          membershipState: "active",
          joinedAt: now,
        })
        .where(
          and(
            eq(schema.conversationParticipants.conversationId, conversationId),
            eq(schema.conversationParticipants.userId, viewer.id),
          ),
        );
      return this.getConversationSummary(viewer.id, conversationId);
    } else {
      await this.db
        .update(schema.conversationParticipants)
        .set({ membershipState: "left" })
        .where(
          and(
            eq(schema.conversationParticipants.conversationId, conversationId),
            eq(schema.conversationParticipants.userId, viewer.id),
          ),
        );
      return null;
    }
  }

  async addParticipants(
    viewer: AuthUser,
    conversationId: string,
    userIds: string[],
  ) {
    const { conv, part } = await this.requireParticipant(
      viewer.id,
      conversationId,
    );
    if (conv.kind !== "group") {
      throw new ValidationError("Cannot add participants to a direct chat");
    }
    if (part.role !== "owner" && part.role !== "admin") {
      throw new ForbiddenError("Only group owners or admins can add members");
    }

    const unique = [...new Set(userIds.filter((id) => id !== viewer.id))];
    const now = new Date();
    for (const uid of unique) {
      const target = await this.db.query.users.findFirst({
        where: eq(schema.users.id, uid),
      });
      if (!target || target.disabledAt) continue;
      const state = await this.resolveGroupInviteEligibility(viewer.id, uid);
      await this.db
        .insert(schema.conversationParticipants)
        .values({
          conversationId,
          userId: uid,
          role: "member",
          membershipState: state,
          historyVisibleFrom: now,
          joinedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            schema.conversationParticipants.conversationId,
            schema.conversationParticipants.userId,
          ],
          set: {
            membershipState: state,
            historyVisibleFrom: now,
            joinedAt: now,
          },
        });
    }
    return this.getConversationSummary(viewer.id, conversationId);
  }

  async removeParticipant(
    viewer: AuthUser,
    conversationId: string,
    targetUserId: string,
  ) {
    const { conv, part } = await this.requireParticipant(
      viewer.id,
      conversationId,
    );
    if (conv.kind !== "group") {
      throw new ValidationError("Cannot remove participants from direct chat");
    }
    if (targetUserId === conv.ownerUserId) {
      throw new ForbiddenError("Transfer ownership before removing the owner");
    }
    if (part.role !== "owner" && part.role !== "admin") {
      throw new ForbiddenError("Moderator role required");
    }
    await this.db
      .update(schema.conversationParticipants)
      .set({ membershipState: "removed" })
      .where(
        and(
          eq(schema.conversationParticipants.conversationId, conversationId),
          eq(schema.conversationParticipants.userId, targetUserId),
        ),
      );
  }

  async leaveConversation(viewer: AuthUser, conversationId: string) {
    const { conv } = await this.requireParticipant(viewer.id, conversationId, {
      allowPending: true,
    });
    if (conv.kind === "direct") {
      await this.db
        .update(schema.conversationParticipants)
        .set({ archivedAt: new Date() })
        .where(
          and(
            eq(schema.conversationParticipants.conversationId, conversationId),
            eq(schema.conversationParticipants.userId, viewer.id),
          ),
        );
      return;
    }
    if (conv.ownerUserId === viewer.id) {
      throw new ValidationError(
        "Transfer group ownership before leaving the conversation",
      );
    }
    await this.db
      .update(schema.conversationParticipants)
      .set({ membershipState: "left" })
      .where(
        and(
          eq(schema.conversationParticipants.conversationId, conversationId),
          eq(schema.conversationParticipants.userId, viewer.id),
        ),
      );
  }

  async transferOwnership(
    viewer: AuthUser,
    conversationId: string,
    newOwnerUserId: string,
  ) {
    const { conv } = await this.requireParticipant(viewer.id, conversationId);
    if (conv.kind !== "group" || conv.ownerUserId !== viewer.id) {
      throw new ForbiddenError("Only the group owner can transfer ownership");
    }
    if (newOwnerUserId === viewer.id) return;
    await this.requireParticipant(newOwnerUserId, conversationId);

    await this.db.transaction(async (tx) => {
      await tx
        .update(schema.conversations)
        .set({ ownerUserId: newOwnerUserId, updatedAt: new Date() })
        .where(eq(schema.conversations.id, conversationId));
      await tx
        .update(schema.conversationParticipants)
        .set({ role: "member" })
        .where(
          and(
            eq(schema.conversationParticipants.conversationId, conversationId),
            eq(schema.conversationParticipants.userId, viewer.id),
          ),
        );
      await tx
        .update(schema.conversationParticipants)
        .set({ role: "owner" })
        .where(
          and(
            eq(schema.conversationParticipants.conversationId, conversationId),
            eq(schema.conversationParticipants.userId, newOwnerUserId),
          ),
        );
    });
  }

  async listConversations(
    viewerUserId: string,
    options?: { includeArchived?: boolean; requestsOnly?: boolean },
  ): Promise<ConversationSummaryPublic[]> {
    const partRows = await this.db
      .select({
        conversationId: schema.conversationParticipants.conversationId,
      })
      .from(schema.conversationParticipants)
      .where(
        and(
          eq(schema.conversationParticipants.userId, viewerUserId),
          options?.requestsOnly
            ? eq(
                schema.conversationParticipants.membershipState,
                "pending_request",
              )
            : eq(schema.conversationParticipants.membershipState, "active"),
          options?.includeArchived
            ? undefined
            : isNull(schema.conversationParticipants.archivedAt),
        ),
      );

    if (partRows.length === 0) return [];
    const convIds = partRows.map((p) => p.conversationId);
    const summaries = await Promise.all(
      convIds.map((cid) => this.getConversationSummary(viewerUserId, cid)),
    );
    return summaries.sort((a, b) => {
      const ta = a.lastMessageAt ? Date.parse(a.lastMessageAt) : 0;
      const tb = b.lastMessageAt ? Date.parse(b.lastMessageAt) : 0;
      return tb - ta;
    });
  }

  async getConversationSummary(
    viewerUserId: string,
    conversationId: string,
  ): Promise<ConversationSummaryPublic> {
    const { conv, part } = await this.requireParticipant(
      viewerUserId,
      conversationId,
      { allowPending: true },
    );

    const participantRows = await this.db
      .select({
        userId: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        cosmetics: schema.userProfiles.cosmetics,
        role: schema.conversationParticipants.role,
        membershipState: schema.conversationParticipants.membershipState,
        lastReadMessageId: schema.conversationParticipants.lastReadMessageId,
        lastReadAt: schema.conversationParticipants.lastReadAt,
        joinedAt: schema.conversationParticipants.joinedAt,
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
        eq(schema.conversationParticipants.conversationId, conversationId),
      );

    const unreadRow = await this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(schema.conversationMessages)
      .where(
        and(
          eq(schema.conversationMessages.conversationId, conversationId),
          isNull(schema.conversationMessages.deletedAt),
          ne(schema.conversationMessages.senderUserId, viewerUserId),
          part.lastReadAt
            ? gt(schema.conversationMessages.createdAt, part.lastReadAt)
            : gt(
                schema.conversationMessages.createdAt,
                part.historyVisibleFrom,
              ),
        ),
      );

    const participants: ConversationParticipantPublic[] = participantRows.map(
      (r) => ({
        userId: r.userId,
        displayName: r.displayName,
        discriminator: r.discriminator,
        profileHandle: r.profileHandle,
        avatarUrl: r.avatarFileId
          ? userAvatarUrl(r.userId, r.avatarFileId)
          : null,
        cosmetics: normalizeProfileCosmetics(r.cosmetics),
        role: r.role as ConversationParticipantRole,
        membershipState: r.membershipState as ConversationMembershipState,
        lastReadMessageId: r.lastReadMessageId,
        lastReadAt: r.lastReadAt?.toISOString() ?? null,
        joinedAt: r.joinedAt.toISOString(),
      }),
    );

    return {
      id: conv.id,
      kind: conv.kind as ConversationSummaryPublic["kind"],
      title: conv.title,
      ownerUserId: conv.ownerUserId,
      viewerRole: part.role as ConversationParticipantRole,
      viewerMembershipState:
        part.membershipState as ConversationMembershipState,
      unreadCount: unreadRow[0]?.count ?? 0,
      mutedUntil: part.mutedUntil?.toISOString() ?? null,
      archivedAt: part.archivedAt?.toISOString() ?? null,
      lastMessageAt: conv.lastMessageAt?.toISOString() ?? null,
      lastMessagePreview: conv.lastMessagePreview,
      participants,
      createdAt: conv.createdAt.toISOString(),
    };
  }

  async sendMessage(
    viewer: AuthUser,
    conversationId: string,
    rawInput: unknown,
  ): Promise<ConversationMessagePublic> {
    const input = sendMessageSchema.parse(rawInput);
    const { conv } = await this.requireParticipant(viewer.id, conversationId);

    const activeParticipants = await this.db
      .select({ userId: schema.conversationParticipants.userId })
      .from(schema.conversationParticipants)
      .where(
        and(
          eq(schema.conversationParticipants.conversationId, conversationId),
          eq(schema.conversationParticipants.membershipState, "active"),
        ),
      );

    if (conv.kind === "direct") {
      const otherId = activeParticipants.find(
        (p) => p.userId !== viewer.id,
      )?.userId;
      if (
        otherId &&
        (await this.blocks.isBlockedEitherWay(viewer.id, otherId))
      ) {
        throw new ForbiddenError("Cannot send message to blocked user");
      }
    }

    if (input.replyToMessageId) {
      const parent = await this.db.query.conversationMessages.findFirst({
        where: and(
          eq(schema.conversationMessages.id, input.replyToMessageId),
          eq(schema.conversationMessages.conversationId, conversationId),
        ),
      });
      if (!parent) throw new NotFoundError("Reply target message not found");
    }

    const messageId = generateId();
    const pollId = input.poll ? generateId() : null;
    const now = new Date();
    const previewText = input.spoilerProtected
      ? "Spoiler message"
      : input.poll
        ? `Poll: ${input.poll.question}`
        : input.body.trim().slice(0, 120) ||
          input.structuredObject?.title ||
          "Shared item";

    const mentionInput = {
      authorUserId: viewer.id,
      authorDisplayName: viewer.displayName,
      authorDiscriminator: viewer.discriminator,
      authorProfileHandle: viewer.profileHandle,
      sourceType: "conversation_message" as const,
      sourceId: messageId,
      contextType: "conversation" as const,
      contextId: conversationId,
      body: input.body,
      href: `/social/messages/${conversationId}`,
      spoilerProtected: input.spoilerProtected,
      contextLabel: conv.title ?? "Direct message",
    };

    let notifyUserIds: string[] = [];

    await this.db.transaction(async (tx) => {
      await tx.insert(schema.conversationMessages).values({
        id: messageId,
        conversationId,
        senderUserId: viewer.id,
        replyToMessageId: input.replyToMessageId ?? null,
        body: input.body,
        spoilerProtected: input.spoilerProtected,
        structuredObjectJson: input.structuredObject ?? null,
        originKind: "local",
        originRefJson: null,
        createdAt: now,
      });

      if (input.poll && pollId) {
        const closesAt = input.poll.closesInMinutes
          ? new Date(now.getTime() + input.poll.closesInMinutes * 60_000)
          : null;
        await tx.insert(schema.conversationPolls).values({
          id: pollId,
          conversationId,
          messageId,
          question: input.poll.question,
          optionsJson: input.poll.options,
          allowsMultiple: input.poll.allowsMultiple,
          closesAt,
          createdByUserId: viewer.id,
          createdAt: now,
        });
      }

      await tx
        .update(schema.conversations)
        .set({
          lastMessageAt: now,
          lastMessagePreview: previewText,
          updatedAt: now,
        })
        .where(eq(schema.conversations.id, conversationId));

      await tx
        .update(schema.conversationParticipants)
        .set({
          lastReadMessageId: messageId,
          lastReadAt: now,
        })
        .where(
          and(
            eq(schema.conversationParticipants.conversationId, conversationId),
            eq(schema.conversationParticipants.userId, viewer.id),
          ),
        );

      const resolved = await this.mentions.resolveAndPersist(tx, mentionInput);
      notifyUserIds = resolved.notifyUserIds;
    });

    await this.mentions.emitMentionNotifications(mentionInput, notifyUserIds);

    const targetIds = activeParticipants.map((p) => p.userId);
    await this.emitConversationEvent(
      conversationId,
      "message.created",
      targetIds,
      { messageId },
    );

    const [created] = await this.loadMessagesByIds(viewer.id, [messageId]);
    if (!created) throw new NotFoundError("Created message not found");
    return created;
  }

  async listMessages(
    viewerUserId: string,
    conversationId: string,
    options?: { before?: string; after?: string; limit?: number },
  ): Promise<ConversationMessagePublic[]> {
    const { part } = await this.requireParticipant(
      viewerUserId,
      conversationId,
    );
    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);

    const conditions = [
      eq(schema.conversationMessages.conversationId, conversationId),
      sql`${schema.conversationMessages.createdAt} >= ${part.historyVisibleFrom}`,
    ];
    if (options?.before) {
      conditions.push(
        lt(schema.conversationMessages.createdAt, new Date(options.before)),
      );
    }
    if (options?.after) {
      conditions.push(
        gt(schema.conversationMessages.createdAt, new Date(options.after)),
      );
    }

    const rows = await this.db
      .select({ id: schema.conversationMessages.id })
      .from(schema.conversationMessages)
      .where(and(...conditions))
      .orderBy(
        desc(schema.conversationMessages.createdAt),
        desc(schema.conversationMessages.id),
      )
      .limit(limit);

    const orderedIds = [...rows].reverse().map((r) => r.id);
    return this.loadMessagesByIds(viewerUserId, orderedIds);
  }

  async searchMessages(
    viewerUserId: string,
    conversationId: string,
    query: string,
    limit = 25,
  ): Promise<ConversationMessagePublic[]> {
    const { part } = await this.requireParticipant(
      viewerUserId,
      conversationId,
    );
    const trimmed = query.trim();
    if (!trimmed) return [];
    const bounded = Math.min(Math.max(limit, 1), 50);

    const rows = await this.db
      .select({ id: schema.conversationMessages.id })
      .from(schema.conversationMessages)
      .where(
        and(
          eq(schema.conversationMessages.conversationId, conversationId),
          isNull(schema.conversationMessages.deletedAt),
          sql`${schema.conversationMessages.createdAt} >= ${part.historyVisibleFrom}`,
          sql`to_tsvector('simple', ${schema.conversationMessages.body}) @@ plainto_tsquery('simple', ${trimmed})`,
        ),
      )
      .orderBy(desc(schema.conversationMessages.createdAt))
      .limit(bounded);

    return this.loadMessagesByIds(
      viewerUserId,
      rows.map((r) => r.id),
    );
  }

  async editMessage(
    viewer: AuthUser,
    conversationId: string,
    messageId: string,
    rawInput: unknown,
  ): Promise<ConversationMessagePublic> {
    await this.requireParticipant(viewer.id, conversationId);
    const input = editMessageSchema.parse(rawInput);

    const existing = await this.db.query.conversationMessages.findFirst({
      where: and(
        eq(schema.conversationMessages.id, messageId),
        eq(schema.conversationMessages.conversationId, conversationId),
      ),
    });
    if (!existing || existing.deletedAt) {
      throw new NotFoundError("Message not found");
    }
    if (existing.senderUserId !== viewer.id) {
      throw new ForbiddenError("You can only edit your own messages");
    }

    await this.db
      .update(schema.conversationMessages)
      .set({
        body: input.body,
        ...(input.spoilerProtected !== undefined
          ? { spoilerProtected: input.spoilerProtected }
          : {}),
        editedAt: new Date(),
      })
      .where(eq(schema.conversationMessages.id, messageId));

    const [updated] = await this.loadMessagesByIds(viewer.id, [messageId]);
    if (!updated) throw new NotFoundError("Message not found");
    return updated;
  }

  async deleteMessage(
    viewer: AuthUser,
    conversationId: string,
    messageId: string,
  ): Promise<void> {
    const { part } = await this.requireParticipant(viewer.id, conversationId);
    const existing = await this.db.query.conversationMessages.findFirst({
      where: and(
        eq(schema.conversationMessages.id, messageId),
        eq(schema.conversationMessages.conversationId, conversationId),
      ),
    });
    if (!existing) throw new NotFoundError("Message not found");
    const canDelete =
      existing.senderUserId === viewer.id ||
      part.role === "owner" ||
      part.role === "admin";
    if (!canDelete) {
      throw new ForbiddenError("Cannot delete this message");
    }
    await this.db
      .update(schema.conversationMessages)
      .set({ body: "", deletedAt: new Date() })
      .where(eq(schema.conversationMessages.id, messageId));
  }

  async togglePin(
    viewer: AuthUser,
    conversationId: string,
    messageId: string,
  ): Promise<{ pinned: boolean }> {
    const { part } = await this.requireParticipant(viewer.id, conversationId);
    if (part.role !== "owner" && part.role !== "admin") {
      // Allow both DM participants to pin in 1:1 conversations
      const conv = await this.db.query.conversations.findFirst({
        where: eq(schema.conversations.id, conversationId),
      });
      if (conv?.kind !== "direct") {
        throw new ForbiddenError("Only group admins or owners can pin");
      }
    }
    const msg = await this.db.query.conversationMessages.findFirst({
      where: and(
        eq(schema.conversationMessages.id, messageId),
        eq(schema.conversationMessages.conversationId, conversationId),
      ),
    });
    if (!msg || msg.deletedAt) throw new NotFoundError("Message not found");

    const nextPinned = !msg.pinnedAt;
    await this.db
      .update(schema.conversationMessages)
      .set({
        pinnedAt: nextPinned ? new Date() : null,
        pinnedByUserId: nextPinned ? viewer.id : null,
      })
      .where(eq(schema.conversationMessages.id, messageId));
    return { pinned: nextPinned };
  }

  async toggleReaction(
    viewer: AuthUser,
    conversationId: string,
    messageId: string,
    emoji: string,
  ): Promise<{ reacted: boolean }> {
    await this.requireParticipant(viewer.id, conversationId);
    const trimmed = emoji.trim();
    if (!trimmed || trimmed.length > 16) {
      throw new ValidationError("Invalid emoji");
    }
    const msg = await this.db.query.conversationMessages.findFirst({
      where: and(
        eq(schema.conversationMessages.id, messageId),
        eq(schema.conversationMessages.conversationId, conversationId),
      ),
    });
    if (!msg || msg.deletedAt) throw new NotFoundError("Message not found");

    const existing = await this.db.query.conversationMessageReactions.findFirst(
      {
        where: and(
          eq(schema.conversationMessageReactions.messageId, messageId),
          eq(schema.conversationMessageReactions.userId, viewer.id),
          eq(schema.conversationMessageReactions.emoji, trimmed),
        ),
      },
    );
    if (existing) {
      await this.db
        .delete(schema.conversationMessageReactions)
        .where(
          and(
            eq(schema.conversationMessageReactions.messageId, messageId),
            eq(schema.conversationMessageReactions.userId, viewer.id),
            eq(schema.conversationMessageReactions.emoji, trimmed),
          ),
        );
      return { reacted: false };
    }
    await this.db
      .insert(schema.conversationMessageReactions)
      .values({ messageId, userId: viewer.id, emoji: trimmed })
      .onConflictDoNothing();
    return { reacted: true };
  }

  async votePoll(
    viewer: AuthUser,
    conversationId: string,
    pollId: string,
    optionIndex: number,
  ): Promise<ConversationPollPublic> {
    await this.requireParticipant(viewer.id, conversationId);
    const poll = await this.db.query.conversationPolls.findFirst({
      where: and(
        eq(schema.conversationPolls.id, pollId),
        eq(schema.conversationPolls.conversationId, conversationId),
      ),
    });
    if (!poll) throw new NotFoundError("Poll not found");
    if (poll.closedAt || (poll.closesAt && poll.closesAt < new Date())) {
      throw new ConflictError("Poll is closed");
    }
    if (optionIndex < 0 || optionIndex >= poll.optionsJson.length) {
      throw new ValidationError("Invalid poll option");
    }

    await this.db.transaction(async (tx) => {
      if (!poll.allowsMultiple) {
        await tx
          .delete(schema.conversationPollVotes)
          .where(
            and(
              eq(schema.conversationPollVotes.pollId, pollId),
              eq(schema.conversationPollVotes.userId, viewer.id),
            ),
          );
      }
      await tx
        .insert(schema.conversationPollVotes)
        .values({ pollId, userId: viewer.id, optionIndex })
        .onConflictDoNothing();
    });

    const map = await this.loadPollsForMessages(viewer.id, [poll.messageId]);
    const updated = map.get(poll.messageId);
    if (!updated) throw new NotFoundError("Poll not found");
    return updated;
  }

  async markRead(
    viewerUserId: string,
    conversationId: string,
    messageId: string,
  ): Promise<void> {
    await this.requireParticipant(viewerUserId, conversationId);
    const prefs = await this.getPreferences(viewerUserId);
    await this.db
      .update(schema.conversationParticipants)
      .set({
        lastReadMessageId: prefs.readReceiptsEnabled ? messageId : null,
        lastReadAt: new Date(),
      })
      .where(
        and(
          eq(schema.conversationParticipants.conversationId, conversationId),
          eq(schema.conversationParticipants.userId, viewerUserId),
        ),
      );
  }

  async setMuted(
    viewerUserId: string,
    conversationId: string,
    mutedUntil: Date | null,
  ) {
    await this.requireParticipant(viewerUserId, conversationId);
    await this.db
      .update(schema.conversationParticipants)
      .set({ mutedUntil })
      .where(
        and(
          eq(schema.conversationParticipants.conversationId, conversationId),
          eq(schema.conversationParticipants.userId, viewerUserId),
        ),
      );
  }

  async setArchived(
    viewerUserId: string,
    conversationId: string,
    archived: boolean,
  ) {
    await this.requireParticipant(viewerUserId, conversationId);
    await this.db
      .update(schema.conversationParticipants)
      .set({ archivedAt: archived ? new Date() : null })
      .where(
        and(
          eq(schema.conversationParticipants.conversationId, conversationId),
          eq(schema.conversationParticipants.userId, viewerUserId),
        ),
      );
  }

  async sendTypingIndicator(
    viewerUserId: string,
    conversationId: string,
  ): Promise<void> {
    await this.requireParticipant(viewerUserId, conversationId);
    const prefs = await this.getPreferences(viewerUserId);
    if (!prefs.typingIndicatorsEnabled) return;
    const active = await this.db
      .select({ userId: schema.conversationParticipants.userId })
      .from(schema.conversationParticipants)
      .where(
        and(
          eq(schema.conversationParticipants.conversationId, conversationId),
          eq(schema.conversationParticipants.membershipState, "active"),
        ),
      );
    const targets = active
      .map((p) => p.userId)
      .filter((id) => id !== viewerUserId);
    await this.emitConversationEvent(conversationId, "typing", targets, {
      userId: viewerUserId,
    });
  }

  private async loadPollsForMessages(
    viewerUserId: string,
    messageIds: string[],
  ): Promise<Map<string, ConversationPollPublic>> {
    const map = new Map<string, ConversationPollPublic>();
    if (messageIds.length === 0) return map;

    const polls = await this.db
      .select()
      .from(schema.conversationPolls)
      .where(inArray(schema.conversationPolls.messageId, messageIds));
    if (polls.length === 0) return map;

    const votes = await this.db
      .select()
      .from(schema.conversationPollVotes)
      .where(
        inArray(
          schema.conversationPollVotes.pollId,
          polls.map((p) => p.id),
        ),
      );

    for (const poll of polls) {
      const pollVotes = votes.filter((v) => v.pollId === poll.id);
      map.set(poll.messageId, {
        id: poll.id,
        question: poll.question,
        options: poll.optionsJson.map((label, index) => ({
          index,
          label,
          votes: pollVotes.filter((v) => v.optionIndex === index).length,
          viewerVoted: pollVotes.some(
            (v) => v.optionIndex === index && v.userId === viewerUserId,
          ),
        })),
        allowsMultiple: poll.allowsMultiple,
        closesAt: poll.closesAt?.toISOString() ?? null,
        closedAt: poll.closedAt?.toISOString() ?? null,
      });
    }
    return map;
  }

  private async loadMessagesByIds(
    viewerUserId: string,
    messageIds: string[],
  ): Promise<ConversationMessagePublic[]> {
    if (messageIds.length === 0) return [];
    const blockedIds = await this.blocks.getBlockedPartnerIds(viewerUserId);

    const rows = await this.db
      .select({
        msg: schema.conversationMessages,
        senderDisplayName: schema.users.displayName,
        senderDiscriminator: schema.users.discriminator,
        senderProfileHandle: schema.users.profileHandle,
        senderAvatarFileId: schema.users.avatarFileId,
        senderCosmetics: schema.userProfiles.cosmetics,
      })
      .from(schema.conversationMessages)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.conversationMessages.senderUserId),
      )
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(inArray(schema.conversationMessages.id, messageIds));

    const [mentionMap, pollMap, reactionRows] = await Promise.all([
      this.mentions.loadForSources("conversation_message", messageIds),
      this.loadPollsForMessages(viewerUserId, messageIds),
      this.db
        .select()
        .from(schema.conversationMessageReactions)
        .where(
          inArray(schema.conversationMessageReactions.messageId, messageIds),
        ),
    ]);

    const byId = new Map(rows.map((r) => [r.msg.id, r]));
    return messageIds
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .map((r) => {
        const isBlocked = blockedIds.has(r.msg.senderUserId);
        const isDeleted = Boolean(r.msg.deletedAt);
        const msgReacts = reactionRows.filter(
          (rx) => rx.messageId === r.msg.id,
        );
        const grouped = new Map<
          string,
          { count: number; viewerReacted: boolean }
        >();
        for (const rx of msgReacts) {
          const entry = grouped.get(rx.emoji) ?? {
            count: 0,
            viewerReacted: false,
          };
          entry.count += 1;
          if (rx.userId === viewerUserId) entry.viewerReacted = true;
          grouped.set(rx.emoji, entry);
        }
        const reactions: MessageReactionSummary[] = [...grouped.entries()].map(
          ([emoji, data]) => ({ emoji, ...data }),
        );

        return {
          id: r.msg.id,
          conversationId: r.msg.conversationId,
          senderUserId: r.msg.senderUserId,
          senderDisplayName: r.senderDisplayName,
          senderDiscriminator: r.senderDiscriminator,
          senderProfileHandle: r.senderProfileHandle,
          senderAvatarUrl: r.senderAvatarFileId
            ? userAvatarUrl(r.msg.senderUserId, r.senderAvatarFileId)
            : null,
          senderCosmetics: normalizeProfileCosmetics(r.senderCosmetics),
          replyToMessageId: r.msg.replyToMessageId,
          body: isDeleted || isBlocked ? "" : r.msg.body,
          spoilerProtected: r.msg.spoilerProtected,
          blockedByViewer: isBlocked,
          structuredObject:
            isDeleted || isBlocked
              ? null
              : ((r.msg
                  .structuredObjectJson as StructuredMessageObject | null) ??
                null),
          poll: isDeleted || isBlocked ? null : (pollMap.get(r.msg.id) ?? null),
          mentions:
            isDeleted || isBlocked ? [] : (mentionMap.get(r.msg.id) ?? []),
          reactions: isDeleted || isBlocked ? [] : reactions,
          originKind: r.msg
            .originKind as ConversationMessagePublic["originKind"],
          originRef: r.msg.originRefJson ?? null,
          pinnedAt: r.msg.pinnedAt?.toISOString() ?? null,
          editedAt: r.msg.editedAt?.toISOString() ?? null,
          deletedAt: r.msg.deletedAt?.toISOString() ?? null,
          createdAt: r.msg.createdAt.toISOString(),
        };
      });
  }
}
