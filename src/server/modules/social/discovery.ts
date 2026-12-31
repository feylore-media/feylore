import { and, eq, ilike, inArray, isNull, ne, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { normalizeProfileCosmetics } from "../../../shared/profile-cosmetics.js";
import { userAvatarUrl } from "../../../shared/user-identity.js";
import type { SocialUserDiscoveryItem } from "../../../shared/social.js";
import type { AuthUser } from "../authorization/service.js";
import type { UserBlockService } from "../users/blocks-service.js";

/**
 * Privacy-preserving user discovery & taste compatibility.
 *
 * Taste compatibility derives strictly from visible ratings and authorized
 * shared clubs — never from private consumption history or `user_stat_facts`.
 */
export class SocialDiscoveryService {
  constructor(
    private readonly db: Database,
    private readonly blocks: UserBlockService,
  ) {}

  async discoverUsers(
    viewer: AuthUser,
    options: { query?: string; limit?: number } = {},
  ): Promise<SocialUserDiscoveryItem[]> {
    const bounded = Math.min(Math.max(options.limit ?? 25, 1), 50);
    const q = options.query?.trim();

    const blocked = await this.blocks.getBlockedPartnerIds(viewer.id);

    const candidateRows = await this.db
      .select({
        id: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        pronouns: schema.userProfiles.pronouns,
        bio: schema.users.bio,
        cosmetics: schema.userProfiles.cosmetics,
        profileVisibility: schema.users.profileVisibility,
      })
      .from(schema.users)
      .leftJoin(
        schema.userProfiles,
        eq(schema.userProfiles.userId, schema.users.id),
      )
      .where(
        and(
          ne(schema.users.id, viewer.id),
          isNull(schema.users.disabledAt),
          q && q.length > 0
            ? or(
                ilike(schema.users.displayName, `%${q}%`),
                ilike(schema.users.profileHandle, `%${q}%`),
              )
            : undefined,
        ),
      )
      .limit(bounded * 2);

    const visibleCandidates = candidateRows.filter(
      (u) => !blocked.has(u.id) && (u.profileVisibility ?? "app") !== "private",
    );
    const candidateIds = visibleCandidates.map((u) => u.id);
    if (candidateIds.length === 0) return [];

    const [
      viewerFollowingRows,
      viewerFollowerRows,
      candidateFollowerRows,
      viewerClubs,
      candidateClubs,
      viewerRatings,
      candidateRatings,
    ] = await Promise.all([
      this.db
        .select({ followedUserId: schema.userFollows.followedUserId })
        .from(schema.userFollows)
        .where(eq(schema.userFollows.followerUserId, viewer.id)),
      this.db
        .select({ followerUserId: schema.userFollows.followerUserId })
        .from(schema.userFollows)
        .where(eq(schema.userFollows.followedUserId, viewer.id)),
      this.db
        .select({
          followerUserId: schema.userFollows.followerUserId,
          followedUserId: schema.userFollows.followedUserId,
        })
        .from(schema.userFollows)
        .where(inArray(schema.userFollows.followedUserId, candidateIds)),
      this.db
        .select({ clubId: schema.clubMembers.clubId })
        .from(schema.clubMembers)
        .where(eq(schema.clubMembers.userId, viewer.id)),
      this.db
        .select({
          userId: schema.clubMembers.userId,
          clubId: schema.clubMembers.clubId,
        })
        .from(schema.clubMembers)
        .where(inArray(schema.clubMembers.userId, candidateIds)),
      this.db
        .select({
          subjectType: schema.userRatings.subjectType,
          subjectId: schema.userRatings.subjectId,
          rating: schema.userRatings.rating,
        })
        .from(schema.userRatings)
        .where(eq(schema.userRatings.userId, viewer.id)),
      this.db
        .select({
          userId: schema.userRatings.userId,
          subjectType: schema.userRatings.subjectType,
          subjectId: schema.userRatings.subjectId,
          rating: schema.userRatings.rating,
          visibility: schema.userRatings.visibility,
        })
        .from(schema.userRatings)
        .where(
          and(
            inArray(schema.userRatings.userId, candidateIds),
            ne(schema.userRatings.visibility, "private"),
          ),
        ),
    ]);

    const viewerFollowing = new Set(
      viewerFollowingRows.map((r) => r.followedUserId),
    );
    const viewerFollowers = new Set(
      viewerFollowerRows.map((r) => r.followerUserId),
    );
    const viewerFriends = new Set(
      [...viewerFollowing].filter((id) => viewerFollowers.has(id)),
    );
    const viewerClubSet = new Set(viewerClubs.map((c) => c.clubId));

    const viewerRatingMap = new Map(
      viewerRatings.map((r) => [`${r.subjectType}:${r.subjectId}`, r.rating]),
    );

    const items: SocialUserDiscoveryItem[] = visibleCandidates
      .slice(0, bounded)
      .map((u) => {
        const isFollowing = viewerFollowing.has(u.id);
        const isFriend = viewerFriends.has(u.id);

        let mutualFriendsCount = 0;
        for (const r of candidateFollowerRows) {
          if (
            r.followedUserId === u.id &&
            viewerFriends.has(r.followerUserId)
          ) {
            mutualFriendsCount += 1;
          }
        }

        let sharedClubsCount = 0;
        for (const c of candidateClubs) {
          if (c.userId === u.id && viewerClubSet.has(c.clubId)) {
            sharedClubsCount += 1;
          }
        }

        let overlap = 0;
        let closenessSum = 0;
        for (const cr of candidateRatings) {
          if (cr.userId !== u.id) continue;
          if (cr.visibility === "followers" && !isFollowing) continue;
          const vr = viewerRatingMap.get(`${cr.subjectType}:${cr.subjectId}`);
          if (vr === undefined) continue;
          overlap += 1;
          const diff = Math.abs(vr - cr.rating);
          closenessSum += Math.max(0, 1 - diff / 5);
        }

        const tasteCompatibility =
          overlap > 0 ? Math.round((closenessSum / overlap) * 100) : 0;

        return {
          user: {
            id: u.id,
            displayName: u.displayName,
            discriminator: u.discriminator,
            profileHandle: u.profileHandle,
            avatarUrl: u.avatarFileId
              ? userAvatarUrl(u.id, u.avatarFileId)
              : null,
            pronouns: u.pronouns ?? null,
            cosmetics: normalizeProfileCosmetics(u.cosmetics),
          },
          bio: u.bio ?? null,
          mutualFriendsCount,
          sharedClubsCount,
          tasteCompatibility,
          isFollowing,
          isFriend,
        };
      });

    items.sort(
      (a, b) =>
        b.tasteCompatibility +
        b.mutualFriendsCount * 10 +
        b.sharedClubsCount * 10 -
        (a.tasteCompatibility +
          a.mutualFriendsCount * 10 +
          a.sharedClubsCount * 10),
    );

    return items;
  }
}
