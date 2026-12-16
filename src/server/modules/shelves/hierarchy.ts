import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import type { ShelfScopeId } from "../../../shared/shelf-scopes.js";
import { ValidationError } from "../../../shared/errors.js";
import { SHELF_HIERARCHY_ADVISORY_LOCK } from "../../db/advisory-locks.js";

export const SHELF_HIERARCHY_MAX_DEPTH = 4;
type ShelfTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export interface ShelfHierarchyPath {
  shelfIds: string[];
  scopes: ShelfScopeId[];
  order: number[];
}

export async function lockShelfHierarchy(tx: ShelfTransaction) {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(${SHELF_HIERARCHY_ADVISORY_LOCK})`,
  );
}

export async function validateShelfRelationship(
  tx: ShelfTransaction,
  parentShelfId: string,
  childShelfId: string,
  maxDepth: number,
): Promise<void> {
  const result = await tx.execute(sql`
    WITH RECURSIVE
    reachable(shelf_id) AS (
      SELECT ${childShelfId}::uuid
      UNION
      SELECT relationship.child_shelf_id
      FROM reachable
      JOIN shelf_relationships AS relationship
        ON relationship.parent_shelf_id = reachable.shelf_id
    ),
    ancestors(shelf_id, depth) AS (
      SELECT ${parentShelfId}::uuid, 0
      UNION
      SELECT relationship.parent_shelf_id, ancestors.depth + 1
      FROM ancestors
      JOIN shelf_relationships AS relationship
        ON relationship.child_shelf_id = ancestors.shelf_id
      WHERE ancestors.depth < ${SHELF_HIERARCHY_MAX_DEPTH}
    ),
    descendants(shelf_id, depth) AS (
      SELECT ${childShelfId}::uuid, 0
      UNION
      SELECT relationship.child_shelf_id, descendants.depth + 1
      FROM descendants
      JOIN shelf_relationships AS relationship
        ON relationship.parent_shelf_id = descendants.shelf_id
      WHERE descendants.depth < ${SHELF_HIERARCHY_MAX_DEPTH}
    )
    SELECT
      EXISTS (SELECT 1 FROM reachable WHERE shelf_id = ${parentShelfId}::uuid) AS cycle,
      COALESCE((SELECT max(ancestors.depth + 1 + descendants.depth)
                FROM ancestors CROSS JOIN descendants), 0)::int AS max_depth
  `);
  const row = result.rows[0] as
    { cycle: boolean; max_depth: number } | undefined;
  if (row?.cycle)
    throw new ValidationError("Shelf relationship would create a cycle");
  if (!row || row.max_depth > maxDepth) {
    throw new ValidationError(
      "Shelf relationship exceeds the configured nesting limit",
      {
        maximumDepth: maxDepth,
      },
    );
  }
}

export async function listVisibleShelfPaths(
  db: Database,
  userId: string,
  rootShelfId: string,
): Promise<ShelfHierarchyPath[]> {
  const result = await db.execute(sql`
    WITH RECURSIVE visible_paths(shelf_id, depth, shelf_path, scope_path, order_path) AS (
      SELECT shelf.id, 0, ARRAY[shelf.id], ARRAY[shelf.scope], ARRAY[]::int[]
      FROM shelves AS shelf
      WHERE shelf.id = ${rootShelfId}::uuid
      UNION ALL
      SELECT child.id, visible_paths.depth + 1,
             visible_paths.shelf_path || child.id,
             visible_paths.scope_path || child.scope,
             visible_paths.order_path || relationship.sort_order
      FROM visible_paths
      JOIN shelf_relationships AS relationship
        ON relationship.parent_shelf_id = visible_paths.shelf_id
      JOIN shelves AS child ON child.id = relationship.child_shelf_id
      WHERE visible_paths.depth < ${SHELF_HIERARCHY_MAX_DEPTH}
        AND NOT child.id = ANY(visible_paths.shelf_path)
        AND (
          child.owner_user_id = ${userId}::uuid
          OR child.visibility IN ('shared', 'collaborative')
          OR (
            child.visibility = 'club'
            AND EXISTS (
              SELECT 1 FROM club_members AS member
              WHERE member.club_id = child.club_id
                AND member.user_id = ${userId}::uuid
            )
          )
        )
    )
    SELECT shelf_path AS "shelfIds", scope_path AS scopes, order_path AS "order"
    FROM visible_paths
  `);
  return result.rows as unknown as ShelfHierarchyPath[];
}
