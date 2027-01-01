import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";

const DATABASE_URL = testDatabaseUrl();

describe("Wave 6 Shared Rating System (User-Owned, Canonical Fractional, Advanced CAWPILE)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let storageDir = "";
  let adminCookie = "";
  let userACookie = "";
  let userBCookie = "";
  let userAId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-ratings-w6-"),
    );
    process.env.STORAGE_ROOT = storageDir;

    const initPool = createPool(DATABASE_URL);
    const db = createDb(initPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);
    await initPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;

    const createAndLogin = async (
      email: string,
      username: string,
      roleName: string,
    ) => {
      const id = generateId();
      await ctx.db.delete(schema.users).where(eq(schema.users.email, email));
      await ctx.db.insert(schema.users).values({
        id,
        email,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "7027",
        profileHandle: username,
        displayName: username,
        passwordHash: await hash("Password123!"),
        locale: "en",
      });
      const role = await ctx.db.query.roles.findFirst({
        where: eq(schema.roles.name, roleName),
      });
      if (role) {
        await ctx.db
          .insert(schema.userRoles)
          .values({ userId: id, roleId: role.id })
          .onConflictDoNothing();
      }
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        payload: { email, password: "Password123!" },
      });
      expect(login.statusCode).toBe(200);
      return { id, cookie: login.headers["set-cookie"] as string };
    };

    const admin = await createAndLogin(
      "w6-ratings-admin@test.local",
      "w6_ratings_admin",
      ROLE_NAMES.ADMIN,
    );
    adminCookie = admin.cookie;
    const userA = await createAndLogin(
      "w6-ratings-a@test.local",
      "w6_ratings_a",
      ROLE_NAMES.MEMBER,
    );
    userAId = userA.id;
    userACookie = userA.cookie;
    const userB = await createAndLogin(
      "w6-ratings-b@test.local",
      "w6_ratings_b",
      ROLE_NAMES.MEMBER,
    );
    userBCookie = userB.cookie;
  });

  afterAll(async () => {
    await app?.close();
    if (storageDir) {
      await fs.rm(storageDir, { recursive: true, force: true });
    }
  });

  it("supports user-owned rating preferences with per-module overrides, non-destructive scale switches, and comparable cross-user aggregates", async () => {
    // Admin sets default for new users to 10_point
    const adminDef = await app.inject({
      method: "PUT",
      url: "/api/v1/admin/ratings/user-defaults",
      headers: { cookie: adminCookie },
      payload: { mode: "simple", simpleScale: "10_point", moduleOverrides: {} },
    });
    expect(adminDef.statusCode).toBe(200);

    // User B (who has not customized) inherits admin default 10_point
    const userBPref = await app.inject({
      method: "GET",
      url: "/api/v1/account/rating-preferences",
      headers: { cookie: userBCookie },
    });
    expect(userBPref.json().data.simpleScale).toBe("10_point");

    // User A sets their own preference: 5_star_half globally, 10_point override for TV
    const userAPref = await app.inject({
      method: "PUT",
      url: "/api/v1/account/rating-preferences",
      headers: { cookie: userACookie },
      payload: {
        mode: "simple",
        simpleScale: "5_star_half",
        moduleOverrides: { tv: { simpleScale: "10_point" } },
      },
    });
    expect(userAPref.statusCode).toBe(200);
    expect(userAPref.json().data.simpleScale).toBe("5_star_half");
    expect(userAPref.json().data.moduleOverrides.tv.simpleScale).toBe(
      "10_point",
    );

    const movieId = await ctx.movies.createMovie({ title: "Past Lives" });

    // User A rates 4.5 stars (canonical 90)
    const rateA = await app.inject({
      method: "PUT",
      url: `/api/v1/ratings/movie/${movieId}`,
      headers: { cookie: userACookie },
      payload: { mode: "simple", scale: "5_star_half", value: 4.5 },
    });
    expect(rateA.statusCode).toBe(200);
    expect(rateA.json().data.userRating.canonicalScore).toBe(90);
    expect(rateA.json().data.userRating.starValue).toBe(4.5);

    // User A switches preference to 5_star_whole -> existing 4.5 (canonical 90) is NOT destructively rounded!
    await app.inject({
      method: "PUT",
      url: "/api/v1/account/rating-preferences",
      headers: { cookie: userACookie },
      payload: { simpleScale: "5_star_whole" },
    });
    const afterSwitch = await app.inject({
      method: "GET",
      url: `/api/v1/ratings/movie/${movieId}`,
      headers: { cookie: userACookie },
    });
    expect(afterSwitch.json().data.userRating.canonicalScore).toBe(90);
    expect(afterSwitch.json().data.userRating.starValue).toBe(4.5);

    // User B rates 8/10 (canonical 80) -> aggregate across User A (90) & User B (80) is canonical 85 (4.25 stars)!
    const rateB = await app.inject({
      method: "PUT",
      url: `/api/v1/ratings/movie/${movieId}`,
      headers: { cookie: userBCookie },
      payload: { mode: "simple", scale: "10_point", value: 8 },
    });
    expect(rateB.statusCode).toBe(200);
    expect(rateB.json().data.aggregate).toEqual({
      count: 2,
      averageCanonicalScore: 85,
      averageStarValue: 4.25,
    });
  });

  it("supports CAWPILE advanced templates, immutable historical revisions, manual overrides, cross-user auth, and external sync precision preservation", async () => {
    // Built-in starter templates exist for movies, tv, and books
    const builtIns = await app.inject({
      method: "GET",
      url: "/api/v1/rating-templates?moduleId=movies",
      headers: { cookie: userACookie },
    });
    expect(builtIns.statusCode).toBe(200);
    expect(
      builtIns.json().data.some((t: { isBuiltIn: boolean }) => t.isBuiltIn),
    ).toBe(true);

    // User A creates a custom weighted film template
    const createTpl = await app.inject({
      method: "POST",
      url: "/api/v1/rating-templates",
      headers: { cookie: userACookie },
      payload: {
        moduleId: "movies",
        name: "My Cinema Rubric",
        criteria: [
          {
            key: "story",
            name: "Story",
            weight: 2,
            minScore: 1,
            maxScore: 10,
            displayOrder: 0,
          },
          {
            key: "visuals",
            name: "Visuals",
            weight: 1,
            minScore: 1,
            maxScore: 10,
            displayOrder: 1,
          },
          {
            key: "sound",
            name: "Sound",
            weight: 1,
            minScore: 1,
            maxScore: 10,
            displayOrder: 2,
          },
        ],
      },
    });
    expect(createTpl.statusCode, createTpl.body).toBe(201);
    const tplId = createTpl.json().data.id as string;
    const rev1Id = createTpl.json().data.currentRevisionId as string;

    // Cross-user authorization: User B cannot edit or use User A's private template
    const userBEdit = await app.inject({
      method: "PATCH",
      url: `/api/v1/rating-templates/${tplId}`,
      headers: { cookie: userBCookie },
      payload: { name: "Hijacked" },
    });
    expect(userBEdit.statusCode).toBe(403);

    const movieId = await ctx.movies.createMovie({ title: "Arrival" });

    // User A saves advanced rating: (9*2 + 8*1 + 9*1) / 4 = 35/4 = 8.75 -> canonical 87.5!
    const advSave = await app.inject({
      method: "PUT",
      url: `/api/v1/ratings/movie/${movieId}`,
      headers: { cookie: userACookie },
      payload: {
        mode: "advanced",
        templateId: tplId,
        criteriaScores: { story: 9, visuals: 8, sound: 9 },
      },
    });
    expect(advSave.statusCode, advSave.body).toBe(200);
    expect(advSave.json().data.userRating.canonicalScore).toBe(87.5);
    expect(advSave.json().data.userRating.advanced.templateRevisionId).toBe(
      rev1Id,
    );
    expect(advSave.json().data.userRating.advanced.criteria).toHaveLength(3);

    // User A edits template to add a 4th criterion -> creates v2 revision!
    const editTpl = await app.inject({
      method: "PATCH",
      url: `/api/v1/rating-templates/${tplId}`,
      headers: { cookie: userACookie },
      payload: {
        criteria: [
          {
            key: "story",
            name: "Story",
            weight: 1,
            minScore: 1,
            maxScore: 10,
            displayOrder: 0,
          },
          {
            key: "visuals",
            name: "Visuals",
            weight: 1,
            minScore: 1,
            maxScore: 10,
            displayOrder: 1,
          },
          {
            key: "sound",
            name: "Sound",
            weight: 1,
            minScore: 1,
            maxScore: 10,
            displayOrder: 2,
          },
          {
            key: "acting",
            name: "Acting",
            weight: 1,
            minScore: 1,
            maxScore: 10,
            displayOrder: 3,
          },
        ],
      },
    });
    expect(editTpl.statusCode).toBe(200);
    expect(editTpl.json().data.versionNumber).toBe(2);

    // Historical rating on Arrival STILL points to v1 revision with 3 criteria & 87.5 canonical score!
    const historical = await app.inject({
      method: "GET",
      url: `/api/v1/ratings/movie/${movieId}`,
      headers: { cookie: userACookie },
    });
    expect(historical.json().data.userRating.canonicalScore).toBe(87.5);
    expect(
      historical.json().data.userRating.advanced.templateVersionNumber,
    ).toBe(1);
    expect(historical.json().data.userRating.advanced.criteria).toHaveLength(3);

    // External sync precision preservation: incoming Trakt integer 9/10 (rounded equivalent of 8.75)
    // must NOT overwrite Feylore's more precise 87.5 rating!
    const syncResult = await ctx.userRatings.saveSimpleRating(
      userAId,
      "movie",
      movieId,
      {
        mode: "simple",
        scale: "10_point",
        value: 9,
        externalProvenance: {
          provider: "trakt",
          originalValue: 9,
          originalScale: "10_point",
          syncedAt: new Date().toISOString(),
        },
      },
      { preserveMorePreciseLocal: true },
    );
    expect(syncResult.saved).toBe(false);
    expect(syncResult.summary.userRating?.canonicalScore).toBe(87.5);
  });
});
