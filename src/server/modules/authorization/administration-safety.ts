import { sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import {
  ALL_PERMISSIONS,
  type Permission,
} from "../../../shared/permissions.js";
import { ForbiddenError } from "../../../shared/errors.js";

/** Serialize account/role changes across replicas, including final-admin checks. */
export async function accessMutation<T>(
  db: Database,
  work: (tx: Database) => Promise<T>,
) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(1178949976)`);
    const database = tx as unknown as Database;
    const before = await effectiveAdministratorCount(database);
    const result = await work(database);
    if (before > 0 && (await effectiveAdministratorCount(database)) === 0)
      throw new ForbiddenError(
        "Cannot remove the final active effective instance administrator",
      );
    return result;
  });
}
async function effectiveAdministratorCount(db: Database) {
  const rows = await db.execute(sql`SELECT count(*)::int n FROM(
    SELECT u.id FROM users u JOIN user_roles ur ON ur.user_id=u.id
    JOIN role_permissions rp ON rp.role_id=ur.role_id JOIN permissions p ON p.id=rp.permission_id
    WHERE u.disabled_at IS NULL GROUP BY u.id HAVING count(DISTINCT p.key) FILTER(WHERE p.key=ANY(${sql.param(ALL_PERMISSIONS)}::text[]))=${ALL_PERMISSIONS.length}
  ) administrators`);
  return Number(rows.rows[0]?.n ?? 0);
}
export async function grantedPermissions(
  db: Database,
  id: string,
): Promise<Set<string>> {
  const result = await db.execute(
    sql`SELECT DISTINCT p.key FROM users u JOIN user_roles ur ON ur.user_id=u.id JOIN role_permissions rp ON rp.role_id=ur.role_id JOIN permissions p ON p.id=rp.permission_id WHERE u.id=${id} AND u.disabled_at IS NULL`,
  );
  return new Set(result.rows.map((r) => String(r.key)));
}
export async function requireCurrentGrant(
  db: Database,
  actor: string,
  permission: Permission,
) {
  const grants = await grantedPermissions(db, actor);
  if (!grants.has(permission))
    throw new ForbiddenError("Administrative permission has been revoked");
  return grants;
}
export function assertGrantable(
  grants: Set<string>,
  permissions: Iterable<string>,
) {
  if ([...permissions].some((p) => !grants.has(p)))
    throw new ForbiddenError(
      "Cannot manage or grant access beyond your effective permissions",
    );
}
