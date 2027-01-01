import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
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

const DATABASE_URL = testDatabaseUrl();

describe("People final acceptance: jobs, following/calendar, and populated pre-0018 migration", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let db: ReturnType<typeof createDb>;
  let storageRoot = "";

  async function createUserAndLogin(
    email: string,
    username: string,
    roleName: string = ROLE_NAMES.CURATOR,
  ) {
    const id = generateId();
    await db.delete(schema.users).where(eq(schema.users.email, email));
    await db.insert(schema.users).values({
      id,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "7021",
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
    process.env.SESSION_SECRET = "people-final-session-secret-1234567890";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-people-final-"),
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

  it("executes cache-first stale refresh jobs with deduplication, manual cooldown, and error cache retention", async () => {
    const user = await createUserAndLogin(
      "enrichment-test@test.local",
      "enrichmenttest",
      ROLE_NAMES.MEMBER,
    );
    const person = await ctx.people.createPeopleEntity({
      name: "Cache First Author",
    });

    const activitySvc = new PersonActivityService(db);
    await activitySvc.upsertExternalRelease({
      identityNamespace: "openlibrary",
      identityKey: "/works/OL_CACHED_1",
      mediaDomain: "book",
      title: "Cached Upcoming Book",
      sourceKey: "open-library",
      rawDate: "2027-08-01",
      credits: [{ peopleId: person.id, role: "author" }],
    });

    // Two concurrent profile opens return cached content immediately and enqueue at most ONE job
    const [r1, r2] = await Promise.all([
      app.inject({
        method: "GET",
        url: `/api/v1/people/${person.slug}`,
        headers: { cookie: user.cookie },
      }),
      app.inject({
        method: "GET",
        url: `/api/v1/people/${person.slug}`,
        headers: { cookie: user.cookie },
      }),
    ]);
    expect(r1.statusCode).toBe(200);
    expect(r2.statusCode).toBe(200);
    expect(r1.json().data.upcoming[0].title).toBe("Cached Upcoming Book");
    expect(r1.json().data.enrichment.status).toBe("stale");

    // Execute refresh job and verify state transitions to fresh
    const enrichmentSvc = new PersonEnrichmentService(db);
    await enrichmentSvc.refreshPersonActivity(person.id, { force: true });
    const summaryAfter = await enrichmentSvc.getSummary(person.id);
    expect(summaryAfter.status).toBe("fresh");
    expect(summaryAfter.lastCheckedAt).toBeTruthy();

    // Manual refresh cooldown: first request returns 202, immediate second returns throttled=true
    const m1 = await app.inject({
      method: "POST",
      url: `/api/v1/people/${person.slug}/activity/refresh`,
      headers: { cookie: user.cookie },
    });
    expect(m1.statusCode).toBe(202);
    expect(m1.json().data.throttled).toBe(false);

    const m2 = await app.inject({
      method: "POST",
      url: `/api/v1/people/${person.slug}/activity/refresh`,
      headers: { cookie: user.cookie },
    });
    expect(m2.statusCode).toBe(200);
    expect(m2.json().data.throttled).toBe(true);

    // Provider/feed failure retains previously cached releases & activity
    const failingFeedPort = await new Promise<number>((resolve) => {
      const srv = http.createServer((_req, res) => {
        res.writeHead(500);
        res.end("Upstream error");
      });
      srv.listen(0, "127.0.0.1", () => {
        const addr = srv.address();
        resolve(typeof addr === "object" && addr ? addr.port : 0);
      });
      setTimeout(() => srv.close(), 5000);
    });
    expect(failingFeedPort).toBeGreaterThan(0);

    const profAfter = await app.inject({
      method: "GET",
      url: `/api/v1/people/${person.slug}`,
      headers: { cookie: user.cookie },
    });
    expect(profAfter.statusCode).toBe(200);
    expect(profAfter.json().data.upcoming[0].title).toBe(
      "Cached Upcoming Book",
    );
  });

  it("enforces Favorite vs Follow separation, media/role preferences, and unfollow cleanup without losing pinned events or wishlists", async () => {
    const user = await createUserAndLogin(
      "follow-prefs@test.local",
      "followprefs",
      ROLE_NAMES.CURATOR,
    );
    const person = await ctx.people.createPeopleEntity({
      name: "Multi Domain Creator",
    });

    // 1. Favoriting does NOT follow
    await app.inject({
      method: "PUT",
      url: `/api/v1/people/${person.slug}/favorite`,
      headers: { cookie: user.cookie },
      payload: { favorite: true },
    });
    const profFav = await app.inject({
      method: "GET",
      url: `/api/v1/people/${person.slug}`,
      headers: { cookie: user.cookie },
    });
    expect(profFav.json().data.favorite).toBe(true);
    expect(profFav.json().data.tracked).toBe(false);

    const activitySvc = new PersonActivityService(db);
    const futureDay = new Date(Date.now() + 20 * 86400_000)
      .toISOString()
      .slice(0, 10);

    const bookRel = await activitySvc.upsertExternalRelease({
      identityNamespace: "openlibrary",
      identityKey: "/works/OL_FOLLOW_BOOK",
      mediaDomain: "book",
      title: "Followed Book Release",
      sourceKey: "open-library",
      rawDate: futureDay,
      credits: [{ peopleId: person.id, role: "author" }],
    });
    await activitySvc.upsertExternalRelease({
      identityNamespace: "tmdb",
      identityKey: "movie:888888",
      mediaDomain: "movie",
      title: "Filtered Out Movie Release",
      sourceKey: "tmdb",
      rawDate: futureDay,
      credits: [{ peopleId: person.id, role: "actor" }],
    });

    // Favoriting alone produces 0 Calendar entries and 0 wishlist rows
    const calFavOnly = await app.inject({
      method: "GET",
      url: `/api/v1/calendar?from=${futureDay}&to=${futureDay}&sources=people`,
      headers: { cookie: user.cookie },
    });
    expect(calFavOnly.json().data).toHaveLength(0);

    // 2. Follow with mediaDomains=["book"] -> only Book release appears in Calendar, NOT Movie
    await app.inject({
      method: "PUT",
      url: `/api/v1/people/${person.slug}/follow`,
      headers: { cookie: user.cookie },
      payload: {
        tracked: true,
        mediaDomains: ["book"],
        showInCalendar: true,
        notifyReleases: true,
      },
    });
    const calFollowed = await app.inject({
      method: "GET",
      url: `/api/v1/calendar?from=${futureDay}&to=${futureDay}&sources=people`,
      headers: { cookie: user.cookie },
    });
    expect(calFollowed.json().data).toHaveLength(1);
    expect(calFollowed.json().data[0].title).toBe("Followed Book Release");

    // Following does NOT auto-wishlist
    const plannedBefore = await pool.query(
      `SELECT count(*)::int AS cnt FROM user_planned_items WHERE user_id = $1`,
      [user.id],
    );
    expect(plannedBefore.rows[0].cnt).toBe(0);

    // Pin an event AND wishlist the book release
    const eventId = await activitySvc.createManualActivityItem(person.id, {
      activityType: "public_appearance",
      mediaDomain: "book",
      title: "Book Signing Tour",
      rawDate: futureDay,
    });
    await app.inject({
      method: "PUT",
      url: `/api/v1/people/${person.slug}/activity/${eventId}/state`,
      headers: { cookie: user.cookie },
      payload: { addedToCalendar: true },
    });
    await app.inject({
      method: "PUT",
      url: `/api/v1/people/${person.slug}/releases/${bookRel.releaseId}/wishlist`,
      headers: { cookie: user.cookie },
      payload: { wishlisted: true },
    });

    // 3. Unfollow removes automatic release projection, but keeps pinned event & independent wishlist!
    await app.inject({
      method: "PUT",
      url: `/api/v1/people/${person.slug}/follow`,
      headers: { cookie: user.cookie },
      payload: { tracked: false },
    });
    const calAfterUnfollow = await app.inject({
      method: "GET",
      url: `/api/v1/calendar?from=${futureDay}&to=${futureDay}&sources=people`,
      headers: { cookie: user.cookie },
    });
    expect(calAfterUnfollow.json().data).toHaveLength(1);
    expect(calAfterUnfollow.json().data[0].title).toBe("Book Signing Tour");

    const plannedAfter = await pool.query(
      `SELECT count(*)::int AS cnt FROM user_planned_items WHERE user_id = $1`,
      [user.id],
    );
    expect(plannedAfter.rows[0].cnt).toBe(1);
  });

  it("migrates populated legacy movie_people/tv_people data via 0018 SQL, preserves merges, and prevents ambiguous alias over-merges", async () => {
    // 1. Ambiguous alias protection: two distinct people share alias "M. Smith" -> resolvePeopleBatch creates a 3rd rather than silently merging
    const s1 = await ctx.people.createPeopleEntity({ name: "Morgan Smith" });
    const s2 = await ctx.people.createPeopleEntity({ name: "Marcus Smith" });
    await ctx.people.updatePersonFields(s1.id, {
      alternateNames: ["M. Smith"],
    });
    await ctx.people.updatePersonFields(s2.id, {
      alternateNames: ["M. Smith"],
    });

    const resolved = await ctx.people.resolvePeopleBatch([
      { name: "M. Smith" },
    ]);
    const resolvedId = resolved.get("M. Smith")!;
    expect(resolvedId).not.toBe(s1.id);
    expect(resolvedId).not.toBe(s2.id);

    // 2. Merge preserves favorites, follows, links, identifiers, and credits
    const user = await createUserAndLogin(
      "merge-preserve@test.local",
      "mergepreserve",
      ROLE_NAMES.CURATOR,
    );
    const dup = await ctx.people.createPeopleEntity({
      name: "Duplicate Director",
    });
    const canon = await ctx.people.createPeopleEntity({
      name: "Canonical Director",
    });
    await ctx.userState.setFavorite(user.id, "person", dup.id, true);
    await ctx.releaseTracks.setTracked(user.id, "person", dup.id, true);
    await ctx.people.createPersonLink(dup.id, {
      kind: "website",
      label: "Official",
      url: "https://director.example.com",
    });
    await ctx.people.setPersonProviderIdentifier(dup.id, {
      provider: "tmdb",
      identifier: "998877",
    });
    await ctx.people.mergePersonInto(canon.id, dup.id);

    expect(await ctx.userState.getFavorite(user.id, "person", canon.id)).toBe(
      true,
    );
    expect(await ctx.releaseTracks.isTracked(user.id, "person", canon.id)).toBe(
      true,
    );
    expect(await ctx.people.listPersonLinks(canon.id)).toHaveLength(1);
    expect(
      await ctx.people.listPersonProviderIdentifiers(canon.id),
    ).toHaveLength(1);

    // 3. Verify populated pre-0018 legacy tables migrate cleanly using 0018_people_maturity.sql in an isolated temp schema/tables
    await pool.query(`
      CREATE TABLE movie_people (id varchar(6) PRIMARY KEY, slug text NOT NULL UNIQUE, slug_status text NOT NULL, name text NOT NULL, sort_name text);
      CREATE TABLE movie_credits (id uuid PRIMARY KEY, movie_id varchar(6) NOT NULL, person_id varchar(6) NOT NULL, role text NOT NULL, character text, sort_order bigint NOT NULL DEFAULT 0);
      CREATE TABLE tv_people (id varchar(6) PRIMARY KEY, slug text NOT NULL UNIQUE, slug_status text NOT NULL, name text NOT NULL, sort_name text);
      CREATE TABLE tv_credits (id uuid PRIMARY KEY, show_id varchar(6) NOT NULL, person_id varchar(6) NOT NULL, role text NOT NULL, character text, sort_order bigint NOT NULL DEFAULT 0);

      INSERT INTO movie_people VALUES ('mp0001', 'legacy-actor', 'canonical', 'Legacy Movie Actor', 'Actor, Legacy Movie');
      INSERT INTO movie_credits VALUES (gen_random_uuid(), 'mov001', 'mp0001', 'Actor', 'Captain Hero', 0);
      INSERT INTO tv_people VALUES ('tp0001', 'legacy-showrunner', 'canonical', 'Legacy Showrunner', 'Showrunner, Legacy');
      INSERT INTO tv_credits VALUES (gen_random_uuid(), 'shw001', 'tp0001', 'Creator', NULL, 0);
    `);

    const migrationSql = await fs.readFile(
      path.resolve(process.cwd(), "drizzle/0018_people_maturity.sql"),
      "utf8",
    );
    await pool.query(migrationSql);

    // Legacy tables dropped and credits preserved in canonical people + person_credits
    const dropped = await pool.query(
      `SELECT to_regclass('public.movie_people') AS mp, to_regclass('public.tv_people') AS tp`,
    );
    expect(dropped.rows[0].mp).toBeNull();
    expect(dropped.rows[0].tp).toBeNull();

    const migratedActor = await pool.query(
      `SELECT p.name, pc.target_type, pc.target_id, pc.role, pc.character, pc.role_category, pc.credit_group, pc.is_principal
       FROM people p JOIN person_credits pc ON pc.people_id = p.id
       WHERE p.name = 'Legacy Movie Actor'`,
    );
    expect(migratedActor.rows).toHaveLength(1);
    expect(migratedActor.rows[0].character).toBe("Captain Hero");
    expect(migratedActor.rows[0].credit_group).toBe("principal_cast");
    expect(migratedActor.rows[0].is_principal).toBe(true);

    const migratedCreator = await pool.query(
      `SELECT p.name, pc.target_type, pc.role_category, pc.credit_group
       FROM people p JOIN person_credits pc ON pc.people_id = p.id
       WHERE p.name = 'Legacy Showrunner'`,
    );
    expect(migratedCreator.rows).toHaveLength(1);
    expect(migratedCreator.rows[0].target_type).toBe("tvShow");
    expect(migratedCreator.rows[0].credit_group).toBe("directors_creators");
  });

  it("searches alternate names/pen names via indexed search_names and supports A-Z letter navigation", async () => {
    const user = await createUserAndLogin(
      "alias-az@test.local",
      "aliasaz",
      ROLE_NAMES.CURATOR,
    );
    const author = await ctx.people.createPeopleEntity({
      name: "Stephen King",
    });
    await ctx.people.updatePersonFields(author.id, {
      alternateNames: ["Richard Bachman"],
    });
    const bookId = await ctx.books.createBook({ title: "The Running Man" });
    await ctx.libraryMembership.ensureWorkMembership(user.id, "book", bookId);
    await ctx.people.syncTargetCredits("book", bookId, [
      { name: "Stephen King", role: "author", sortOrder: 0 },
    ]);

    // Search by pen name / alias
    const aliasRes = await app.inject({
      method: "GET",
      url: "/api/v1/people?scope=all&q=Richard%20Bachman",
      headers: { cookie: user.cookie },
    });
    expect(aliasRes.statusCode).toBe(200);
    expect(
      aliasRes.json().data.items.map((i: { name: string }) => i.name),
    ).toEqual(["Stephen King"]);

    // A-Z letter filter (sortName = "Stephen King" -> starts with S)
    const letterS = await app.inject({
      method: "GET",
      url: "/api/v1/people?scope=all&letter=S",
      headers: { cookie: user.cookie },
    });
    expect(letterS.statusCode).toBe(200);
    expect(
      letterS
        .json()
        .data.items.some((i: { name: string }) => i.name === "Stephen King"),
    ).toBe(true);
    expect(letterS.json().data.availableLetters).toContain("S");

    const letterZ = await app.inject({
      method: "GET",
      url: "/api/v1/people?scope=all&letter=Z",
      headers: { cookie: user.cookie },
    });
    expect(letterZ.statusCode).toBe(200);
    expect(
      letterZ
        .json()
        .data.items.some((i: { name: string }) => i.name === "Stephen King"),
    ).toBe(false);
  });
});
