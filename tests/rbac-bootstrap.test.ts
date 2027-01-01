import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { createPool, createDb } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { generateId } from "../src/server/security/crypto.js";
import { bootstrapRbac } from "../src/server/db/bootstrap.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { ensureTestUser } from "./helpers/test-user.js";

const DATABASE_URL = testDatabaseUrl();

describe("RBAC bootstrap repair", () => {
  let pool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await bootstrapRbac(db);
    const admin = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    if (!admin) throw new Error("Bootstrap must create the administrator role");
    // Test repair on an initialized instance; the first user of an empty
    // installation is deliberately promoted to administrator instead.
    await ensureTestUser(db, `bootstrap-existing-${generateId()}@test.local`, {
      roleId: admin.id,
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("assigns a role to users with no role assignments", async () => {
    const db = createDb(pool);
    const userId = generateId();
    const email = `bootstrap-${generateId()}@test.local`;

    await db.delete(schema.users).where(eq(schema.users.email, email));
    await db.insert(schema.users).values({
      id: userId,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2081",
      profileHandle: `boot${generateId().slice(0, 8)}`,
      displayName: "Bootstrap User",
      passwordHash: await hash("password123"),
    });

    await bootstrapRbac(db);

    const roleNames = await db
      .select({ name: schema.roles.name })
      .from(schema.userRoles)
      .innerJoin(schema.roles, eq(schema.userRoles.roleId, schema.roles.id))
      .where(eq(schema.userRoles.userId, userId));

    expect(roleNames.length).toBeGreaterThan(0);
    expect(roleNames.map((r) => r.name)).toContain(ROLE_NAMES.MEMBER);

    await db.delete(schema.users).where(eq(schema.users.id, userId));
  });

  it("promotes oldest user when installation has no admin", async () => {
    const db = createDb(pool);
    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    expect(adminRole).toBeTruthy();
    if (!adminRole) return;

    const userId = generateId();
    const email = `bootstrap-admin-${generateId()}@test.local`;
    await db.delete(schema.users).where(eq(schema.users.email, email));
    await db.insert(schema.users).values({
      id: userId,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2082",
      profileHandle: `badmin${generateId().slice(0, 8)}`,
      displayName: "Bootstrap Admin",
      passwordHash: await hash("password123"),
      createdAt: new Date("2020-01-01"),
    });

    await db
      .delete(schema.userRoles)
      .where(eq(schema.userRoles.roleId, adminRole.id));

    await bootstrapRbac(db);

    const roles = await db
      .select({ name: schema.roles.name })
      .from(schema.userRoles)
      .innerJoin(schema.roles, eq(schema.userRoles.roleId, schema.roles.id))
      .where(eq(schema.userRoles.userId, userId));

    expect(roles.map((r) => r.name)).toContain(ROLE_NAMES.ADMIN);

    await db.delete(schema.users).where(eq(schema.users.id, userId));
    await bootstrapRbac(db);
  });
});
