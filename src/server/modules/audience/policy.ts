import { and, eq, inArray, isNull, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { ContentVisibility } from "../../../shared/consumption.js";
import type { FederationPolicyService } from "../federation/policy.js";

/**
 * Reusable 3-level Personal Content Audience Policy (`private` | `followers` | `app`).
 * Federation is strictly orthogonal (`federateEnabled`) and NEVER applies to `private`.
 *
 * Used identically across Journal, Work detail pages, Profiles, Home, Clubs,
 * Universes, Mentions, and future federated surfaces.
 */
export class ContentAudiencePolicyService {
  constructor(
    private readonly db: Database,
    private readonly federationPolicy?: FederationPolicyService,
  ) {}

  /** Enforce the hard invariant: private content can NEVER federate. */
  normalizeVisibility(
    visibility: ContentVisibility,
    federateEnabled?: boolean,
  ): { visibility: ContentVisibility; federateEnabled: boolean } {
    return {
      visibility,
      federateEnabled:
        visibility === "private" ? false : Boolean(federateEnabled),
    };
  }

  /** Load bidirectional blocked user IDs relative to `viewerUserId`. */
  async loadBlockedUserIds(viewerUserId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({
        blocker: schema.userBlocks.blockerUserId,
        blocked: schema.userBlocks.blockedUserId,
      })
      .from(schema.userBlocks)
      .where(
        or(
          eq(schema.userBlocks.blockerUserId, viewerUserId),
          eq(schema.userBlocks.blockedUserId, viewerUserId),
        ),
      );
    const set = new Set<string>();
    for (const r of rows) {
      if (r.blocker !== viewerUserId) set.add(r.blocker);
      if (r.blocked !== viewerUserId) set.add(r.blocked);
    }
    return set;
  }

  /** Load IDs of users the viewer follows (for `followers` visibility & priority sorting). */
  async loadFollowedUserIds(viewerUserId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ followedUserId: schema.userFollows.followedUserId })
      .from(schema.userFollows)
      .where(eq(schema.userFollows.followerUserId, viewerUserId));
    return new Set(rows.map((r) => r.followedUserId));
  }

  /**
   * Decide whether `viewerUserId` may view a single record owned by `ownerUserId`.
   */
  async canViewRecord(input: {
    viewerUserId: string;
    ownerUserId: string;
    visibility: ContentVisibility;
  }): Promise<boolean> {
    if (input.viewerUserId === input.ownerUserId) return true;
    if (input.visibility === "private") return false;

    const owner = await this.db.query.users.findFirst({
      where: and(
        eq(schema.users.id, input.ownerUserId),
        isNull(schema.users.disabledAt),
      ),
      columns: { id: true },
    });
    if (!owner) return false;

    const blocked = await this.loadBlockedUserIds(input.viewerUserId);
    if (blocked.has(input.ownerUserId)) return false;

    if (input.visibility === "app") return true;

    const follow = await this.db.query.userFollows.findFirst({
      where: and(
        eq(schema.userFollows.followerUserId, input.viewerUserId),
        eq(schema.userFollows.followedUserId, input.ownerUserId),
      ),
      columns: { followedUserId: true },
    });
    return Boolean(follow);
  }

  /**
   * Filter a batch of candidate owner-scoped records, applying bidirectional
   * blocks, disabled-owner exclusion, and 3-level visibility, optionally
   * prioritizing records from users the viewer follows.
   */
  async filterAndPrioritize<
    T extends { userId: string; visibility: ContentVisibility },
  >(
    viewerUserId: string,
    records: T[],
    options?: { prioritizeFollowed?: boolean },
  ): Promise<Array<T & { isFollowedAuthor: boolean }>> {
    if (records.length === 0) return [];
    const ownerIds = [...new Set(records.map((r) => r.userId))];

    const [activeOwners, blocked, followed] = await Promise.all([
      this.db
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(
          and(
            inArray(schema.users.id, ownerIds),
            isNull(schema.users.disabledAt),
          ),
        ),
      this.loadBlockedUserIds(viewerUserId),
      this.loadFollowedUserIds(viewerUserId),
    ]);
    const activeSet = new Set(activeOwners.map((u) => u.id));

    const visible = records
      .filter((r) => {
        if (r.userId === viewerUserId) return true;
        if (r.visibility === "private") return false;
        if (!activeSet.has(r.userId)) return false;
        if (blocked.has(r.userId)) return false;
        if (r.visibility === "app") return true;
        return followed.has(r.userId);
      })
      .map((r) => ({
        ...r,
        isFollowedAuthor: followed.has(r.userId),
      }));

    if (options?.prioritizeFollowed) {
      visible.sort(
        (a, b) => Number(b.isFollowedAuthor) - Number(a.isFollowedAuthor),
      );
    }

    return visible;
  }

  /**
   * Orthogonal federation eligibility check.
   * Private content ALWAYS returns false.
   */
  async canFederateRecord(input: {
    ownerUserId: string;
    visibility: ContentVisibility;
    federateEnabled: boolean;
    clubId?: string;
    targetOrigin?: string;
  }): Promise<boolean> {
    if (input.visibility === "private" || !input.federateEnabled) return false;
    if (!this.federationPolicy) return false;
    const decision = await this.federationPolicy.evaluateOutbound({
      actorUserId: input.ownerUserId,
      clubId: input.clubId,
      targetOrigin: input.targetOrigin ?? "",
    });
    return decision.allowed;
  }
}
