import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { normalizeProfileCosmetics } from "../../../shared/profile-cosmetics.js";
import { userAvatarUrl } from "../../../shared/user-identity.js";
import {
  SOCIAL_ACTIVITY_DOMAINS,
  SOCIAL_ACTIVITY_TYPES,
  type SocialActivitySubscriptionConfig,
  type SocialConnectionSummary,
  type SocialMutedUserSummary,
  type SocialRelationshipStatus,
} from "../../../shared/social.js";
import type { UserBlockService } from "../users/blocks-service.js";

/**
 * Authoritative service for directional following, derived mutual friendships,
 * muting, and per-domain/per-type activity subscriptions.
 *
 * Friendship is strictly derived (`A follows B` AND `B follows A`).
 * Blocking is enforced bidirectionally via `UserBlockService`.
 */
export class SocialRelationshipService {
  constructor(
    private readonly db: Database,
    private readonly blocks: UserBlockService,
  ) {}

  async follow(
    followerUserId: string,
    targetUserId: string,
  ): Promise<SocialRelationshipStatus> {
    if (followerUserId === targetUserId) {
      throw new ValidationError("You cannot follow yourself");
    }

    const target = await this.db.query.users.findFirst({
      where: eq(schema.users.id, targetUserId),
    });
    if (!target || target.disabledAt) {
      throw new NotFoundError("User not found");
    }

    if (await this.blocks.isBlockedEitherWay(followerUserId, targetUserId)) {
      throw new ForbiddenError("Cannot follow this user");
    }

    await this.db
      .insert(schema.userFollows)
      .values({ followerUserId, followedUserId: targetUserId })
      .onConflictDoNothing();

    return this.getRelationship(followerUserId, targetUserId);
  }

  async unfollow(
    followerUserId: string,
    targetUserId: string,
  ): Promise<SocialRelationshipStatus> {
    await this.db.transaction(async (tx) => {
      await tx
        .delete(schema.userFollows)
        .where(
          and(
            eq(schema.userFollows.followerUserId, followerUserId),
            eq(schema.userFollows.followedUserId, targetUserId),
          ),
        );
      await tx
        .delete(schema.socialActivitySubscriptions)
        .where(
          and(
            eq(
              schema.socialActivitySubscriptions.subscriberUserId,
              followerUserId,
            ),
            eq(schema.socialActivitySubscriptions.targetUserId, targetUserId),
          ),
        );
    });

    return this.getRelationship(followerUserId, targetUserId);
  }

  async getFollowCounts(
    userId: string,
    viewerUserId?: string | null,
  ): Promise<{ followers: number; following: number }> {
    const blockedIds = viewerUserId
      ? await this.blocks.getBlockedPartnerIds(viewerUserId)
      : await this.blocks.getBlockedPartnerIds(userId);
    const excludeList = [...blockedIds];

    const [followersRows, followingRows] = await Promise.all([
      this.db
        .select({ followerUserId: schema.userFollows.followerUserId })
        .from(schema.userFollows)
        .innerJoin(
          schema.users,
          eq(schema.users.id, schema.userFollows.followerUserId),
        )
        .where(
          and(
            eq(schema.userFollows.followedUserId, userId),
            isNull(schema.users.disabledAt),
          ),
        ),
      this.db
        .select({ followedUserId: schema.userFollows.followedUserId })
        .from(schema.userFollows)
        .innerJoin(
          schema.users,
          eq(schema.users.id, schema.userFollows.followedUserId),
        )
        .where(
          and(
            eq(schema.userFollows.followerUserId, userId),
            isNull(schema.users.disabledAt),
          ),
        ),
    ]);

    const excludeSet = new Set(excludeList);
    return {
      followers: followersRows.filter((r) => !excludeSet.has(r.followerUserId))
        .length,
      following: followingRows.filter((r) => !excludeSet.has(r.followedUserId))
        .length,
    };
  }

  async getRelationship(
    viewerUserId: string | null,
    targetUserId: string,
  ): Promise<SocialRelationshipStatus> {
    const counts = await this.getFollowCounts(targetUserId, viewerUserId);
    if (!viewerUserId || viewerUserId === targetUserId) {
      return {
        targetUserId,
        isFollowing: false,
        isFollower: false,
        isFriend: false,
        isMuted: false,
        isBlockedByViewer: false,
        hasBlockedViewer: false,
        followersCount: counts.followers,
        followingCount: counts.following,
      };
    }

    const [fwd, rev, muteRow, blockRows] = await Promise.all([
      this.db.query.userFollows.findFirst({
        where: and(
          eq(schema.userFollows.followerUserId, viewerUserId),
          eq(schema.userFollows.followedUserId, targetUserId),
        ),
      }),
      this.db.query.userFollows.findFirst({
        where: and(
          eq(schema.userFollows.followerUserId, targetUserId),
          eq(schema.userFollows.followedUserId, viewerUserId),
        ),
      }),
      this.db.query.userMutes.findFirst({
        where: and(
          eq(schema.userMutes.muterUserId, viewerUserId),
          eq(schema.userMutes.mutedUserId, targetUserId),
        ),
      }),
      this.db
        .select({
          blockerUserId: schema.userBlocks.blockerUserId,
          blockedUserId: schema.userBlocks.blockedUserId,
        })
        .from(schema.userBlocks)
        .where(
          or(
            and(
              eq(schema.userBlocks.blockerUserId, viewerUserId),
              eq(schema.userBlocks.blockedUserId, targetUserId),
            ),
            and(
              eq(schema.userBlocks.blockerUserId, targetUserId),
              eq(schema.userBlocks.blockedUserId, viewerUserId),
            ),
          ),
        ),
    ]);

    const isBlockedByViewer = blockRows.some(
      (b) => b.blockerUserId === viewerUserId,
    );
    const hasBlockedViewer = blockRows.some(
      (b) => b.blockerUserId === targetUserId,
    );
    const isFollowing = Boolean(fwd) && !isBlockedByViewer && !hasBlockedViewer;
    const isFollower = Boolean(rev) && !isBlockedByViewer && !hasBlockedViewer;

    return {
      targetUserId,
      isFollowing,
      isFollower,
      isFriend: isFollowing && isFollower,
      isMuted: Boolean(muteRow),
      isBlockedByViewer,
      hasBlockedViewer,
      followersCount: counts.followers,
      followingCount: counts.following,
    };
  }

  async isFriend(userA: string, userB: string): Promise<boolean> {
    if (userA === userB) return false;
    if (await this.blocks.isBlockedEitherWay(userA, userB)) return false;
    const [aToB, bToA] = await Promise.all([
      this.db.query.userFollows.findFirst({
        where: and(
          eq(schema.userFollows.followerUserId, userA),
          eq(schema.userFollows.followedUserId, userB),
        ),
      }),
      this.db.query.userFollows.findFirst({
        where: and(
          eq(schema.userFollows.followerUserId, userB),
          eq(schema.userFollows.followedUserId, userA),
        ),
      }),
    ]);
    return Boolean(aToB && bToA);
  }

  async getFriendIds(userId: string): Promise<string[]> {
    const blocked = await this.blocks.getBlockedPartnerIds(userId);
    const rows = await this.db
      .select({ targetId: schema.userFollows.followedUserId })
      .from(schema.userFollows)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.userFollows.followedUserId),
      )
      .where(
        and(
          eq(schema.userFollows.followerUserId, userId),
          isNull(schema.users.disabledAt),
          sql`EXISTS (
            SELECT 1 FROM user_follows rev
            WHERE rev.follower_user_id = ${schema.userFollows.followedUserId}
              AND rev.followed_user_id = ${userId}
          )`,
        ),
      );
    return rows.map((r) => r.targetId).filter((id) => !blocked.has(id));
  }

  async listFriends(
    viewerUserId: string,
    options?: { limit?: number; offset?: number; q?: string },
  ): Promise<SocialConnectionSummary[]> {
    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);
    const offset = Math.max(options?.offset ?? 0, 0);
    const q = options?.q?.trim();
    const pattern = q ? `%${q.toLowerCase()}%` : null;
    const blocked = await this.blocks.getBlockedPartnerIds(viewerUserId);

    const rows = await this.db
      .select({
        userId: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        pronouns: schema.userProfiles.pronouns,
        cosmetics: schema.userProfiles.cosmetics,
        createdAt: schema.userFollows.createdAt,
      })
      .from(schema.userFollows)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.userFollows.followedUserId),
      )
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          eq(schema.userFollows.followerUserId, viewerUserId),
          isNull(schema.users.disabledAt),
          sql`EXISTS (
            SELECT 1 FROM user_follows rev
            WHERE rev.follower_user_id = ${schema.userFollows.followedUserId}
              AND rev.followed_user_id = ${viewerUserId}
          )`,
          pattern
            ? or(
                ilike(schema.users.displayNameNormalized, pattern),
                ilike(schema.users.displayName, pattern),
                ilike(schema.users.profileHandle, pattern),
              )
            : undefined,
        ),
      )
      .orderBy(desc(schema.userFollows.createdAt))
      .limit(limit + blocked.size)
      .offset(offset);

    const visible = rows.filter((r) => !blocked.has(r.userId)).slice(0, limit);
    const mutedSet = await this.getMutedUserIds(viewerUserId);

    return visible.map((r) => ({
      userId: r.userId,
      displayName: r.displayName,
      discriminator: r.discriminator,
      profileHandle: r.profileHandle,
      avatarUrl: r.avatarFileId
        ? userAvatarUrl(r.userId, r.avatarFileId)
        : null,
      pronouns: r.pronouns ?? null,
      cosmetics: normalizeProfileCosmetics(r.cosmetics),
      isFollowing: true,
      isFollower: true,
      isFriend: true,
      isMuted: mutedSet.has(r.userId),
      connectedAt: r.createdAt.toISOString(),
    }));
  }

  async listFollowers(
    profileUserId: string,
    viewerUserId: string | null,
    options?: { limit?: number; offset?: number; q?: string },
  ): Promise<SocialConnectionSummary[]> {
    return this.listDirectional(
      "followers",
      profileUserId,
      viewerUserId,
      options,
    );
  }

  async listFollowing(
    profileUserId: string,
    viewerUserId: string | null,
    options?: { limit?: number; offset?: number; q?: string },
  ): Promise<SocialConnectionSummary[]> {
    return this.listDirectional(
      "following",
      profileUserId,
      viewerUserId,
      options,
    );
  }

  private async listDirectional(
    direction: "followers" | "following",
    profileUserId: string,
    viewerUserId: string | null,
    options?: { limit?: number; offset?: number; q?: string },
  ): Promise<SocialConnectionSummary[]> {
    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);
    const offset = Math.max(options?.offset ?? 0, 0);
    const q = options?.q?.trim();
    const pattern = q ? `%${q.toLowerCase()}%` : null;

    const blocked = new Set<string>(
      await this.blocks.getBlockedPartnerIds(profileUserId),
    );
    if (viewerUserId && viewerUserId !== profileUserId) {
      for (const id of await this.blocks.getBlockedPartnerIds(viewerUserId)) {
        blocked.add(id);
      }
    }

    const joinCol =
      direction === "followers"
        ? schema.userFollows.followerUserId
        : schema.userFollows.followedUserId;
    const filterCol =
      direction === "followers"
        ? schema.userFollows.followedUserId
        : schema.userFollows.followerUserId;

    const rows = await this.db
      .select({
        userId: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        pronouns: schema.userProfiles.pronouns,
        cosmetics: schema.userProfiles.cosmetics,
        createdAt: schema.userFollows.createdAt,
      })
      .from(schema.userFollows)
      .innerJoin(schema.users, eq(schema.users.id, joinCol))
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          eq(filterCol, profileUserId),
          isNull(schema.users.disabledAt),
          pattern
            ? or(
                ilike(schema.users.displayNameNormalized, pattern),
                ilike(schema.users.displayName, pattern),
                ilike(schema.users.profileHandle, pattern),
              )
            : undefined,
        ),
      )
      .orderBy(desc(schema.userFollows.createdAt))
      .limit(limit + blocked.size)
      .offset(offset);

    const visible = rows.filter((r) => !blocked.has(r.userId)).slice(0, limit);
    if (visible.length === 0) return [];

    const targetIds = visible.map((v) => v.userId);
    let viewerFollowingSet = new Set<string>();
    let viewerFollowerSet = new Set<string>();
    let mutedSet = new Set<string>();

    if (viewerUserId) {
      const [fwdRows, revRows, mutes] = await Promise.all([
        this.db
          .select({ id: schema.userFollows.followedUserId })
          .from(schema.userFollows)
          .where(
            and(
              eq(schema.userFollows.followerUserId, viewerUserId),
              inArray(schema.userFollows.followedUserId, targetIds),
            ),
          ),
        this.db
          .select({ id: schema.userFollows.followerUserId })
          .from(schema.userFollows)
          .where(
            and(
              eq(schema.userFollows.followedUserId, viewerUserId),
              inArray(schema.userFollows.followerUserId, targetIds),
            ),
          ),
        this.getMutedUserIds(viewerUserId),
      ]);
      viewerFollowingSet = new Set(fwdRows.map((r) => r.id));
      viewerFollowerSet = new Set(revRows.map((r) => r.id));
      mutedSet = mutes;
    }

    return visible.map((r) => {
      const isFollowing = viewerFollowingSet.has(r.userId);
      const isFollower = viewerFollowerSet.has(r.userId);
      return {
        userId: r.userId,
        displayName: r.displayName,
        discriminator: r.discriminator,
        profileHandle: r.profileHandle,
        avatarUrl: r.avatarFileId
          ? userAvatarUrl(r.userId, r.avatarFileId)
          : null,
        pronouns: r.pronouns ?? null,
        cosmetics: normalizeProfileCosmetics(r.cosmetics),
        isFollowing,
        isFollower,
        isFriend: isFollowing && isFollower,
        isMuted: mutedSet.has(r.userId),
        connectedAt: r.createdAt.toISOString(),
      };
    });
  }

  async listMutualConnections(
    viewerUserId: string,
    targetUserId: string,
    limit = 20,
  ): Promise<SocialConnectionSummary[]> {
    if (viewerUserId === targetUserId) return [];
    if (await this.blocks.isBlockedEitherWay(viewerUserId, targetUserId)) {
      return [];
    }
    const bounded = Math.min(Math.max(limit, 1), 50);
    const [viewerBlocked, targetBlocked] = await Promise.all([
      this.blocks.getBlockedPartnerIds(viewerUserId),
      this.blocks.getBlockedPartnerIds(targetUserId),
    ]);

    const rows = await this.db
      .select({
        userId: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        pronouns: schema.userProfiles.pronouns,
        cosmetics: schema.userProfiles.cosmetics,
        createdAt: schema.userFollows.createdAt,
      })
      .from(schema.userFollows)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.userFollows.followedUserId),
      )
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          eq(schema.userFollows.followerUserId, viewerUserId),
          isNull(schema.users.disabledAt),
          sql`EXISTS (
            SELECT 1 FROM user_follows tf
            WHERE tf.follower_user_id = ${targetUserId}
              AND tf.followed_user_id = ${schema.userFollows.followedUserId}
          )`,
        ),
      )
      .limit(bounded + viewerBlocked.size + targetBlocked.size);

    const mutedSet = await this.getMutedUserIds(viewerUserId);
    return rows
      .filter(
        (r) => !viewerBlocked.has(r.userId) && !targetBlocked.has(r.userId),
      )
      .slice(0, bounded)
      .map((r) => ({
        userId: r.userId,
        displayName: r.displayName,
        discriminator: r.discriminator,
        profileHandle: r.profileHandle,
        avatarUrl: r.avatarFileId
          ? userAvatarUrl(r.userId, r.avatarFileId)
          : null,
        pronouns: r.pronouns ?? null,
        cosmetics: normalizeProfileCosmetics(r.cosmetics),
        isFollowing: true,
        isFollower: false,
        isFriend: false,
        isMuted: mutedSet.has(r.userId),
        connectedAt: r.createdAt.toISOString(),
      }));
  }

  // ---- Mutes ----

  async muteUser(muterUserId: string, targetUserId: string): Promise<void> {
    if (muterUserId === targetUserId) {
      throw new ValidationError("You cannot mute yourself");
    }
    const target = await this.db.query.users.findFirst({
      where: eq(schema.users.id, targetUserId),
    });
    if (!target || target.disabledAt) {
      throw new NotFoundError("User not found");
    }
    await this.db
      .insert(schema.userMutes)
      .values({ muterUserId, mutedUserId: targetUserId })
      .onConflictDoNothing();
  }

  async unmuteUser(muterUserId: string, targetUserId: string): Promise<void> {
    await this.db
      .delete(schema.userMutes)
      .where(
        and(
          eq(schema.userMutes.muterUserId, muterUserId),
          eq(schema.userMutes.mutedUserId, targetUserId),
        ),
      );
  }

  async getMutedUserIds(muterUserId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ mutedUserId: schema.userMutes.mutedUserId })
      .from(schema.userMutes)
      .where(eq(schema.userMutes.muterUserId, muterUserId));
    return new Set(rows.map((r) => r.mutedUserId));
  }

  async listMuted(muterUserId: string): Promise<SocialMutedUserSummary[]> {
    const rows = await this.db
      .select({
        userId: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        mutedAt: schema.userMutes.createdAt,
      })
      .from(schema.userMutes)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.userMutes.mutedUserId),
      )
      .where(
        and(
          eq(schema.userMutes.muterUserId, muterUserId),
          isNull(schema.users.disabledAt),
        ),
      )
      .orderBy(desc(schema.userMutes.createdAt));

    return rows.map((r) => ({
      userId: r.userId,
      displayName: r.displayName,
      discriminator: r.discriminator,
      profileHandle: r.profileHandle,
      avatarUrl: r.avatarFileId
        ? userAvatarUrl(r.userId, r.avatarFileId)
        : null,
      mutedAt: r.mutedAt.toISOString(),
    }));
  }

  // ---- Activity Subscriptions ----

  async getSubscriptions(
    subscriberUserId: string,
    targetUserId: string,
  ): Promise<SocialActivitySubscriptionConfig> {
    const row = await this.db.query.socialActivitySubscriptions.findFirst({
      where: and(
        eq(
          schema.socialActivitySubscriptions.subscriberUserId,
          subscriberUserId,
        ),
        eq(schema.socialActivitySubscriptions.targetUserId, targetUserId),
      ),
    });
    if (!row) {
      return {
        targetUserId,
        mediaDomains: [...SOCIAL_ACTIVITY_DOMAINS],
        activityTypes: [...SOCIAL_ACTIVITY_TYPES],
        notifyEnabled: true,
      };
    }
    return {
      targetUserId,
      mediaDomains:
        row.mediaDomains as SocialActivitySubscriptionConfig["mediaDomains"],
      activityTypes:
        row.activityTypes as SocialActivitySubscriptionConfig["activityTypes"],
      notifyEnabled: row.notifyEnabled,
    };
  }

  async updateSubscriptions(
    subscriberUserId: string,
    targetUserId: string,
    config: Omit<SocialActivitySubscriptionConfig, "targetUserId">,
  ): Promise<SocialActivitySubscriptionConfig> {
    if (subscriberUserId === targetUserId) {
      throw new ValidationError("Cannot configure subscriptions for yourself");
    }
    const followRow = await this.db.query.userFollows.findFirst({
      where: and(
        eq(schema.userFollows.followerUserId, subscriberUserId),
        eq(schema.userFollows.followedUserId, targetUserId),
      ),
    });
    if (!followRow) {
      throw new ForbiddenError(
        "Follow this user before customizing activity subscriptions",
      );
    }

    await this.db
      .insert(schema.socialActivitySubscriptions)
      .values({
        subscriberUserId,
        targetUserId,
        mediaDomains: config.mediaDomains,
        activityTypes: config.activityTypes,
        notifyEnabled: config.notifyEnabled,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          schema.socialActivitySubscriptions.subscriberUserId,
          schema.socialActivitySubscriptions.targetUserId,
        ],
        set: {
          mediaDomains: config.mediaDomains,
          activityTypes: config.activityTypes,
          notifyEnabled: config.notifyEnabled,
          updatedAt: new Date(),
        },
      });

    return this.getSubscriptions(subscriberUserId, targetUserId);
  }
}
