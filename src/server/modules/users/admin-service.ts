import { createHash } from "node:crypto";
import {
  accessMutation,
  assertGrantable,
  requireCurrentGrant,
} from "../authorization/administration-safety.js";
import { accountDeletionImpact } from "./deletion-impact.js";
import { AuditService } from "../audit/service.js";
import { administrationPageSchema } from "../../../shared/access-administration.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import { hash } from "@node-rs/argon2";
import { count, eq, max, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  ELEVATED_ROLES,
  RESTRICTIVE_ROLES,
  ROLE_NAMES,
  ROLE_PERMISSIONS,
} from "../../../shared/permissions.js";
import { AuthorizationService } from "../authorization/service.js";
import type { ProfileService } from "./profile-service.js";
import type { ApplicationConfigService } from "../settings/application-config-service.js";
import {
  allocateUserIdentity,
  persistProfileHandleClaim,
} from "./identity-allocation.js";

export interface AdminUserSummary {
  id: string;
  email: string;
  displayName: string;
  discriminator: string;
  profileHandle: string;
  disabledAt: Date | null;
  roleNames: string[];
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface AdminUserDetail extends AdminUserSummary {
  token: string;
  effectivePermissions: string[];
  hasPassword: boolean;
  oidcIdentityCount: number;
}

function roleCombinationWarnings(roleNames: string[]): string[] {
  const warnings: string[] = [];
  const hasElevated = roleNames.some((r) =>
    ELEVATED_ROLES.includes(r as (typeof ELEVATED_ROLES)[number]),
  );
  const hasRestrictive = roleNames.some((r) =>
    RESTRICTIVE_ROLES.includes(r as (typeof RESTRICTIVE_ROLES)[number]),
  );
  if (hasElevated && hasRestrictive) {
    warnings.push(
      "Restrictive and elevated roles combined; effective grants are a union.",
    );
  }
  return warnings;
}

export class UserAdminService {
  constructor(
    private readonly db: Database,
    private readonly authz: AuthorizationService,
    private readonly profiles: ProfileService,
    private readonly applicationConfig: ApplicationConfigService,
    private readonly guarded = false,
  ) {}

  private async loadRoleNames(userId: string): Promise<string[]> {
    return this.authz.loadUserRoleNames(userId);
  }

  private assertNotSelf(actorId: string, targetId: string, action: string) {
    if (actorId === targetId) {
      throw new ForbiddenError(`Cannot ${action} your own account`);
    }
  }

  private async assertUniqueEmail(email: string, excludeUserId?: string) {
    const normalized = email.trim().toLowerCase();
    const existing = await this.db.query.users.findFirst({
      where: sql`lower(${schema.users.email}) = ${normalized}`,
    });
    if (existing && existing.id !== excludeUserId) {
      throw new ConflictError("Email is already in use");
    }
  }

  private async assignRoles(userId: string, roleNames: string[]) {
    await this.db
      .delete(schema.userRoles)
      .where(eq(schema.userRoles.userId, userId));

    for (const roleName of new Set(roleNames)) {
      const role = await this.db.query.roles.findFirst({
        where: eq(schema.roles.name, roleName),
      });
      if (!role) throw new ValidationError("Unknown role");
      if (role) {
        await this.db
          .insert(schema.userRoles)
          .values({ userId, roleId: role.id });
      }
    }
  }

  private async revokeAllSessions(userId: string) {
    await this.db
      .delete(schema.sessions)
      .where(eq(schema.sessions.userId, userId));
  }

  async listUsers(raw: unknown = {}) {
    const q = administrationPageSchema.parse(raw);
    const result = await this.db
      .execute(sql`SELECT u.id,u.email,u.display_name AS "displayName",u.discriminator,u.profile_handle AS "profileHandle",u.disabled_at AS "disabledAt",u.created_at AS "createdAt",
      coalesce((SELECT jsonb_agg(r.name ORDER BY r.name) FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id),'[]') AS "roleNames",
      (SELECT max(s.created_at) FROM sessions s WHERE s.user_id=u.id) AS "lastLoginAt"
      FROM users u WHERE (${q.cursor ?? null}::uuid IS NULL OR u.id>${q.cursor ?? null}::uuid)
      AND (${q.status ?? null}::text IS NULL OR (u.disabled_at IS NOT NULL)=(${q.status ?? null}='disabled'))
      AND (${q.q}='' OR position(lower(${q.q}) in lower(u.display_name||'#'||u.discriminator||' '||u.profile_handle||' '||u.email||' '||u.id::text))>0)
      AND (${q.role ?? null}::text IS NULL OR EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=u.id AND r.name=${q.role ?? null}))
      ORDER BY u.id LIMIT ${q.limit + 1}`);
    return {
      data: result.rows.slice(0, q.limit),
      nextCursor:
        result.rows.length > q.limit
          ? String(result.rows[q.limit - 1].id)
          : null,
    };
  }

  async impact(id: string) {
    await this.getUser(id);
    return accountDeletionImpact(this.db, id);
  }
  private async roleGrant(names: string[], actor: string, baseline = false) {
    if (!names.length || names.length > 32)
      throw new ValidationError("Choose between one and 32 roles");
    const rows = await this.db.execute(
      sql`SELECT name FROM roles WHERE name=ANY(${sql.param(names)}::text[])`,
    );
    if (rows.rows.length !== new Set(names).size)
      throw new ValidationError("Unknown role");
    const permissions = await this.db.execute(
      sql`SELECT DISTINCT p.key FROM roles r JOIN role_permissions rp ON rp.role_id=r.id JOIN permissions p ON p.id=rp.permission_id WHERE r.name=ANY(${sql.param(names)}::text[])`,
    );
    if (
      baseline &&
      names.length === 1 &&
      names[0] === ROLE_NAMES.MEMBER &&
      permissions.rows.every((row) =>
        ROLE_PERMISSIONS.member.some((p) => p === row.key),
      )
    )
      return;
    const grants = await requireCurrentGrant(
      this.db,
      actor,
      PERMISSIONS.USERS_ROLES_ASSIGN,
    );
    assertGrantable(
      grants,
      permissions.rows.map((r) => String(r.key)),
    );
  }

  private async checkToken(id: string, token?: string) {
    if (token && token !== (await this.getUser(id)).token)
      throw new ConflictError("Account changed; reload and preview again");
  }
  async getUser(id: string): Promise<AdminUserDetail> {
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, id),
    });
    if (!user) throw new NotFoundError("User not found");

    const [oidcRow] = await this.db
      .select({ count: count() })
      .from(schema.userOidcIdentities)
      .where(eq(schema.userOidcIdentities.userId, id));

    const [loginRow] = await this.db
      .select({ lastLoginAt: max(schema.sessions.createdAt) })
      .from(schema.sessions)
      .where(eq(schema.sessions.userId, id));

    const effectivePermissions = [
      ...(await this.authz.loadUserPermissions(id)),
    ].sort();
    const roleNames = await this.loadRoleNames(id);
    return {
      token: createHash("sha256")
        .update(
          JSON.stringify({
            updatedAt: user.updatedAt,
            disabledAt: user.disabledAt,
            roleNames: [...roleNames].sort(),
            effectivePermissions,
          }),
        )
        .digest("hex"),
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      discriminator: user.discriminator,
      profileHandle: user.profileHandle,
      disabledAt: user.disabledAt,
      createdAt: user.createdAt,
      roleNames: await this.loadRoleNames(id),
      lastLoginAt: loginRow?.lastLoginAt ?? null,
      effectivePermissions,
      hasPassword: Boolean(user.passwordHash),
      oidcIdentityCount: oidcRow?.count ?? 0,
    };
  }

  async createUser(
    input: {
      email: string;
      displayName: string;
      password?: string;
      roleNames?: string[];
      locale?: string;
    },
    actorId: string,
  ): Promise<{ id: string; warnings: string[] }> {
    if (!this.guarded)
      return accessMutation(this.db, (tx) =>
        new UserAdminService(
          tx,
          new AuthorizationService(tx),
          this.profiles,
          this.applicationConfig,
          true,
        ).createUser(input, actorId),
      );
    await requireCurrentGrant(this.db, actorId, PERMISSIONS.USERS_WRITE);
    const email = input.email.trim().toLowerCase();
    await this.assertUniqueEmail(email);

    const roleNames = input.roleNames ?? [ROLE_NAMES.MEMBER];
    await this.roleGrant(roleNames, actorId, true);
    const locale =
      input.locale ?? (await this.applicationConfig.getDefaultLocale());

    const userId = generateId();
    const passwordHash = input.password ? await hash(input.password) : null;
    await this.db.transaction(async (tx) => {
      const ident = await allocateUserIdentity(tx, {
        userId,
        displayName: input.displayName,
        deferClaim: true,
      });

      await tx.insert(schema.users).values({
        id: userId,
        email,
        displayName: ident.displayName,
        displayNameNormalized: ident.displayNameNormalized,
        discriminator: ident.discriminator,
        profileHandle: ident.profileHandle,
        passwordHash,
        locale,
      });
      await persistProfileHandleClaim(tx, {
        userId,
        profileHandle: ident.profileHandle,
      });
      await tx.insert(schema.userPreferences).values({ userId });
    });
    await this.assignRoles(userId, roleNames);
    await this.db
      .update(schema.users)
      .set({ updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
    await new AuditService(this.db).log(
      actorId,
      "user.created",
      { roleNames },
      undefined,
      "user",
      userId,
    );

    return {
      id: userId,
      warnings: roleCombinationWarnings(roleNames),
    };
  }

  async updateUser(
    id: string,
    input: {
      email?: string;
      displayName?: string;
      password?: string;
    },
    actorId: string,
    token?: string,
  ): Promise<AdminUserDetail> {
    if (!this.guarded)
      return accessMutation(this.db, (tx) =>
        new UserAdminService(
          tx,
          new AuthorizationService(tx),
          this.profiles,
          this.applicationConfig,
          true,
        ).updateUser(id, input, actorId, token),
      );
    await this.checkToken(id, token);
    const actorGrants = await requireCurrentGrant(
      this.db,
      actorId,
      PERMISSIONS.USERS_WRITE,
    );
    assertGrantable(actorGrants, await this.authz.loadUserPermissions(id));
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, id),
    });
    if (!user) throw new NotFoundError("User not found");

    const updates: Partial<typeof schema.users.$inferInsert> = {
      updatedAt: new Date(),
    };

    if (input.email !== undefined) {
      const email = input.email.trim().toLowerCase();
      await this.assertUniqueEmail(email, id);
      updates.email = email;
    }
    if (input.displayName !== undefined) {
      const ident = await allocateUserIdentity(this.db, {
        userId: id,
        displayName: input.displayName,
        currentDiscriminator: user.discriminator,
        currentProfileHandle: user.profileHandle,
      });
      updates.displayName = ident.displayName;
      updates.displayNameNormalized = ident.displayNameNormalized;
      updates.discriminator = ident.discriminator;
      updates.profileHandle = ident.profileHandle;
    }
    if (input.password !== undefined) {
      updates.passwordHash = await hash(input.password);
    }

    if (Object.keys(updates).length > 1) {
      await this.db
        .update(schema.users)
        .set(updates)
        .where(eq(schema.users.id, id));
    }

    await new AuditService(this.db).log(
      actorId,
      "user.updated",
      {
        fields: Object.keys(input).filter((k) => k !== "password"),
        passwordChanged: input.password !== undefined,
      },
      undefined,
      "user",
      id,
    );
    if (input.password !== undefined) await this.revokeAllSessions(id);
    return this.getUser(id);
  }

  async setDisabled(
    id: string,
    disabled: boolean,
    actorId: string,
    token?: string,
  ): Promise<AdminUserDetail> {
    if (!this.guarded)
      return accessMutation(this.db, (tx) =>
        new UserAdminService(
          tx,
          new AuthorizationService(tx),
          this.profiles,
          this.applicationConfig,
          true,
        ).setDisabled(id, disabled, actorId, token),
      );
    await this.checkToken(id, token);
    const actorGrants = await requireCurrentGrant(
      this.db,
      actorId,
      PERMISSIONS.USERS_WRITE,
    );
    assertGrantable(actorGrants, await this.authz.loadUserPermissions(id));
    this.assertNotSelf(actorId, id, disabled ? "disable" : "enable");

    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, id),
    });
    if (!user) throw new NotFoundError("User not found");

    if (disabled) {
      await this.db.execute(
        sql`UPDATE job_runs SET cancel_requested_at=now() WHERE status='running' AND actor_user_id=${id}`,
      );
    }

    await this.db
      .update(schema.users)
      .set({
        disabledAt: disabled ? new Date() : null,
        disabledByUserId: disabled ? actorId : null,
        updatedAt: new Date(),
      })
      .where(eq(schema.users.id, id));

    if (disabled) {
      await this.revokeAllSessions(id);
    }
    await new AuditService(this.db).log(
      actorId,
      "user.availability.updated",
      { disabled },
      undefined,
      "user",
      id,
    );
    return this.getUser(id);
  }

  async deleteUser(id: string, actorId: string, token?: string): Promise<void> {
    if (!this.guarded)
      return accessMutation(this.db, (tx) =>
        new UserAdminService(
          tx,
          new AuthorizationService(tx),
          this.profiles,
          this.applicationConfig,
          true,
        ).deleteUser(id, actorId, token),
      );
    await this.checkToken(id, token);
    const actorGrants = await requireCurrentGrant(
      this.db,
      actorId,
      PERMISSIONS.USERS_WRITE,
    );
    assertGrantable(actorGrants, await this.authz.loadUserPermissions(id));
    this.assertNotSelf(actorId, id, "delete");
    if ((await this.impact(id)).deletionBlocked)
      throw new ConflictError(
        "Account has retained shared ownership or records; resolve these first or disable the account",
      );

    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, id),
    });
    if (!user) throw new NotFoundError("User not found");

    await this.db.delete(schema.users).where(eq(schema.users.id, id));
    await new AuditService(this.db).log(
      actorId,
      "user.deleted",
      {},
      undefined,
      "user",
      id,
    );
  }

  async setUserRoles(
    userId: string,
    roleNames: string[],
    actorId: string,
    token?: string,
  ): Promise<{ user: AdminUserDetail; warnings: string[] }> {
    if (!this.guarded)
      return accessMutation(this.db, (tx) =>
        new UserAdminService(
          tx,
          new AuthorizationService(tx),
          this.profiles,
          this.applicationConfig,
          true,
        ).setUserRoles(userId, roleNames, actorId, token),
      );
    await this.checkToken(userId, token);
    const actorGrants = await requireCurrentGrant(
      this.db,
      actorId,
      PERMISSIONS.USERS_ROLES_ASSIGN,
    );
    assertGrantable(actorGrants, await this.authz.loadUserPermissions(userId));
    const user = await this.db.query.users.findFirst({
      where: eq(schema.users.id, userId),
    });
    if (!user) throw new NotFoundError("User not found");

    if (roleNames.length === 0) {
      throw new ValidationError("At least one role is required");
    }

    await this.roleGrant(roleNames, actorId);
    await this.assignRoles(userId, roleNames);
    await this.db
      .update(schema.users)
      .set({ updatedAt: new Date() })
      .where(eq(schema.users.id, userId));
    await new AuditService(this.db).log(
      actorId,
      "user.roles.assigned",
      { roleNames },
      undefined,
      "user",
      userId,
    );

    return {
      user: await this.getUser(userId),
      warnings: roleCombinationWarnings(roleNames),
    };
  }
}
