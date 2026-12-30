import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import { parseUsernameInput } from "../../../shared/user-identity.js";

export interface BlockedUserSummary {
  userId: string;
  username: string;
  displayName: string;
  avatarFileId: string | null;
  blockedAt: string;
}

export class UserBlockService {
  constructor(private readonly db: Database) {}

  async listBlocked(userId: string): Promise<BlockedUserSummary[]> {
    const rows = await this.db
      .select({
        userId: schema.users.id,
        username: schema.users.username,
        displayName: schema.users.displayName,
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
      username: row.username,
      displayName: row.displayName,
      avatarFileId: row.avatarFileId,
      blockedAt: row.blockedAt.toISOString(),
    }));
  }

  async blockUser(
    blockerUserId: string,
    target: { userId?: string; username?: string },
  ): Promise<BlockedUserSummary> {
    let targetUser: typeof schema.users.$inferSelect | undefined;
    if (target.userId) {
      targetUser = await this.db.query.users.findFirst({
        where: eq(schema.users.id, target.userId),
      });
    } else if (target.username) {
      const normalized = parseUsernameInput(target.username);
      if (normalized) {
        targetUser = await this.db.query.users.findFirst({
          where: eq(schema.users.username, normalized),
        });
      }
    }

    if (!targetUser || targetUser.disabledAt) {
      throw new NotFoundError("User not found");
    }
    if (targetUser.id === blockerUserId) {
      throw new ValidationError("You cannot block yourself");
    }

    await this.db
      .insert(schema.userBlocks)
      .values({
        blockerUserId,
        blockedUserId: targetUser.id,
      })
      .onConflictDoNothing();

    const row = await this.db.query.userBlocks.findFirst({
      where: and(
        eq(schema.userBlocks.blockerUserId, blockerUserId),
        eq(schema.userBlocks.blockedUserId, targetUser.id),
      ),
    });

    return {
      userId: targetUser.id,
      username: targetUser.username,
      displayName: targetUser.displayName,
      avatarFileId: targetUser.avatarFileId,
      blockedAt: (row?.createdAt ?? new Date()).toISOString(),
    };
  }

  async unblockUser(blockerUserId: string, targetUserId: string): Promise<void> {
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
