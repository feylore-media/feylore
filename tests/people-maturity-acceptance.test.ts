import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { testDatabaseUrl } from "./helpers/test-database.js";
import { PersonActivityService } from "../src/server/modules/people/activity.js";
import { PersonEnrichmentService } from "../src/server/modules/people/enrichment.js";
import { parseReleases } from "../src/server/modules/subscriptions/feed.js";

const DATABASE_URL = testDatabaseUrl();

describe("People module maturity acceptance", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let db: ReturnType<typeof createDb>;
  let storageRoot = "";

  async function createUserAndLogin(
    email: string,
    username: string,
    roleName: string = ROLE_NAMES.MEMBER,
  ) {
    const id = generateId();
    await db.delete(schema.users).where(eq(schema.users.email, email));
    await db.insert(schema.users).values({
      id,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "7022",
      profileHandle: username,
      displayName: username,
      passwordHash: await hash("password123"),
    });
    const role = await db.query.roles.findFirst({
      where: eq(schema.roles.name, roleName),
    });
    if (role) {
      await db
        .insert(schema.userRoles)
        .values({ userId: id, roleId: role.id })
        .onConflictDoNothing();
    }
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email, password: "password123" },
    });
    const cookie = login.headers["set-cookie"] as string | string[];
    return {
      id,
      cookie: Array.isArray(cookie)
        ? cookie[0]!.split(";")[0]!
        : cookie.split(";")[0]!,
    };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "people-maturity-session-secret-1234567890";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-people-mat-"),
    );
    process.env.STORAGE_ROOT = storageRoot;

    const initPool = createPool(DATABASE_URL);
    const initDb = createDb(initPool);
    await migrate(initDb, { migrationsFolder: "./drizzle" });
    await seed(initDb);
    await initPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    pool = built.pool;
    db = createDb(pool);
  });

  afterAll(async () => {
    await app?.close();
    if (storageRoot) {
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  it("enforces core People availability, cross-domain permissions, and strict privacy isolation", async () => {
    const admin = await createUserAndLogin(
      "admin-people-mat@test.local",
      "adminpeoplemat",
      ROLE_NAMES.ADMIN,
    );
    const movieOnlyUser = await createUserAndLogin(
      "movie-only@test.local",
      "movieonly",
      ROLE_NAMES.MEMBER,
    );

    // Replace movieOnlyUser's role with a custom role having ONLY movies.read + files.read
    const customRoleId = generateId();
    await pool.query(
      `INSERT INTO roles (id, name, description) VALUES ($1, 'movie_viewer_test', 'Movies only') ON CONFLICT (name) DO NOTHING`,
      [customRoleId],
    );
    const roleRow = await pool.query(
      `SELECT id FROM roles WHERE name = 'movie_viewer_test'`,
    );
    const roleId = roleRow.rows[0].id as string;
    await pool.query(
      `INSERT INTO role_permissions (role_id, permission_id) SELECT $1, id FROM permissions WHERE key IN ('movies.read', 'files.read') ON CONFLICT DO NOTHING`,
      [roleId],
    );
    await pool.query(`DELETE FROM user_roles WHERE user_id = $1`, [
      movieOnlyUser.id,
    ]);
    await pool.query(
      `INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)`,
      [movieOnlyUser.id, roleId],
    );

    // Simulate legacy system_settings where "people" was omitted from modules.enabled
    await ctx.systemSettings.setEnabledModules(["books", "video"]);

    const movieId = await ctx.movies.createMovie({
      title: "Dune Acceptance",
      releaseDate: "2024-03-01",
    });
    await ctx.libraryMembership.ensureWorkMembership(
      movieOnlyUser.id,
      "movie",
      movieId,
    );
    await ctx.movies.setCredits(movieId, [
      { name: "Denis Villeneuve", role: "Director" },
      { name: "Rebecca Ferguson", role: "Actor", character: "Jessica" },
      {
        name: "Gaffer One",
        role: "Lighting Technician",
        department: "Lighting",
      },
    ]);

    // Create a private book for Admin only with the same person + an exclusive author
    const bookId = await ctx.books.createBook({ title: "Secret Cosmere Book" });
    await ctx.libraryMembership.ensureWorkMembership(admin.id, "book", bookId);
    await ctx.people.syncTargetCredits("book", bookId, [
      { name: "Rebecca Ferguson", role: "author", sortOrder: 0 },
      { name: "Brandon Sanderson", role: "author", sortOrder: 1 },
    ]);

    // 1. Movie-only user can access /people even without books.read and even if legacy settings omitted "people"
    const dirRes = await app.inject({
      method: "GET",
      url: "/api/v1/people?scope=all&excludeGroups=technical_crew",
      headers: { cookie: movieOnlyUser.cookie },
    });
    expect(dirRes.statusCode).toBe(200);
    const dirData = dirRes.json().data;
    const names = dirData.items.map((i: { name: string }) => i.name);
    expect(names).toContain("Denis Villeneuve");
    expect(names).toContain("Rebecca Ferguson");
    expect(names).not.toContain("Gaffer One");
    expect(names).not.toContain("Brandon Sanderson");

    // 2. Rebecca Ferguson's profile only shows Movie credits to movieOnlyUser
    const rebeccaSlug = dirData.items.find(
      (i: { name: string }) => i.name === "Rebecca Ferguson",
    ).slug;
    const profRes = await app.inject({
      method: "GET",
      url: `/api/v1/people/${rebeccaSlug}`,
      headers: { cookie: movieOnlyUser.cookie },
    });
    expect(profRes.statusCode).toBe(200);
    expect(profRes.json().data.creditCounts).toEqual({ movie: 1 });
    expect(profRes.json().data.credits).toHaveLength(1);

    // 3. Movie-only user can favorite, follow, and read links without books.read
    const favRes = await app.inject({
      method: "PUT",
      url: `/api/v1/people/${rebeccaSlug}/favorite`,
      headers: { cookie: movieOnlyUser.cookie },
      payload: { favorite: true },
    });
    expect(favRes.statusCode).toBe(200);

    const followRes = await app.inject({
      method: "PUT",
      url: `/api/v1/people/${rebeccaSlug}/follow`,
      headers: { cookie: movieOnlyUser.cookie },
      payload: { tracked: true, showInCalendar: true, notifyReleases: true },
    });
    expect(followRes.statusCode).toBe(200);

    const favDirRes = await app.inject({
      method: "GET",
      url: "/api/v1/people?scope=favorites",
      headers: { cookie: movieOnlyUser.cookie },
    });
    expect(favDirRes.statusCode).toBe(200);
    expect(
      favDirRes.json().data.items.map((i: { name: string }) => i.name),
    ).toEqual(["Rebecca Ferguson"]);

    // 4. Disabling video hides movie credits without deleting favorite/follow; re-enabling restores them
    await ctx.systemSettings.setEnabledModules(["books"]);
    const disabledProf = await app.inject({
      method: "GET",
      url: `/api/v1/people/${rebeccaSlug}`,
      headers: { cookie: movieOnlyUser.cookie },
    });
    expect(disabledProf.statusCode).toBe(200);
    expect(disabledProf.json().data.creditCounts).toEqual({});
    expect(disabledProf.json().data.favorite).toBe(true);
    expect(disabledProf.json().data.tracked).toBe(true);

    await ctx.systemSettings.setEnabledModules(["books", "video"]);

    // 5. Global person: search respects visibility
    const searchRes = await app.inject({
      method: "GET",
      url: "/api/v1/search?q=person:Rebecca",
      headers: { cookie: movieOnlyUser.cookie },
    });
    expect(searchRes.statusCode).toBe(200);
    expect(searchRes.json().data).toHaveLength(1);
    expect(searchRes.json().data[0].href).toBe(`/people/${rebeccaSlug}`);

    const hiddenSearch = await app.inject({
      method: "GET",
      url: "/api/v1/search?q=person:Sanderson",
      headers: { cookie: movieOnlyUser.cookie },
    });
    expect(hiddenSearch.statusCode).toBe(200);
    expect(hiddenSearch.json().data).toHaveLength(0);
  });

  it("deduplicates external releases across contributors, reconciles wishlist on library acquisition, and blocks unsafe RSS", async () => {
    const user = await createUserAndLogin(
      "calendar-people@test.local",
      "calendarpeople",
      ROLE_NAMES.CURATOR,
    );

    const p1 = await ctx.people.createPeopleEntity({
      name: "Timothee Chalamet",
    });
    const p2 = await ctx.people.createPeopleEntity({ name: "Zendaya" });

    await ctx.releaseTracks.updateFollowPreferences(user.id, "person", p1.id, {
      tracked: true,
      showInCalendar: true,
    });
    await ctx.releaseTracks.updateFollowPreferences(user.id, "person", p2.id, {
      tracked: true,
      showInCalendar: true,
    });

    const activitySvc = new PersonActivityService(db);
    const futureDate = new Date(Date.now() + 30 * 86400_000)
      .toISOString()
      .slice(0, 10);

    const r1 = await activitySvc.upsertExternalRelease({
      identityNamespace: "tmdb",
      identityKey: "movie:999999",
      mediaDomain: "movie",
      title: "Dune Messiah",
      sourceKey: "tmdb",
      rawDate: futureDate,
      credits: [{ peopleId: p1.id, role: "actor" }],
    });
    const r2 = await activitySvc.upsertExternalRelease({
      identityNamespace: "tmdb",
      identityKey: "movie:999999",
      mediaDomain: "movie",
      title: "Dune Messiah",
      sourceKey: "tmdb",
      rawDate: futureDate,
      credits: [{ peopleId: p2.id, role: "actor" }],
    });
    expect(r1.releaseId).toBe(r2.releaseId);

    // Calendar returns exactly ONE deduplicated entry for Dune Messiah with both actors!
    const calRes = await app.inject({
      method: "GET",
      url: `/api/v1/calendar?from=${futureDate}&to=${futureDate}&sources=people`,
      headers: { cookie: user.cookie },
    });
    expect(calRes.statusCode).toBe(200);
    const calItems = calRes.json().data;
    expect(calItems).toHaveLength(1);
    expect(calItems[0].title).toBe("Dune Messiah");
    expect(calItems[0].people).toHaveLength(2);

    // Wishlist external release, then acquire movie in library -> wishlist reconciles without duplicates
    const wishRes = await app.inject({
      method: "PUT",
      url: `/api/v1/people/${p1.slug}/releases/${r1.releaseId}/wishlist`,
      headers: { cookie: user.cookie },
      payload: { wishlisted: true },
    });
    expect(wishRes.statusCode).toBe(200);
    expect(wishRes.json().data.wishlisted).toBe(true);

    const acquiredMovieId = await ctx.movies.createMovie({
      title: "Dune Messiah",
    });
    const reconciled = await activitySvc.reconcileLibraryWork(
      "movie",
      acquiredMovieId,
      [{ namespace: "tmdb", key: "movie:999999" }],
    );
    expect(reconciled).toBe(1);

    const plannedRows = await pool.query(
      `SELECT subject_type, subject_id, intent FROM user_planned_items WHERE user_id = $1`,
      [user.id],
    );
    expect(plannedRows.rows).toHaveLength(1);
    expect(plannedRows.rows[0].subject_type).toBe("movie");
    expect(plannedRows.rows[0].subject_id).toBe(acquiredMovieId);

    // RSS security: reject XML DOCTYPE/ENTITY
    await expect(
      parseReleases(
        `<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss><channel><title>X</title></channel></rss>`,
        "https://example.com/feed.xml",
      ),
    ).rejects.toThrow(/DOCTYPE|ENTITY/i);

    // Followed-only sweep enqueues only followed people
    const unfollowed = await ctx.people.createPeopleEntity({
      name: "Unfollowed Person",
    });
    const enrichmentSvc = new PersonEnrichmentService(db);
    const sweep = await enrichmentSvc.sweepFollowedPeople(ctx.jobs, 25);
    expect(sweep.enqueued).toBeGreaterThanOrEqual(2);
    const jobsRes = await pool.query(
      `SELECT payload FROM job_runs WHERE type = 'people.activity.refresh'`,
    );
    const enqueuedIds = jobsRes.rows.map(
      (r: { payload: { personId: string } }) => r.payload.personId,
    );
    expect(enqueuedIds).not.toContain(unfollowed.id);
  });
});
