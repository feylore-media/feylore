import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";

export interface BlockedUserSummary {
  userId: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  avatarFileId: string | null;
  blockedAt: string;
}

export class UserBlockService {
  private onBlockChanged?: (
    blockerUserId: string,
    blockedUserId: string,
  ) => Promise<void> | void;

  constructor(private readonly db: Database) {}

  setOnBlockChanged(
    cb: (blockerUserId: string, blockedUserId: string) => Promise<void> | void,
  ): void {
    this.onBlockChanged = cb;
  }

  async listBlocked(userId: string): Promise<BlockedUserSummary[]> {
    const rows = await this.db
      .select({
        userId: schema.users.id,
        displayName: schema.users.displayName,
        discriminator: schema.users.discriminator,
        profileHandle: schema.users.profileHandle,
        avatarFileId: schema.users.avatarFileId,
        blockedAt: schema.userBlocks.createdAt,
      })
      .from(schema.userBlocks)
      .innerJoin(
        schema.users,
        eq(schema.users.id, schema.userBlocks.blockedUserId),
      )
      .where(eq(schema.userBlocks.blockerUserId, userId))
      .orderBy(desc(schema.userBlocks.createdAt));

    return rows.map((row) => ({
      userId: row.userId,
      displayName: row.displayName,
      discriminator: row.discriminator,
      profileHandle: row.profileHandle,
      avatarFileId: row.avatarFileId,
      blockedAt: row.blockedAt.toISOString(),
    }));
  }

  async blockUser(
    blockerUserId: string,
    target: { userId?: string; profileHandle?: string },
  ): Promise<BlockedUserSummary> {
    let targetUser: typeof schema.users.$inferSelect | undefined;
    if (target.userId) {
      targetUser = await this.db.query.users.findFirst({
        where: eq(schema.users.id, target.userId),
      });
    } else if (target.profileHandle) {
      const normalized = target.profileHandle.trim().toLowerCase();
      if (normalized) {
        const claim = await this.db.query.profileHandleClaims.findFirst({
          where: eq(schema.profileHandleClaims.handle, normalized),
        });
        if (claim?.claimantUserId) {
          targetUser = await this.db.query.users.findFirst({
            where: eq(schema.users.id, claim.claimantUserId),
          });
        }
      }
    }

    if (!targetUser || targetUser.disabledAt) {
      throw new NotFoundError("User not found");
    }
    if (targetUser.id === blockerUserId) {
      throw new ValidationError("You cannot block yourself");
    }

    await this.db.transaction(async (tx) => {
      await tx
        .insert(schema.userBlocks)
        .values({
          blockerUserId,
          blockedUserId: targetUser.id,
        })
        .onConflictDoNothing();

      // Transactionally sever directional follows, mutes, and activity
      // subscriptions in both directions.
      await tx
        .delete(schema.userFollows)
        .where(
          or(
            and(
              eq(schema.userFollows.followerUserId, blockerUserId),
              eq(schema.userFollows.followedUserId, targetUser.id),
            ),
            and(
              eq(schema.userFollows.followerUserId, targetUser.id),
              eq(schema.userFollows.followedUserId, blockerUserId),
            ),
          ),
        );

      await tx
        .delete(schema.userMutes)
        .where(
          or(
            and(
              eq(schema.userMutes.muterUserId, blockerUserId),
              eq(schema.userMutes.mutedUserId, targetUser.id),
            ),
            and(
              eq(schema.userMutes.muterUserId, targetUser.id),
              eq(schema.userMutes.mutedUserId, blockerUserId),
            ),
          ),
        );

      await tx
        .delete(schema.socialActivitySubscriptions)
        .where(
          or(
            and(
              eq(
                schema.socialActivitySubscriptions.subscriberUserId,
                blockerUserId,
              ),
              eq(
                schema.socialActivitySubscriptions.targetUserId,
                targetUser.id,
              ),
            ),
            and(
              eq(
                schema.socialActivitySubscriptions.subscriberUserId,
                targetUser.id,
              ),
              eq(
                schema.socialActivitySubscriptions.targetUserId,
                blockerUserId,
              ),
            ),
          ),
        );
    });

    if (this.onBlockChanged) {
      await this.onBlockChanged(blockerUserId, targetUser.id);
    }

    const row = await this.db.query.userBlocks.findFirst({
      where: and(
        eq(schema.userBlocks.blockerUserId, blockerUserId),
        eq(schema.userBlocks.blockedUserId, targetUser.id),
      ),
    });

    return {
      userId: targetUser.id,
      displayName: targetUser.displayName,
      discriminator: targetUser.discriminator,
      profileHandle: targetUser.profileHandle,
      avatarFileId: targetUser.avatarFileId,
      blockedAt: (row?.createdAt ?? new Date()).toISOString(),
    };
  }

  async unblockUser(
    blockerUserId: string,
    targetUserId: string,
  ): Promise<void> {
    await this.db
      .delete(schema.userBlocks)
      .where(
        and(
          eq(schema.userBlocks.blockerUserId, blockerUserId),
          eq(schema.userBlocks.blockedUserId, targetUserId),
        ),
      );
  }

  async isBlockedEitherWay(userA: string, userB: string): Promise<boolean> {
    if (userA === userB) return false;
    const row = await this.db.query.userBlocks.findFirst({
      where: or(
        and(
          eq(schema.userBlocks.blockerUserId, userA),
          eq(schema.userBlocks.blockedUserId, userB),
        ),
        and(
          eq(schema.userBlocks.blockerUserId, userB),
          eq(schema.userBlocks.blockedUserId, userA),
        ),
      ),
    });
    return Boolean(row);
  }

  async getBlockedPartnerIds(userId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({
        blockerUserId: schema.userBlocks.blockerUserId,
        blockedUserId: schema.userBlocks.blockedUserId,
      })
      .from(schema.userBlocks)
      .where(
        or(
          eq(schema.userBlocks.blockerUserId, userId),
          eq(schema.userBlocks.blockedUserId, userId),
        ),
      );

    const ids = new Set<string>();
    for (const row of rows) {
      if (row.blockerUserId !== userId) ids.add(row.blockerUserId);
      if (row.blockedUserId !== userId) ids.add(row.blockedUserId);
    }
    return ids;
  }

  async filterUnblockedRecipients(
    actorUserId: string,
    candidateUserIds: string[],
  ): Promise<string[]> {
    if (candidateUserIds.length === 0) return [];
    const rows = await this.db
      .select({
        blockerUserId: schema.userBlocks.blockerUserId,
        blockedUserId: schema.userBlocks.blockedUserId,
      })
      .from(schema.userBlocks)
      .where(
        or(
          and(
            eq(schema.userBlocks.blockerUserId, actorUserId),
            inArray(schema.userBlocks.blockedUserId, candidateUserIds),
          ),
          and(
            inArray(schema.userBlocks.blockerUserId, candidateUserIds),
            eq(schema.userBlocks.blockedUserId, actorUserId),
          ),
        ),
      );
    const blocked = new Set<string>();
    for (const row of rows) {
      blocked.add(
        row.blockerUserId === actorUserId
          ? row.blockedUserId
          : row.blockerUserId,
      );
    }
    return candidateUserIds.filter((id) => !blocked.has(id));
  }
}
