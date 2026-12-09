import { eq, inArray, sql } from "drizzle-orm";
import { createHash, randomUUID } from "node:crypto";
import {
  accessMutation,
  assertGrantable,
  requireCurrentGrant,
} from "./administration-safety.js";
import { roleDocumentSchema } from "../../../shared/access-administration.js";
import { AuditService } from "../audit/service.js";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  ALL_PERMISSIONS,
  PERMISSIONS,
  ROLE_NAMES,
  type Permission,
} from "../../../shared/permissions.js";

export interface RoleWithPermissions {
  token?: string;
  id: string;
  name: string;
  description: string | null;
  createdAt: Date;
  permissions: string[];
}

export class RoleAdminService {
  constructor(
    private readonly db: Database,
    private guarded = false,
  ) {}
  private token(role: RoleWithPermissions) {
    return createHash("sha256")
      .update(
        JSON.stringify({
          name: role.name,
          description: role.description,
          permissions: [...role.permissions].sort(),
        }),
      )
      .digest("hex");
  }
  async impact(name: string) {
    const role = await this.getRole(name);
    const result = await this.db.execute(
      sql`SELECT count(*)::int users FROM user_roles WHERE role_id=${role.id}`,
    );
    return {
      token: this.token(role),
      assignedUsers: Number(result.rows[0]?.users ?? 0),
      builtIn: Object.values(ROLE_NAMES).includes(name as never),
    };
  }
  async create(raw: unknown, actorId: string): Promise<RoleWithPermissions> {
    if (!this.guarded)
      return accessMutation(this.db, (tx) =>
        new RoleAdminService(tx, true).create(raw, actorId),
      );
    const input = roleDocumentSchema.parse(raw),
      grants = await requireCurrentGrant(
        this.db,
        actorId,
        PERMISSIONS.ROLES_WRITE,
      );
    assertGrantable(grants, input.permissions);
    if (
      input.permissions.some((p) => !ALL_PERMISSIONS.includes(p as Permission))
    )
      throw new ValidationError("Unknown permission keys");
    if ((await this.db.select().from(schema.roles)).length >= 128)
      throw new ValidationError("Role catalog limit reached");
    if (
      await this.db.query.roles.findFirst({
        where: eq(schema.roles.name, input.name),
      })
    )
      throw new ValidationError("Role already exists");
    await this.db.insert(schema.roles).values({
      id: randomUUID(),
      name: input.name,
      description: input.description,
    });
    await this.setRolePermissions(input.name, input.permissions, actorId);
    await new AuditService(this.db).log(
      actorId,
      "role.created",
      { permissions: input.permissions },
      undefined,
      "role",
      input.name,
    );
    return this.getRole(input.name);
  }
  async remove(name: string, actorId: string, token: string): Promise<void> {
    if (!this.guarded)
      return accessMutation(this.db, (tx) =>
        new RoleAdminService(tx, true).remove(name, actorId, token),
      );
    const grants = await requireCurrentGrant(
        this.db,
        actorId,
        PERMISSIONS.ROLES_WRITE,
      ),
      role = await this.getRole(name),
      impact = await this.impact(name);
    assertGrantable(grants, role.permissions);
    if (impact.builtIn)
      throw new ForbiddenError("Built-in roles cannot be removed");
    if (token !== impact.token)
      throw new ConflictError("Role changed; preview again");
    if (impact.assignedUsers)
      throw new ValidationError(
        "Reassign users before removing an assigned role",
      );
    await this.db
      .delete(schema.rolePermissions)
      .where(eq(schema.rolePermissions.roleId, role.id));
    await this.db.delete(schema.roles).where(eq(schema.roles.id, role.id));
    await new AuditService(this.db).log(
      actorId,
      "role.deleted",
      {},
      undefined,
      "role",
      name,
    );
  }

  private async loadPermissionsForRole(roleId: string): Promise<string[]> {
    const rows = await this.db
      .select({ key: schema.permissions.key })
      .from(schema.rolePermissions)
      .innerJoin(
        schema.permissions,
        eq(schema.rolePermissions.permissionId, schema.permissions.id),
      )
      .where(eq(schema.rolePermissions.roleId, roleId));
    return rows.map((r) => r.key);
  }

  async listRolesWithPermissions(): Promise<RoleWithPermissions[]> {
    const roles = await this.db.select().from(schema.roles);
    const result: RoleWithPermissions[] = [];
    for (const role of roles) {
      result.push({
        ...role,
        permissions: await this.loadPermissionsForRole(role.id),
      });
    }
    return result
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((role) => ({ ...role, token: this.token(role) }));
  }

  async getRole(name: string): Promise<RoleWithPermissions> {
    const role = await this.db.query.roles.findFirst({
      where: eq(schema.roles.name, name),
    });
    if (!role) throw new NotFoundError("Role not found");

    return {
      ...role,
      permissions: await this.loadPermissionsForRole(role.id),
    };
  }

  async setRolePermissions(
    roleName: string,
    permissionKeys: string[],
    actorId: string,
    token?: string,
  ): Promise<RoleWithPermissions> {
    if (!this.guarded)
      return accessMutation(this.db, (tx) =>
        new RoleAdminService(tx, true).setRolePermissions(
          roleName,
          permissionKeys,
          actorId,
          token,
        ),
      );
    const grants = await requireCurrentGrant(
      this.db,
      actorId,
      PERMISSIONS.ROLES_WRITE,
    );
    const current = await this.getRole(roleName);
    if (token && token !== this.token(current))
      throw new ConflictError("Role changed; preview again");
    assertGrantable(grants, [...current.permissions, ...permissionKeys]);
    if (roleName === ROLE_NAMES.ADMIN) {
      throw new ForbiddenError("Admin role permissions cannot be modified");
    }

    const role = await this.db.query.roles.findFirst({
      where: eq(schema.roles.name, roleName),
    });
    if (!role) throw new NotFoundError("Role not found");

    const uniqueKeys = [...new Set(permissionKeys)];
    const invalid = uniqueKeys.filter(
      (key) => !ALL_PERMISSIONS.includes(key as Permission),
    );
    if (invalid.length > 0) {
      throw new ValidationError("Unknown permission keys", { invalid });
    }

    const permissionRows =
      uniqueKeys.length > 0
        ? await this.db
            .select({ id: schema.permissions.id, key: schema.permissions.key })
            .from(schema.permissions)
            .where(inArray(schema.permissions.key, uniqueKeys))
        : [];

    if (permissionRows.length !== uniqueKeys.length) {
      throw new ValidationError("One or more permission keys were not found");
    }

    await this.db
      .delete(schema.rolePermissions)
      .where(eq(schema.rolePermissions.roleId, role.id));

    for (const perm of permissionRows) {
      await this.db.insert(schema.rolePermissions).values({
        roleId: role.id,
        permissionId: perm.id,
      });
    }

    await new AuditService(this.db).log(
      actorId,
      "role.permissions.updated",
      { permissions: uniqueKeys },
      undefined,
      "role",
      roleName,
    );
    return this.getRole(roleName);
  }
}
