import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { normalizeProfileCosmetics } from "../../../shared/profile-cosmetics.js";
import { userAvatarUrl } from "../../../shared/user-identity.js";
import {
  createSocialCommentSchema,
  editSocialCommentSchema,
  toggleSocialReactionSchema,
  type SocialCommentPublic,
  type SocialCommentTargetType,
  type SocialReactionSummary,
  type SocialReactionTargetType,
} from "../../../shared/social.js";
import type { AuthUser } from "../authorization/service.js";
import type { UserBlockService } from "../users/blocks-service.js";
import type { ProfileService } from "../users/profile-service.js";
import type { ShelfService } from "../shelves/service.js";

export class SocialCommentService {
  constructor(
    private readonly db: Database,
    private readonly blocks: UserBlockService,
    private readonly profiles: ProfileService,
    private readonly shelves: ShelfService,
  ) {}

  async assertParentAccessible(
    viewer: AuthUser,
    targetType: SocialCommentTargetType | SocialReactionTargetType,
    targetId: string,
  ): Promise<void> {
    if (targetType === "profile") {
      const targetUser = await this.profiles.findById(targetId);
      if (!targetUser) throw new NotFoundError("Profile not found");
      if (await this.blocks.isBlockedEitherWay(viewer.id, targetId)) {
        throw new NotFoundError("Profile not found");
      }
      const ok = await this.profiles.canViewProfileAsync(targetUser, viewer.id);
      if (!ok) throw new NotFoundError("Profile not found");
      const profileRow = await this.db.query.userProfiles.findFirst({
        where: eq(schema.userProfiles.userId, targetId),
        columns: { cosmetics: true },
      });
      if (
        normalizeProfileCosmetics(profileRow?.cosmetics).commentsEnabled ===
        false
      ) {
        throw new ForbiddenError("Comments are disabled on this profile");
      }
      return;
    }

    if (targetType === "shelf" || targetType === "universe") {
      await this.shelves.requireView(viewer, targetId);
      return;
    }

    if (targetType === "comment") {
      const comment = await this.db.query.socialComments.findFirst({
        where: eq(schema.socialComments.id, targetId),
      });
      if (!comment || comment.deletedAt) {
        throw new NotFoundError("Comment not found");
      }
      await this.assertParentAccessible(
        viewer,
        comment.targetType as SocialCommentTargetType,
        comment.targetId,
      );
      return;
    }

    if (targetType === "quote" || targetType === "review") {
      const entry = await this.db.query.journalEntries.findFirst({
        where: eq(schema.journalEntries.id, targetId),
      });
      if (!entry) {
        throw new NotFoundError(
          targetType === "review" ? "Review not found" : "Quote not found",
        );
      }
      if (
        entry.userId !== viewer.id &&
        (entry.visibility === "private" ||
          (await this.blocks.isBlockedEitherWay(viewer.id, entry.userId)))
      ) {
        throw new NotFoundError(
          targetType === "review" ? "Review not found" : "Quote not found",
        );
      }
      return;
    }

    if (targetType === "activity") {
      const ev = await this.db.query.activityEvents.findFirst({
        where: eq(schema.activityEvents.id, targetId),
      });
      if (!ev) throw new NotFoundError("Activity not found");
      if (
        ev.actorUserId !== viewer.id &&
        (ev.visibility === "private" ||
          (await this.blocks.isBlockedEitherWay(viewer.id, ev.actorUserId)))
      ) {
        throw new NotFoundError("Activity not found");
      }
      return;
    }

    if (targetType === "club_post") {
      const post = await this.db.query.clubPosts.findFirst({
        where: eq(schema.clubPosts.id, targetId),
      });
      if (!post || post.deletedAt) throw new NotFoundError("Post not found");
      return;
    }

    throw new ForbiddenError("Unsupported target type");
  }

  async listComments(
    viewer: AuthUser,
    targetType: SocialCommentTargetType,
    targetId: string,
    limit = 50,
  ): Promise<SocialCommentPublic[]> {
    await this.assertParentAccessible(viewer, targetType, targetId);
    const bounded = Math.min(Math.max(limit, 1), 100);
    const blockedIds = await this.blocks.getBlockedPartnerIds(viewer.id);

    const rows = await this.db
      .select({
        comment: schema.socialComments,
        authorDisplayName: schema.users.displayName,
        authorDiscriminator: schema.users.discriminator,
        authorProfileHandle: schema.users.profileHandle,
        authorAvatarFileId: schema.users.avatarFileId,
        authorCosmetics: schema.userProfiles.cosmetics,
      })
      .from(schema.socialComments)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.socialComments.authorUserId),
      )
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          eq(schema.socialComments.targetType, targetType),
          eq(schema.socialComments.targetId, targetId),
          isNull(schema.users.disabledAt),
        ),
      )
      .orderBy(asc(schema.socialComments.createdAt))
      .limit(bounded);

    const ids = rows.map((r) => r.comment.id);
    const reactionsMap = await this.loadReactionsMap(viewer.id, "comment", ids);

    return rows.map((r) => {
      const isBlocked = blockedIds.has(r.comment.authorUserId);
      const isDeleted = Boolean(r.comment.deletedAt);
      return {
        id: r.comment.id,
        targetType: r.comment.targetType as SocialCommentTargetType,
        targetId: r.comment.targetId,
        parentCommentId: r.comment.parentCommentId,
        authorUserId: r.comment.authorUserId,
        authorDisplayName: r.authorDisplayName,
        authorDiscriminator: r.authorDiscriminator,
        authorProfileHandle: r.authorProfileHandle,
        authorAvatarUrl: r.authorAvatarFileId
          ? userAvatarUrl(r.comment.authorUserId, r.authorAvatarFileId)
          : null,
        authorCosmetics: normalizeProfileCosmetics(r.authorCosmetics),
        body: isDeleted || isBlocked ? "" : r.comment.body,
        spoilerProtected: r.comment.spoilerProtected,
        blockedByViewer: isBlocked,
        reactions:
          isDeleted || isBlocked ? [] : (reactionsMap.get(r.comment.id) ?? []),
        editedAt: r.comment.editedAt?.toISOString() ?? null,
        deletedAt: r.comment.deletedAt?.toISOString() ?? null,
        createdAt: r.comment.createdAt.toISOString(),
      };
    });
  }

  async createComment(
    viewer: AuthUser,
    rawInput: unknown,
  ): Promise<SocialCommentPublic> {
    const input = createSocialCommentSchema.parse(rawInput);
    await this.assertParentAccessible(viewer, input.targetType, input.targetId);

    if (input.parentCommentId) {
      const parent = await this.db.query.socialComments.findFirst({
        where: and(
          eq(schema.socialComments.id, input.parentCommentId),
          eq(schema.socialComments.targetType, input.targetType),
          eq(schema.socialComments.targetId, input.targetId),
        ),
      });
      if (!parent || parent.deletedAt) {
        throw new NotFoundError("Parent comment not found");
      }
    }

    const id = generateId();
    const now = new Date();
    await this.db.insert(schema.socialComments).values({
      id,
      targetType: input.targetType,
      targetId: input.targetId,
      parentCommentId: input.parentCommentId ?? null,
      authorUserId: viewer.id,
      body: input.body,
      spoilerProtected: input.spoilerProtected,
      createdAt: now,
    });

    const list = await this.listComments(
      viewer,
      input.targetType,
      input.targetId,
      100,
    );
    const created = list.find((c) => c.id === id);
    if (!created) throw new NotFoundError("Comment not found");
    return created;
  }

  async editComment(
    viewer: AuthUser,
    commentId: string,
    rawInput: unknown,
  ): Promise<SocialCommentPublic> {
    const input = editSocialCommentSchema.parse(rawInput);
    const existing = await this.db.query.socialComments.findFirst({
      where: eq(schema.socialComments.id, commentId),
    });
    if (!existing || existing.deletedAt) {
      throw new NotFoundError("Comment not found");
    }
    if (existing.authorUserId !== viewer.id) {
      throw new ForbiddenError("You can only edit your own comments");
    }

    await this.db
      .update(schema.socialComments)
      .set({
        body: input.body,
        ...(input.spoilerProtected !== undefined
          ? { spoilerProtected: input.spoilerProtected }
          : {}),
        editedAt: new Date(),
      })
      .where(eq(schema.socialComments.id, commentId));

    const list = await this.listComments(
      viewer,
      existing.targetType as SocialCommentTargetType,
      existing.targetId,
      100,
    );
    const updated = list.find((c) => c.id === commentId);
    if (!updated) throw new NotFoundError("Comment not found");
    return updated;
  }

  async deleteComment(viewer: AuthUser, commentId: string): Promise<void> {
    const existing = await this.db.query.socialComments.findFirst({
      where: eq(schema.socialComments.id, commentId),
    });
    if (!existing || existing.deletedAt) {
      throw new NotFoundError("Comment not found");
    }
    const isOwnerOfProfile =
      existing.targetType === "profile" && existing.targetId === viewer.id;
    if (existing.authorUserId !== viewer.id && !isOwnerOfProfile) {
      throw new ForbiddenError("Not allowed to delete this comment");
    }
    await this.db
      .update(schema.socialComments)
      .set({ body: "", deletedAt: new Date() })
      .where(eq(schema.socialComments.id, commentId));
  }

  async toggleReaction(
    viewer: AuthUser,
    rawInput: unknown,
  ): Promise<{ reacted: boolean; reactions: SocialReactionSummary[] }> {
    const input = toggleSocialReactionSchema.parse(rawInput);
    if (!input.emoji.trim()) throw new ValidationError("Emoji is required");
    await this.assertParentAccessible(viewer, input.targetType, input.targetId);

    const existing = await this.db.query.socialReactions.findFirst({
      where: and(
        eq(schema.socialReactions.targetType, input.targetType),
        eq(schema.socialReactions.targetId, input.targetId),
        eq(schema.socialReactions.userId, viewer.id),
        eq(schema.socialReactions.emoji, input.emoji),
      ),
    });

    if (existing) {
      await this.db
        .delete(schema.socialReactions)
        .where(
          and(
            eq(schema.socialReactions.targetType, input.targetType),
            eq(schema.socialReactions.targetId, input.targetId),
            eq(schema.socialReactions.userId, viewer.id),
            eq(schema.socialReactions.emoji, input.emoji),
          ),
        );
    } else {
      await this.db
        .insert(schema.socialReactions)
        .values({
          targetType: input.targetType,
          targetId: input.targetId,
          userId: viewer.id,
          emoji: input.emoji,
        })
        .onConflictDoNothing();
    }

    const map = await this.loadReactionsMap(viewer.id, input.targetType, [
      input.targetId,
    ]);
    return {
      reacted: !existing,
      reactions: map.get(input.targetId) ?? [],
    };
  }

  async loadReactionsMap(
    viewerUserId: string,
    targetType: SocialReactionTargetType,
    targetIds: string[],
  ): Promise<Map<string, SocialReactionSummary[]>> {
    const map = new Map<string, SocialReactionSummary[]>();
    if (targetIds.length === 0) return map;

    const rows = await this.db
      .select()
      .from(schema.socialReactions)
      .where(
        and(
          eq(schema.socialReactions.targetType, targetType),
          inArray(schema.socialReactions.targetId, targetIds),
        ),
      );

    for (const id of targetIds) {
      const targetRows = rows.filter((r) => r.targetId === id);
      const grouped = new Map<
        string,
        { count: number; viewerReacted: boolean }
      >();
      for (const rx of targetRows) {
        const entry = grouped.get(rx.emoji) ?? {
          count: 0,
          viewerReacted: false,
        };
        entry.count += 1;
        if (rx.userId === viewerUserId) entry.viewerReacted = true;
        grouped.set(rx.emoji, entry);
      }
      map.set(
        id,
        [...grouped.entries()].map(([emoji, data]) => ({ emoji, ...data })),
      );
    }
    return map;
  }
}
