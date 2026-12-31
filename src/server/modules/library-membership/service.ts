import { eq, and, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { LibraryMembershipTargetType } from "../../../shared/subject.js";

export class LibraryMembershipService {
  private onRemoved?: (userId: string) => Promise<void> | void;

  constructor(private readonly db: Database) {}

  setOnRemoved(handler: (userId: string) => Promise<void> | void): void {
    this.onRemoved = handler;
  }

  async add(
    userId: string,
    targetType: LibraryMembershipTargetType | string,
    targetId: string,
  ) {
    await this.db
      .insert(schema.libraryMemberships)
      .values({ userId, targetType, targetId })
      .onConflictDoNothing();
  }

  async remove(userId: string, targetType: string, targetId: string) {
    await this.db
      .delete(schema.libraryMemberships)
      .where(
        and(
          eq(schema.libraryMemberships.userId, userId),
          eq(schema.libraryMemberships.targetType, targetType),
          eq(schema.libraryMemberships.targetId, targetId),
        ),
      );
    if (this.onRemoved) {
      await this.onRemoved(userId);
    }
  }

  async listForUser(userId: string, targetType?: string, targetId?: string) {
    if (targetType) {
      return this.db
        .select()
        .from(schema.libraryMemberships)
        .where(
          and(
            eq(schema.libraryMemberships.userId, userId),
            eq(schema.libraryMemberships.targetType, targetType),
            targetId === undefined
              ? undefined
              : eq(schema.libraryMemberships.targetId, targetId),
          ),
        );
    }
    return this.db
      .select()
      .from(schema.libraryMemberships)
      .where(eq(schema.libraryMemberships.userId, userId));
  }

  async accessibleIdsForUser(
    userId: string,
    targetType: string,
    targetIds: string[],
  ): Promise<Set<string>> {
    if (!targetIds.length) return new Set();
    const directRows = await this.db
      .select({ targetId: schema.libraryMemberships.targetId })
      .from(schema.libraryMemberships)
      .where(
        and(
          eq(schema.libraryMemberships.userId, userId),
          eq(schema.libraryMemberships.targetType, targetType),
          inArray(schema.libraryMemberships.targetId, targetIds),
        ),
      );
    const accessible = new Set(directRows.map((row) => row.targetId));

    // TV episodes inherit library access from their parent show membership.
    if (targetType === "tv_episode") {
      const remaining = targetIds.filter((id) => !accessible.has(id));
      if (remaining.length > 0) {
        const derivedRows = await this.db
          .select({ episodeId: schema.tvEpisodes.id })
          .from(schema.tvEpisodes)
          .innerJoin(
            schema.libraryMemberships,
            and(
              eq(schema.libraryMemberships.userId, userId),
              eq(schema.libraryMemberships.targetType, "show"),
              eq(schema.libraryMemberships.targetId, schema.tvEpisodes.showId),
            ),
          )
          .where(inArray(schema.tvEpisodes.id, remaining));
        for (const row of derivedRows) {
          accessible.add(row.episodeId);
        }
      }
    }

    return accessible;
  }

  async ensureWorkMembership(userId: string, workType: string, workId: string) {
    await this.add(userId, workType, workId);
  }

  toPublic(row: typeof schema.libraryMemberships.$inferSelect) {
    return {
      userId: row.userId,
      targetType: row.targetType,
      targetId: row.targetId,
      addedAt: row.addedAt.toISOString(),
    };
  }
}
