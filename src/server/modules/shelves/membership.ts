import { eq, and, inArray } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { shelfExpressionSchemaExport } from "../../../shared/shelf-expression.js";
import type {
  ShelfMembershipSource,
  ShelfItemRef,
  ShelfMembershipFilter,
} from "../../../shared/shelves.js";
import {
  isShelfScopeId,
  isSubjectEligibleForScope,
  type ShelfScopeId,
} from "../../../shared/shelf-scopes.js";
import type { ShelfExpressionEvaluator } from "./expression-evaluator.js";
import type { ShelfItemResolver } from "./item-resolver.js";
import { listVisibleShelfPaths } from "./hierarchy.js";

export interface UnifiedShelfMember {
  subjectType: string;
  subjectId: string;
  sortOrder: number;
  addedAt: Date;
  membershipSources: ShelfMembershipSource[];
}

export class ShelfMembershipService {
  constructor(
    private readonly db: Database,
    private readonly evaluator: ShelfExpressionEvaluator,
    private readonly resolver: ShelfItemResolver,
  ) {}

  async getUnifiedMembership(
    userId: string,
    shelf: typeof schema.shelves.$inferSelect,
    sourceFilter?: ShelfMembershipFilter,
  ): Promise<UnifiedShelfMember[]> {
    const paths = await listVisibleShelfPaths(this.db, userId, shelf.id);
    const shelfIds = [...new Set(paths.flatMap((path) => path.shelfIds))];
    if (shelfIds.length === 0) return [];

    const shelves = await this.db
      .select()
      .from(schema.shelves)
      .where(inArray(schema.shelves.id, shelfIds));
    const manualItems = await this.db
      .select()
      .from(schema.shelfItems)
      .where(inArray(schema.shelfItems.shelfId, shelfIds));
    const exclusions = await this.db
      .select()
      .from(schema.shelfExcludedItems)
      .where(inArray(schema.shelfExcludedItems.shelfId, shelfIds));
    const exclusionKeys = new Set(
      exclusions.map(
        (item) => `${item.shelfId}:${item.subjectType}:${item.subjectId}`,
      ),
    );
    const localMembers = new Map<string, Map<string, UnifiedShelfMember>>();
    const getLocal = (shelfId: string) => {
      let members = localMembers.get(shelfId);
      if (!members) {
        members = new Map();
        localMembers.set(shelfId, members);
      }
      return members;
    };
    for (const item of manualItems) {
      const key = `${item.subjectType}:${item.subjectId}`;
      if (exclusionKeys.has(`${item.shelfId}:${key}`)) continue;
      getLocal(item.shelfId).set(key, {
        subjectType: item.subjectType,
        subjectId: item.subjectId,
        sortOrder: item.sortOrder,
        addedAt: item.addedAt,
        membershipSources: ["manual"],
      });
    }

    const rules = shelves.flatMap((row) => {
      const parsed = shelfExpressionSchemaExport.safeParse(
        row.membershipExpression,
      );
      return parsed.success
        ? [
            {
              shelfId: row.id,
              scope: row.scope as ShelfScopeId,
              expression: parsed.data,
            },
          ]
        : [];
    });
    const rulesByShelf = await this.evaluator.evaluateForShelves(userId, rules);
    for (const [ruleShelfId, refs] of rulesByShelf) {
      for (const ref of refs) {
        const key = `${ref.subjectType}:${ref.subjectId}`;
        if (exclusionKeys.has(`${ruleShelfId}:${key}`)) continue;
        const local = getLocal(ruleShelfId);
        const existing = local.get(key);
        if (existing) {
          if (!existing.membershipSources.includes("rule"))
            existing.membershipSources.push("rule");
        } else {
          local.set(key, {
            subjectType: ref.subjectType,
            subjectId: ref.subjectId,
            sortOrder: Number.MAX_SAFE_INTEGER,
            addedAt: new Date(0),
            membershipSources: ["rule"],
          });
        }
      }
    }

    const pathOrder = [...paths].sort(comparePathOrder);
    const merged = new Map<string, UnifiedShelfMember>();
    const directKeys = new Set(localMembers.get(shelf.id)?.keys() ?? []);
    let inheritedOrder = 2_147_483_648;
    for (const path of pathOrder) {
      const sourceShelfId = path.shelfIds.at(-1)!;
      const candidates = [
        ...(localMembers.get(sourceShelfId)?.values() ?? []),
      ].sort(
        (a, b) =>
          a.sortOrder - b.sortOrder ||
          a.subjectType.localeCompare(b.subjectType) ||
          a.subjectId.localeCompare(b.subjectId),
      );
      for (const candidate of candidates) {
        if (
          !path.scopes.every(
            (scope) =>
              isShelfScopeId(scope) &&
              isSubjectEligibleForScope(candidate.subjectType, scope),
          )
        )
          continue;
        if (
          path.shelfIds.some((pathShelfId) =>
            exclusionKeys.has(
              `${pathShelfId}:${candidate.subjectType}:${candidate.subjectId}`,
            ),
          )
        )
          continue;
        const key = `${candidate.subjectType}:${candidate.subjectId}`;
        const inherited = path.shelfIds.length > 1;
        const sources = inherited
          ? [...candidate.membershipSources, "inherited" as const]
          : [...candidate.membershipSources];
        const existing = merged.get(key);
        if (existing) {
          for (const source of sources) {
            if (!existing.membershipSources.includes(source))
              existing.membershipSources.push(source);
          }
        } else {
          merged.set(key, {
            ...candidate,
            sortOrder: inherited ? inheritedOrder++ : candidate.sortOrder,
            membershipSources: sources,
          });
        }
      }
    }

    let result = [...merged.values()];
    if (sourceFilter === "direct") {
      result = result.filter((member) =>
        directKeys.has(`${member.subjectType}:${member.subjectId}`),
      );
      result = result.map((member) => ({
        ...member,
        membershipSources: member.membershipSources.filter(
          (source) => source !== "inherited",
        ),
      }));
    } else if (sourceFilter && sourceFilter !== "all") {
      result = result.filter((member) =>
        member.membershipSources.includes(sourceFilter),
      );
    }

    const idsByType = new Map<string, string[]>();
    for (const member of result) {
      const ids = idsByType.get(member.subjectType) ?? [];
      ids.push(member.subjectId);
      idsByType.set(member.subjectType, ids);
    }
    const accessibleByType = new Map<string, Set<string>>();
    await Promise.all(
      [...idsByType].map(async ([subjectType, ids]) => {
        accessibleByType.set(
          subjectType,
          await this.resolver.accessibleIdsForUser(userId, subjectType, ids),
        );
      }),
    );
    return result.filter((member) =>
      accessibleByType.get(member.subjectType)?.has(member.subjectId),
    );
  }

  async listIncompatibleManualItems(
    shelfId: string,
    newScope: ShelfScopeId,
    subjectTypes: readonly string[],
  ): Promise<ShelfItemRef[]> {
    const allowed = new Set(subjectTypes);
    const items = await this.db
      .select()
      .from(schema.shelfItems)
      .where(eq(schema.shelfItems.shelfId, shelfId));

    return items
      .filter((i) => !allowed.has(i.subjectType))
      .map((i) => ({
        subjectType: i.subjectType,
        subjectId: i.subjectId,
        sortOrder: i.sortOrder,
        addedAt: i.addedAt.toISOString(),
        membershipSources: ["manual"] as ShelfMembershipSource[],
      }));
  }

  async removeIncompatibleManualItems(
    shelfId: string,
    subjectTypes: readonly string[],
  ): Promise<number> {
    const allowed = new Set(subjectTypes);
    const items = await this.db
      .select()
      .from(schema.shelfItems)
      .where(eq(schema.shelfItems.shelfId, shelfId));

    let removed = 0;
    for (const item of items) {
      if (!allowed.has(item.subjectType)) {
        await this.db
          .delete(schema.shelfItems)
          .where(
            and(
              eq(schema.shelfItems.shelfId, shelfId),
              eq(schema.shelfItems.subjectType, item.subjectType),
              eq(schema.shelfItems.subjectId, item.subjectId),
            ),
          );
        removed++;
      }
    }
    return removed;
  }

  async pruneIncompatibleExclusions(
    shelfId: string,
    subjectTypes: readonly string[],
  ): Promise<void> {
    const allowed = new Set(subjectTypes);
    const exclusions = await this.db
      .select()
      .from(schema.shelfExcludedItems)
      .where(eq(schema.shelfExcludedItems.shelfId, shelfId));

    for (const ex of exclusions) {
      if (!allowed.has(ex.subjectType)) {
        await this.db
          .delete(schema.shelfExcludedItems)
          .where(
            and(
              eq(schema.shelfExcludedItems.shelfId, shelfId),
              eq(schema.shelfExcludedItems.subjectType, ex.subjectType),
              eq(schema.shelfExcludedItems.subjectId, ex.subjectId),
            ),
          );
      }
    }
  }

  async isManuallyMember(
    shelfId: string,
    subjectType: string,
    subjectId: string,
  ): Promise<boolean> {
    const row = await this.db.query.shelfItems.findFirst({
      where: and(
        eq(schema.shelfItems.shelfId, shelfId),
        eq(schema.shelfItems.subjectType, subjectType),
        eq(schema.shelfItems.subjectId, subjectId),
      ),
    });
    return !!row;
  }
}

function comparePathOrder(
  a: { order: number[]; shelfIds: string[] },
  b: { order: number[]; shelfIds: string[] },
): number {
  const length = Math.min(a.order.length, b.order.length);
  for (let i = 0; i < length; i++) {
    if (a.order[i] !== b.order[i]) return a.order[i]! - b.order[i]!;
  }
  return (
    a.order.length - b.order.length ||
    a.shelfIds.at(-1)!.localeCompare(b.shelfIds.at(-1)!)
  );
}
