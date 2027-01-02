import { and, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type {
  SocialActivityDomain,
  SocialActivityItemPublic,
  SocialFeedScope,
  SocialHomeProjection,
  SocialUserSummary,
  WorkSocialContextPublic,
} from "../../../shared/social.js";
import type { AuthUser } from "../authorization/service.js";
import type { UserBlockService } from "../users/blocks-service.js";
import type { SocialRelationshipService } from "./relationships.js";
import type { PresenceService } from "../presence/service.js";
import { loadSocialUserSummaries } from "./user-summary.js";
import {
  lookupResolvedTarget,
  resolveSocialTargets,
} from "./target-resolver.js";

const DOMAIN_TO_SUBJECT_TYPES: Record<SocialActivityDomain, string[]> = {
  books: ["book", "book_edition"],
  comics: ["comic", "comic_issue", "comic_series"],
  audiobooks: ["audiobook"],
  podcasts: ["podcast", "podcast_episode"],
  music: ["album", "track", "artist", "music_playlist"],
  movies: ["movie"],
  tv: ["show", "season", "episode"],
  clubs: ["club", "club_topic", "club_read"],
  shelves: ["shelf"],
  universes: ["universe"],
  goals: ["goal"],
  challenges: ["challenge"],
};

function inferDomainFromSubject(
  subjectType: string | null,
): SocialActivityDomain | null {
  if (!subjectType) return null;
  for (const [domain, types] of Object.entries(DOMAIN_TO_SUBJECT_TYPES)) {
    if (types.includes(subjectType)) return domain as SocialActivityDomain;
  }
  return null;
}

export class SocialActivityProjectionService {
  constructor(
    private readonly db: Database,
    private readonly blocks: UserBlockService,
    private readonly relationships: SocialRelationshipService,
    private readonly presence: PresenceService,
  ) {}

  async getFeed(
    viewer: AuthUser,
    options: {
      scope?: SocialFeedScope;
      domain?: SocialActivityDomain;
      limit?: number;
    } = {},
  ): Promise<SocialActivityItemPublic[]> {
    const scope = options.scope ?? "following";
    const bounded = Math.min(Math.max(options.limit ?? 40, 1), 100);

    const [blocked, mutedRows, followingRows, friends, subscriptions] =
      await Promise.all([
        this.blocks.getBlockedPartnerIds(viewer.id),
        this.db
          .select({ mutedUserId: schema.userMutes.mutedUserId })
          .from(schema.userMutes)
          .where(eq(schema.userMutes.muterUserId, viewer.id)),
        this.db
          .select({ followedUserId: schema.userFollows.followedUserId })
          .from(schema.userFollows)
          .where(eq(schema.userFollows.followerUserId, viewer.id)),
        this.relationships.listFriends(viewer.id, { limit: 200 }),
        this.db
          .select()
          .from(schema.socialActivitySubscriptions)
          .where(
            eq(schema.socialActivitySubscriptions.subscriberUserId, viewer.id),
          ),
      ]);

    const mutedSet = new Set(mutedRows.map((r) => r.mutedUserId));
    const followingSet = new Set(followingRows.map((r) => r.followedUserId));
    const friendSet = new Set(friends.map((f) => f.userId));
    const subMap = new Map(subscriptions.map((s) => [s.targetUserId, s]));

    // Fetch recent non-private events; filter strictly in memory against viewer authz.
    const rows = await this.db
      .select()
      .from(schema.activityEvents)
      .where(ne(schema.activityEvents.visibility, "private"))
      .orderBy(desc(schema.activityEvents.createdAt))
      .limit(bounded * 4);

    const eligibleRows = rows.filter((row) => {
      if (row.actorUserId === viewer.id) return scope !== "following";
      if (blocked.has(row.actorUserId) || mutedSet.has(row.actorUserId)) {
        return false;
      }

      if (scope === "friends" && !friendSet.has(row.actorUserId)) {
        return false;
      }
      if (scope === "following" && !followingSet.has(row.actorUserId)) {
        return false;
      }

      if (
        row.visibility === "followers" &&
        !followingSet.has(row.actorUserId) &&
        row.actorUserId !== viewer.id
      ) {
        return false;
      }
      if (row.visibility !== "app" && row.visibility !== "followers") {
        return false;
      }

      const rowDomain = inferDomainFromSubject(row.subjectType);
      if (options.domain && rowDomain !== options.domain) {
        return false;
      }

      if (scope === "following") {
        const sub = subMap.get(row.actorUserId);
        if (sub) {
          const allowedDomains = sub.mediaDomains ?? [];
          if (
            allowedDomains.length > 0 &&
            rowDomain &&
            !allowedDomains.includes(rowDomain)
          ) {
            return false;
          }
          const allowedTypes = sub.activityTypes ?? [];
          if (allowedTypes.length > 0 && !allowedTypes.includes(row.type)) {
            return false;
          }
        }
      }

      return true;
    });

    const [users, targets] = await Promise.all([
      loadSocialUserSummaries(
        this.db,
        eligibleRows.map((r) => r.actorUserId),
      ),
      resolveSocialTargets(
        this.db,
        viewer.id,
        eligibleRows
          .filter((r) => r.subjectType && r.subjectId)
          .map((r) => ({
            kind: r.subjectType as string,
            id: r.subjectId as string,
          })),
      ),
    ]);

    const result: SocialActivityItemPublic[] = [];
    for (const row of eligibleRows) {
      const actor = users.get(row.actorUserId);
      if (!actor) continue;

      const prev = result[result.length - 1];
      const windowMs = 15 * 60 * 1000;
      if (
        prev &&
        prev.actor.id === actor.id &&
        prev.type === row.type &&
        Math.abs(
          new Date(prev.createdAt).getTime() - row.createdAt.getTime(),
        ) <= windowMs
      ) {
        prev.groupedCount += 1;
        continue;
      }

      result.push({
        id: row.id,
        type: row.type,
        subjectType: row.subjectType ?? null,
        subjectId: row.subjectId ?? null,
        visibility: row.visibility,
        payload: row.payload ?? null,
        createdAt: row.createdAt.toISOString(),
        actor,
        groupedCount: 1,
        target: lookupResolvedTarget(
          targets,
          row.subjectType ?? "",
          row.subjectId,
        ),
      });

      if (result.length >= bounded) break;
    }

    return result;
  }

  async getWorkSocialContext(
    viewer: AuthUser,
    workType: string,
    workId: string,
  ): Promise<WorkSocialContextPublic> {
    const [blocked, followingRows, friends] = await Promise.all([
      this.blocks.getBlockedPartnerIds(viewer.id),
      this.db
        .select({ followedUserId: schema.userFollows.followedUserId })
        .from(schema.userFollows)
        .where(eq(schema.userFollows.followerUserId, viewer.id)),
      this.relationships.listFriends(viewer.id, { limit: 150 }),
    ]);

    const followingSet = new Set(followingRows.map((r) => r.followedUserId));
    const friendIds = friends
      .map((f) => f.userId)
      .filter((id) => !blocked.has(id));

    const friendSummaryMap = new Map<string, SocialUserSummary>();
    for (const f of friends) {
      if (!blocked.has(f.userId)) {
        friendSummaryMap.set(f.userId, {
          id: f.userId,
          displayName: f.displayName,
          discriminator: f.discriminator,
          profileHandle: f.profileHandle,
          avatarUrl: f.avatarUrl,
          pronouns: f.pronouns,
          cosmetics: f.cosmetics,
        });
      }
    }

    const friendsConsumedSet = new Set<string>();
    const friendsWishlisted: SocialUserSummary[] = [];
    const friendsCurrentlyConsuming: SocialUserSummary[] = [];

    if (friendIds.length > 0) {
      const [ratingRows, plannedRows, profileRows] = await Promise.all([
        this.db
          .select({
            userId: schema.userRatings.userId,
            visibility: schema.userRatings.visibility,
          })
          .from(schema.userRatings)
          .where(
            and(
              inArray(schema.userRatings.userId, friendIds),
              eq(schema.userRatings.subjectType, workType),
              eq(schema.userRatings.subjectId, workId),
              ne(schema.userRatings.visibility, "private"),
            ),
          ),
        this.db
          .select({ userId: schema.wishlists.ownerUserId })
          .from(schema.wishlistItems)
          .innerJoin(
            schema.wishlists,
            eq(schema.wishlistItems.wishlistId, schema.wishlists.id),
          )
          .where(
            and(
              inArray(schema.wishlists.ownerUserId, friendIds),
              eq(schema.wishlistItems.subjectType, workType),
              eq(schema.wishlistItems.subjectId, workId),
              ne(schema.wishlists.visibility, "private"),
              inArray(schema.wishlistItems.status, [
                "wanted",
                "announced",
                "preordered",
                "ordered",
              ]),
            ),
          ),
        this.db
          .select({
            userId: schema.users.id,
            visibility: schema.users.profileVisibility,
          })
          .from(schema.users)
          .where(inArray(schema.users.id, friendIds)),
      ]);

      const profileVis = new Map(
        profileRows.map((p) => [p.userId, p.visibility]),
      );
      for (const r of ratingRows) {
        if (r.visibility === "app" || r.visibility === "followers") {
          friendsConsumedSet.add(r.userId);
        }
      }
      for (const p of plannedRows) {
        const vis = profileVis.get(p.userId) ?? "private";
        if (vis === "app" || vis === "followers") {
          const summary = friendSummaryMap.get(p.userId);
          if (summary) friendsWishlisted.push(summary);
        }
      }

      const snapshots = await Promise.all(
        friendIds.slice(0, 50).map(async (fid) => ({
          fid,
          snap: await this.presence.resolveSnapshotForViewer(fid, viewer.id),
        })),
      );
      for (const { fid, snap } of snapshots) {
        if (
          snap &&
          snap.primary &&
          snap.primary.workId === workId &&
          (!snap.primary.workType || snap.primary.workType === workType)
        ) {
          const summary = friendSummaryMap.get(fid);
          if (summary) friendsCurrentlyConsuming.push(summary);
        }
      }
    }

    const journalRows = await this.db
      .select()
      .from(schema.journalEntries)
      .where(
        and(
          eq(schema.journalEntries.subjectType, workType),
          eq(schema.journalEntries.subjectId, workId),
          ne(schema.journalEntries.visibility, "private"),
        ),
      )
      .orderBy(desc(schema.journalEntries.createdAt))
      .limit(40);

    const eligibleJournal = journalRows.filter((row) => {
      if (blocked.has(row.userId)) return false;
      if (row.userId === viewer.id) return true;
      if (row.visibility === "app") return true;
      if (row.visibility === "followers") return followingSet.has(row.userId);
      return false;
    });

    const journalUsers = await loadSocialUserSummaries(
      this.db,
      eligibleJournal.map((j) => j.userId),
    );

    const eligibleReviews: WorkSocialContextPublic["eligibleReviews"] = [];
    const eligibleQuotes: WorkSocialContextPublic["eligibleQuotes"] = [];
    for (const row of eligibleJournal) {
      const author = journalUsers.get(row.userId);
      if (!author) continue;
      if (row.kind === "quote") {
        eligibleQuotes.push({
          id: row.id,
          author,
          quote: row.content.slice(0, 400),
          createdAt: row.createdAt.toISOString(),
        });
      } else if (row.kind === "review") {
        eligibleReviews.push({
          id: row.id,
          author,
          excerpt: row.content.slice(0, 400),
          rating: null,
          createdAt: row.createdAt.toISOString(),
        });
      }
      if (friendIds.includes(row.userId)) {
        friendsConsumedSet.add(row.userId);
      }
    }

    const clubRows = await this.db
      .select({
        id: schema.clubs.id,
        name: schema.clubs.name,
        visibility: schema.clubs.visibility,
      })
      .from(schema.clubWorks)
      .innerJoin(schema.clubs, eq(schema.clubWorks.clubId, schema.clubs.id))
      .where(
        and(
          eq(schema.clubWorks.workSubjectType, workType),
          eq(schema.clubWorks.workSubjectId, workId),
          or(
            eq(schema.clubs.visibility, "public"),
            eq(schema.clubs.ownerUserId, viewer.id),
          ),
        ),
      )
      .limit(10);

    return {
      workType,
      workId,
      friendsConsumed: [...friendsConsumedSet]
        .map((id) => friendSummaryMap.get(id))
        .filter((x): x is SocialUserSummary => Boolean(x)),
      friendsCurrentlyConsuming,
      friendsWishlisted,
      eligibleReviews: eligibleReviews.slice(0, 10),
      eligibleQuotes: eligibleQuotes.slice(0, 10),
      relevantClubs: clubRows.map((c) => ({
        id: c.id,
        name: c.name,
        slug: c.id,
      })),
    };
  }

  async getHomeProjection(viewer: AuthUser): Promise<SocialHomeProjection> {
    const [pendingInvites, pendingRecs, friends, highlights] =
      await Promise.all([
        this.db
          .select({ id: schema.socialInvitations.id })
          .from(schema.socialInvitations)
          .where(
            and(
              eq(schema.socialInvitations.inviteeUserId, viewer.id),
              eq(schema.socialInvitations.state, "pending"),
            ),
          ),
        this.db
          .select({ id: schema.socialRecommendations.id })
          .from(schema.socialRecommendations)
          .where(
            and(
              eq(schema.socialRecommendations.recipientUserId, viewer.id),
              eq(schema.socialRecommendations.state, "pending"),
            ),
          ),
        this.relationships.listFriends(viewer.id, { limit: 100 }),
        this.getFeed(viewer, { scope: "following", limit: 10 }),
      ]);

    let activeFriendsCount = 0;
    const sample = friends.slice(0, 30);
    const snapMap = await this.presence.resolveSnapshotsForFriends(
      sample.map((f) => f.userId),
      viewer.id,
    );
    for (const s of snapMap.values()) {
      if (s && s.availability !== "offline") activeFriendsCount += 1;
    }

    return {
      pendingInvitationsCount: pendingInvites.length,
      pendingRecommendationsCount: pendingRecs.length,
      activeFriendsCount,
      recentHighlights: highlights,
    };
  }
}
