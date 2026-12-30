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
import { subjectTypesForShelfScope } from "../../../shared/shelf-scopes.js";
import type { ShelfSortLevel } from "../../../shared/shelf-sort.js";
import {
  buildCandidateValuesCtes,
  compileLibraryFilter,
} from "./filter-compiler.js";

export interface UnifiedShelfMember {
  subjectType: string;
  subjectId: string;
  sortOrder: number;
  addedAt: Date;
  membershipSources: ShelfMembershipSource[];
}

function sortLevelsForQuery(levels: unknown): string[] {
  if (!Array.isArray(levels)) return [];
  return levels
    .filter(
      (level): level is { field: string } =>
        !!level && typeof level === "object" && "field" in level,
    )
    .map((level) => level.field)
    .filter((field) => field !== "manualOrder");
}

function collectRuleFields(
  expression: import("../../../shared/shelf-expression.js").ShelfExpression,
  fields: Set<string>,
) {
  if (expression.type === "group") {
    for (const child of expression.children) collectRuleFields(child, fields);
  } else {
    fields.add(expression.field);
  }
}

export class ShelfMembershipService {
  constructor(
    private readonly db: Database,
    private readonly evaluator: ShelfExpressionEvaluator,
    private readonly resolver: ShelfItemResolver,
  ) {}

  async getArtworkRepresentatives(
    userId: string,
    roots: Array<typeof schema.shelves.$inferSelect>,
    canReadShared: boolean,
    perShelfLimit = 12,
  ): Promise<Map<string, UnifiedShelfMember[]>> {
    const output = new Map<string, UnifiedShelfMember[]>(
      roots.map((shelf) => [shelf.id, []]),
    );
    if (!roots.length) return output;

    const rootIds = roots.map((shelf) => shelf.id);
    const pathResult = await this.db.$client.query<{
      root_id: string;
      shelf_path: string[];
      scope_path: string[];
      order_path: number[];
    }>(
      `WITH RECURSIVE roots(root_id) AS (
         SELECT unnest($1::uuid[])
       ), hierarchy_edges(parent_shelf_id, child_shelf_id, sort_order, max_depth) AS (
         SELECT parent_shelf_id, child_shelf_id, sort_order, 4 FROM shelf_relationships
         UNION ALL
         SELECT shelf_id, source_shelf_id, 0, 5 FROM shelf_mirrors WHERE source_shelf_id IS NOT NULL
       ), visible_paths(root_id,shelf_id,depth,shelf_path,scope_path,order_path) AS (
         SELECT roots.root_id, root.id, 0, ARRAY[root.id]::uuid[],
                ARRAY[root.scope]::text[], ARRAY[]::int[]
         FROM roots JOIN shelves root ON root.id=roots.root_id
         UNION ALL
         SELECT visible_paths.root_id, child.id, visible_paths.depth+1,
                visible_paths.shelf_path || child.id,
                visible_paths.scope_path || child.scope,
                visible_paths.order_path || relationship.sort_order
         FROM visible_paths
         JOIN hierarchy_edges relationship
           ON relationship.parent_shelf_id=visible_paths.shelf_id
         JOIN shelves child ON child.id=relationship.child_shelf_id
         WHERE visible_paths.depth < relationship.max_depth
           AND NOT child.id=ANY(visible_paths.shelf_path)
           AND (child.owner_user_id=$2::uuid
             OR (child.visibility IN ('shared','collaborative') AND $3::boolean)
             OR (child.visibility='collaborative' AND EXISTS (
               SELECT 1 FROM shelf_grants grant_row
               WHERE grant_row.shelf_id=child.id AND grant_row.user_id=$2::uuid
             ))
             OR (child.visibility='club' AND EXISTS (
               SELECT 1 FROM club_members member
               WHERE member.club_id=child.club_id AND member.user_id=$2::uuid
             )))
       )
       SELECT root_id,shelf_path,scope_path,order_path FROM visible_paths
       ORDER BY root_id,order_path,depth,shelf_path`,
      [rootIds, userId, canReadShared],
    );
    const paths = pathResult.rows.map((path, pathRank) => {
      const allowedTypes = path.scope_path.reduce<string[]>(
        (allowed, scope) =>
          allowed.filter((type) =>
            subjectTypesForShelfScope(scope as ShelfScopeId).includes(
              type as never,
            ),
          ),
        [...subjectTypesForShelfScope(path.scope_path[0] as ShelfScopeId)],
      );
      return { ...path, pathRank, allowedTypes };
    });
    const reachableIds = [...new Set(paths.flatMap((path) => path.shelf_path))];
    if (!reachableIds.length) return output;

    const shelfRows = await this.db
      .select({
        id: schema.shelves.id,
        scope: schema.shelves.scope,
        membershipExpression: schema.shelves.membershipExpression,
      })
      .from(schema.shelves)
      .where(inArray(schema.shelves.id, reachableIds));
    const values: unknown[] = [userId];
    const parameter = (value: unknown, cast?: string) => {
      values.push(value);
      return `$${values.length}${cast ? `::${cast}` : ""}`;
    };
    const pathsParam = parameter(
      JSON.stringify(
        paths.map((path) => ({
          root_id: path.root_id,
          shelf_path: path.shelf_path,
          scope_path: path.scope_path,
          order_path: path.order_path,
          path_rank: path.pathRank,
          allowed_types: path.allowedTypes,
        })),
      ),
      "jsonb",
    );
    const reachableParam = parameter(reachableIds, "uuid[]");
    const rules = shelfRows.flatMap((row) => {
      const parsed = shelfExpressionSchemaExport.safeParse(
        row.membershipExpression,
      );
      if (!parsed.success) return [];
      const parameterCount = values.length;
      try {
        const predicate = compileLibraryFilter(
          parsed.data,
          row.scope as ShelfScopeId,
          parameter,
        );
        const shelfId = parameter(row.id, "uuid");
        return [
          `SELECT ${shelfId} AS shelf_id,candidate.subject_type,candidate.subject_id,candidate.added_at
           FROM candidate_sample candidate WHERE ${predicate}`,
        ];
      } catch {
        values.length = parameterCount;
        return [];
      }
    });
    const requiredFields = new Set<string>();
    for (const row of shelfRows) {
      const parsed = shelfExpressionSchemaExport.safeParse(
        row.membershipExpression,
      );
      if (parsed.success) collectRuleFields(parsed.data, requiredFields);
    }
    const ruleCte = rules.length
      ? `rule_refs AS (${rules.join(" UNION ALL ")})`
      : `rule_refs AS (SELECT NULL::uuid shelf_id,NULL::text subject_type,NULL::text subject_id,NULL::timestamptz added_at WHERE false)`;
    const limitParam = parameter(perShelfLimit, "int");
    const allowedTypes = new Set<string>();
    for (const path of paths) {
      for (const t of path.allowedTypes) allowedTypes.add(t);
    }
    const candidateCtes = buildCandidateValuesCtes(
      "$1",
      requiredFields,
      undefined,
      {
        allowedSubjectTypes: allowedTypes,
        restrictToManualShelfIdsParam:
          rules.length === 0 ? reachableParam : undefined,
      },
    );
    const result = await this.db.$client.query<{
      root_id: string;
      subject_type: string;
      subject_id: string;
      sort_order: number;
      added_at: Date;
    }>(
      `WITH ${candidateCtes}, candidate_sample AS (
         SELECT * FROM candidate_values
       ), paths AS (
         SELECT * FROM jsonb_to_recordset(${pathsParam}) AS p(
           root_id uuid, shelf_path uuid[], scope_path text[], order_path integer[],
           path_rank integer, allowed_types text[]
         )
       ), manual_refs AS (
         SELECT shelf_id,subject_type,subject_id,sort_order,added_at,'manual'::text source
         FROM shelf_items WHERE shelf_id=ANY(${reachableParam})
       ), ${ruleCte}, local_refs AS (
         SELECT * FROM manual_refs
         UNION ALL
         SELECT shelf_id,subject_type,subject_id,9223372036854775807::bigint,added_at,'rule'::text
         FROM rule_refs
       ), path_refs AS (
         SELECT paths.root_id,local.shelf_id,local.subject_type,local.subject_id,
                local.sort_order,local.added_at,paths.path_rank,
                local.source='manual' AS is_manual
         FROM local_refs local
         JOIN paths ON local.shelf_id=ANY(paths.shelf_path)
         JOIN candidate_sample candidate
           ON candidate.subject_type=local.subject_type AND candidate.subject_id=local.subject_id
         WHERE local.subject_type=ANY(paths.allowed_types)
           AND NOT EXISTS (
             SELECT 1 FROM shelf_excluded_items exclusion
             WHERE exclusion.shelf_id=ANY(paths.shelf_path)
               AND exclusion.subject_type=local.subject_type
               AND exclusion.subject_id=local.subject_id
           )
       ), path_deduplicated AS (
         SELECT DISTINCT ON (root_id,subject_type,subject_id)
           root_id,subject_type,subject_id,sort_order,added_at,is_manual,path_rank
         FROM path_refs
         ORDER BY root_id,subject_type,subject_id,path_rank,sort_order
       ), ranked AS (
         SELECT *,row_number() OVER (
           PARTITION BY root_id ORDER BY path_rank,
             CASE WHEN is_manual THEN sort_order ELSE 9223372036854775807::bigint END,
             subject_type,subject_id
         ) AS artwork_rank
         FROM path_deduplicated
       )
       SELECT root_id,subject_type,subject_id,sort_order,added_at
       FROM ranked WHERE artwork_rank<=${limitParam}
       ORDER BY root_id,artwork_rank`,
      values,
    );
    for (const row of result.rows) {
      const list = output.get(row.root_id);
      if (!list) continue;
      list.push({
        subjectType: row.subject_type,
        subjectId: row.subject_id,
        sortOrder: Number(row.sort_order),
        addedAt: new Date(row.added_at),
        membershipSources: ["manual"],
      });
    }
    return output;
  }

  async getUnifiedMembershipPage(
    userId: string,
    shelf: typeof schema.shelves.$inferSelect,
    query: { cursor?: string; limit: number },
    sourceFilter?: ShelfMembershipFilter,
    subjectRefs?: Array<{ subjectType: string; subjectId: string }>,
    canReadShared = true,
  ): Promise<{
    items: UnifiedShelfMember[];
    total: number;
    nextCursor?: string;
  }> {
    const paths = (
      await listVisibleShelfPaths(this.db, userId, shelf.id, canReadShared)
    ).sort(comparePathOrder);
    if (paths.length === 0) return { items: [], total: 0 };
    const shelfIds = [...new Set(paths.flatMap((path) => path.shelfIds))];
    const rows = await this.db
      .select({
        id: schema.shelves.id,
        scope: schema.shelves.scope,
        membershipExpression: schema.shelves.membershipExpression,
      })
      .from(schema.shelves)
      .where(inArray(schema.shelves.id, shelfIds));
    const values: unknown[] = [userId];
    const parameter = (value: unknown, cast?: string) => {
      values.push(value);
      return `$${values.length}${cast ? `::${cast}` : ""}`;
    };
    const pathRows = paths.map((path, pathRank) => {
      const allowedTypes = path.scopes.reduce<string[]>(
        (allowed, scope) =>
          allowed.filter((type) =>
            subjectTypesForShelfScope(scope).includes(type as never),
          ),
        [...subjectTypesForShelfScope(path.scopes[0]!)],
      );
      return {
        shelf_path: path.shelfIds,
        allowed_types: allowedTypes,
        order_path: path.order,
        path_rank: pathRank,
      };
    });
    const pathsParam = parameter(JSON.stringify(pathRows), "jsonb");
    const reachableIds = parameter(shelfIds, "uuid[]");
    const rootId = parameter(shelf.id, "uuid");
    const ruleSelects = rows.flatMap((row) => {
      const parsed = shelfExpressionSchemaExport.safeParse(
        row.membershipExpression,
      );
      if (!parsed.success) return [];
      const scope = row.scope as ShelfScopeId;
      const parameterCount = values.length;
      try {
        const predicate = compileLibraryFilter(parsed.data, scope, parameter);
        const shelfId = parameter(row.id, "uuid");
        return [
          `SELECT ${shelfId} AS shelf_id, candidate.subject_type,
          candidate.subject_id, candidate.added_at
          FROM candidate_values candidate WHERE ${predicate}`,
        ];
      } catch {
        values.length = parameterCount;
        // Invalid legacy filters fail closed while direct membership remains usable.
        return [];
      }
    });
    const candidateFields = new Set<string>(
      sortLevelsForQuery(shelf.sortLevels),
    );
    for (const row of rows) {
      const parsed = shelfExpressionSchemaExport.safeParse(
        row.membershipExpression,
      );
      if (parsed.success) collectRuleFields(parsed.data, candidateFields);
    }
    const sourceFilterSql = sourceFilter
      ? sourceFilter === "direct"
        ? "AND member.has_direct"
        : sourceFilter === "inherited"
          ? "AND member.has_inherited"
          : sourceFilter === "all"
            ? ""
            : `AND '${sourceFilter}' = ANY(member.sources)`
      : "";
    const sortLevels = (shelf.sortLevels ?? []) as ShelfSortLevel[];
    const sortColumns: Record<ShelfSortLevel["field"], string> = {
      title: "member.title",
      addedAt: "member.added_at",
      updatedAt: "member.updated_at",
      creator: "member.creator",
      releaseDate: "member.release_date",
      status: "member.status",
      manualOrder: "member.sort_order",
    };
    const sortSql = sortLevels.length
      ? `${sortLevels.map((level) => `${sortColumns[level.field]} ${level.order.toUpperCase()} NULLS LAST`).join(", ")}, member.subject_type ASC, member.subject_id ASC`
      : "member.sort_order ASC, member.added_at ASC, member.subject_type ASC, member.subject_id ASC";
    const offset = query.cursor ? Number(query.cursor) : 0;
    const limitParam = parameter(query.limit + 1, "int");
    const offsetParam = parameter(offset, "int");
    const allowedTypes = new Set<string>();
    for (const path of pathRows) {
      for (const t of path.allowed_types) allowedTypes.add(t);
    }
    const candidateCtes = buildCandidateValuesCtes(
      "$1",
      candidateFields,
      undefined,
      {
        allowedSubjectTypes: allowedTypes,
        restrictToManualShelfIdsParam:
          ruleSelects.length === 0 ? reachableIds : undefined,
      },
    );
    const ruleCte = ruleSelects.length
      ? `rule_refs AS (${ruleSelects.join(" UNION ALL ")})`
      : "rule_refs AS (SELECT NULL::uuid AS shelf_id, NULL::text AS subject_type, NULL::text AS subject_id, NULL::timestamptz AS added_at WHERE false)";
    const sourceFilterMode = sourceFilter === "direct";
    const subjectFilterSql = subjectRefs
      ? `AND (member.subject_type, member.subject_id::text) IN (
          SELECT subject_type, subject_id
          FROM unnest(${parameter(
            subjectRefs.map((ref) => ref.subjectType),
            "text[]",
          )},
                      ${parameter(
                        subjectRefs.map((ref) => ref.subjectId),
                        "text[]",
                      )}) AS selected(subject_type, subject_id)
        )`
      : "";
    const membershipSql = `WITH ${candidateCtes}, paths AS (
         SELECT * FROM jsonb_to_recordset(${pathsParam}) AS p(
           shelf_path uuid[], allowed_types text[], order_path integer[], path_rank integer
         )
       ), manual_refs AS (
         SELECT shelf_id, subject_type, subject_id, sort_order, added_at, 'manual'::text AS source
         FROM shelf_items WHERE shelf_id = ANY(${reachableIds})
       ), ${ruleCte}, local_refs AS (
         SELECT * FROM manual_refs
         UNION ALL
         SELECT shelf_id, subject_type, subject_id, 9223372036854775807::bigint, added_at, 'rule'::text
         FROM rule_refs
       ), path_refs AS (
         SELECT local_membership.shelf_id, local_membership.subject_type,
           local_membership.subject_id, local_membership.sort_order,
           local_membership.added_at, local_membership.source, paths.order_path, paths.path_rank,
           local_membership.shelf_id = ${rootId} AS is_direct,
           cardinality(paths.shelf_path) > 1 AS is_inherited,
           candidate.title, candidate.updated_at, candidate.creator,
           candidate.release_date, candidate.status
         FROM local_refs local_membership
         JOIN paths ON local_membership.shelf_id = ANY(paths.shelf_path)
         JOIN candidate_values candidate
           ON candidate.subject_type = local_membership.subject_type AND candidate.subject_id = local_membership.subject_id
         WHERE local_membership.subject_type = ANY(paths.allowed_types)
           AND (local_membership.shelf_id <> ${rootId} OR cardinality(paths.shelf_path) = 1)
           AND NOT EXISTS (
             SELECT 1 FROM shelf_excluded_items exclusion
             WHERE exclusion.shelf_id = ANY(paths.shelf_path)
               AND exclusion.subject_type = local_membership.subject_type
               AND exclusion.subject_id = local_membership.subject_id
           )
       ), grouped_members AS (
         SELECT subject_type, subject_id, min(added_at) AS added_at,
           min(sort_order) FILTER (WHERE is_direct) AS direct_order,
           min(path_rank) AS path_rank,
           bool_or(is_direct) AS has_direct,
           bool_or(is_inherited) AS has_inherited,
           min(title) AS title,
           max(updated_at) AS updated_at,
           min(creator) AS creator,
           min(release_date) AS release_date,
           min(status) AS status,
           array_remove(ARRAY[
             CASE WHEN bool_or(source = 'manual') THEN 'manual'::text END,
             CASE WHEN bool_or(source = 'rule') THEN 'rule'::text END,
             CASE WHEN bool_or(is_inherited) THEN 'inherited'::text END
           ], NULL) AS sources
         FROM path_refs
         GROUP BY subject_type, subject_id
       ), member_values AS (
         SELECT grouped.*,
           coalesce(grouped.direct_order,
             2147483648::bigint + grouped.path_rank * 1000000 +
             row_number() OVER (ORDER BY grouped.path_rank, grouped.subject_type, grouped.subject_id)
           ) AS sort_order
         FROM grouped_members grouped
       ), filtered_members AS (
         SELECT member.* FROM member_values member WHERE true ${sourceFilterSql} ${subjectFilterSql}
       ), page_items AS (
         SELECT member.*, row_number() OVER (ORDER BY ${sortSql}) AS page_order
         FROM filtered_members member
         ORDER BY ${sortSql}
         LIMIT ${limitParam} OFFSET ${offsetParam}
       )
       SELECT (SELECT count(*) FROM filtered_members)::text AS total,
         coalesce((SELECT jsonb_agg(jsonb_build_object(
           'subjectType', subject_type,
           'subjectId', subject_id,
           'sortOrder', sort_order,
           'addedAt', added_at,
           'membershipSources', CASE WHEN ${sourceFilterMode ? "true" : "false"}
             THEN array_remove(sources, 'inherited') ELSE sources END
          ) ORDER BY page_order) FROM page_items WHERE page_order <= ${offsetParam} + ${query.limit}), '[]'::jsonb) AS page_items`;
    const { rows: result } = await this.db.$client.query<{
      total: string;
      page_items: Array<{
        subjectType: string;
        subjectId: string;
        sortOrder: number;
        addedAt: string;
        membershipSources: ShelfMembershipSource[];
      }>;
    }>(membershipSql, values);
    const total = Number(result[0]?.total ?? 0);
    const items = (result[0]?.page_items ?? []).map((item) => ({
      subjectType: item.subjectType,
      subjectId: item.subjectId,
      sortOrder: Number(item.sortOrder),
      addedAt: new Date(item.addedAt),
      membershipSources: item.membershipSources,
    }));
    return {
      items,
      total,
      ...(offset + items.length < total
        ? { nextCursor: String(offset + query.limit) }
        : {}),
    };
  }

  async getUnifiedMembership(
    userId: string,
    shelf: typeof schema.shelves.$inferSelect,
    sourceFilter?: ShelfMembershipFilter,
    canReadShared = true,
  ): Promise<UnifiedShelfMember[]> {
    const paths = await listVisibleShelfPaths(
      this.db,
      userId,
      shelf.id,
      canReadShared,
    );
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
