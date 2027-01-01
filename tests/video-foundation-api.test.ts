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

describe("Wave 1 Video Foundation & Cross-Module Repairs", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let storageDir = "";
  let adminCookie = "";
  let userACookie = "";
  let userBCookie = "";
  let userAId = "";
  let userBId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-video-w1-"));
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
        discriminator: "7029",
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
      "video-admin@test.local",
      "video_admin",
      ROLE_NAMES.ADMIN,
    );
    adminCookie = admin.cookie;
    const userA = await createAndLogin(
      "video-user-a@test.local",
      "video_user_a",
      ROLE_NAMES.MEMBER,
    );
    userAId = userA.id;
    userACookie = userA.cookie;
    const userB = await createAndLogin(
      "video-user-b@test.local",
      "video_user_b",
      ROLE_NAMES.MEMBER,
    );
    userBId = userB.id;
    userBCookie = userB.cookie;
  });

  afterAll(async () => {
    await app?.close();
    if (storageDir) {
      await fs.rm(storageDir, { recursive: true, force: true });
    }
  });

  it("manages admin video playback settings & diagnostics and enforces admin auth", async () => {
    const userDenied = await app.inject({
      method: "GET",
      url: "/api/v1/admin/video/settings",
      headers: { cookie: userACookie },
    });
    expect(userDenied.statusCode).toBe(403);

    const getRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/video/settings",
      headers: { cookie: adminCookie },
    });
    expect(getRes.statusCode).toBe(200);
    expect(getRes.json().data.enabled).toBe(true);

    const putRes = await app.inject({
      method: "PUT",
      url: "/api/v1/admin/video/settings",
      headers: { cookie: adminCookie },
      payload: {
        enabled: true,
        hwAccel: "none",
        maxConcurrentSessions: 3,
        maxSessionsPerUser: 2,
        maxTranscodeHeight: 1080,
        toneMapHdr: true,
        idleTimeoutSeconds: 180,
      },
    });
    expect(putRes.statusCode).toBe(200);
    expect(putRes.json().data.maxConcurrentSessions).toBe(3);

    const diagRes = await app.inject({
      method: "GET",
      url: "/api/v1/admin/video/diagnostics",
      headers: { cookie: adminCookie },
    });
    expect(diagRes.statusCode).toBe(200);
    expect(typeof diagRes.json().data.ffmpegAvailable).toBe("boolean");
    expect(diagRes.json().data.activeSessions).toEqual([]);
  });

  it("negotiates direct playback plan for authorized user and blocks unauthorized user", async () => {
    const movieId = await ctx.movies.createMovie({ title: "Plan Test Film" });
    await ctx.libraryMembership.add(userAId, "movie", movieId);

    const [loc] = await ctx.db.select().from(schema.storageLocations).limit(1);
    expect(loc).toBeDefined();
    const ftyp = Buffer.from([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
      0x00, 0x00, 0x02, 0x00, 0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
    ]);
    const fileId = await ctx.files.storeDerivedFile({
      storageLocationId: loc!.id,
      relativePath: "plan-test.mp4",
      data: ftyp,
      mediaType: "video/mp4",
    });
    const expr = await ctx.db.query.creativeWorkExpressions.findFirst({
      where: eq(schema.creativeWorkExpressions.workId, movieId),
    });
    const manif = await ctx.db.query.creativeWorkManifestations.findFirst({
      where: eq(schema.creativeWorkManifestations.expressionId, expr!.id),
    });
    const repId = await ctx.representations.create({
      manifestationId: manif!.id,
      format: "other",
      domainModule: "movies",
    });
    await ctx.db.insert(schema.representationFiles).values({
      representationId: repId,
      fileId,
      role: "primary",
      sortOrder: 0,
    });

    // Authorized user gets direct play plan
    const planRes = await app.inject({
      method: "POST",
      url: "/api/v1/video/playback-plan",
      headers: { cookie: userACookie },
      payload: { fileId, quality: "original" },
    });
    expect(planRes.statusCode, planRes.body).toBe(200);
    expect(planRes.json().data.method).toBe("direct");
    expect(planRes.json().data.directUrl).toBe(`/api/v1/files/${fileId}`);

    // Unauthorized user B (not a library member) is denied
    const deniedRes = await app.inject({
      method: "POST",
      url: "/api/v1/video/playback-plan",
      headers: { cookie: userBCookie },
      payload: { fileId, quality: "original" },
    });
    expect(deniedRes.statusCode).toBe(403);
  });

  it("repairs Home (movies/shows), LibraryMembership derived tv_episode access, Smart Shelves TV rules, and Clubs tv_episode works", async () => {
    // 1. Create a movie and a TV show + season + episode for User A
    const movieId = await ctx.movies.createMovie({
      title: "Wave One Movie",
      releaseDate: "2024-05-01",
    });
    await ctx.libraryMembership.add(userAId, "movie", movieId);
    await ctx.userState.setFavorite(userAId, "movie", movieId, true);

    const showId = await ctx.tv.createShow({
      title: "Wave One Show",
      premiereDate: "2023-09-10",
    });
    const show = await ctx.tv.getShow(showId);
    await ctx.libraryMembership.add(userAId, "show", showId);
    await ctx.tv.setGenres(showId, ["Sci-Fi", "Mystery"]);
    await ctx.tv.setCredits(showId, [
      { name: "Jane Showrunner", role: "creator" },
    ]);
    const seasonId = await ctx.tv.createSeason(showId, { seasonNumber: 1 });
    const episodeId = await ctx.tv.createEpisode(showId, seasonId, {
      episodeNumber: 1,
      title: "Pilot Episode",
      airDate: "2023-09-10",
    });
    await ctx.userState.setFavorite(userAId, "show", showId, true);

    // 2. LibraryMembership derived access: User A has show membership -> episode is accessible; User B is not
    const accessibleA = await ctx.libraryMembership.accessibleIdsForUser(
      userAId,
      "tv_episode",
      [episodeId],
    );
    expect(accessibleA.has(episodeId)).toBe(true);
    const accessibleB = await ctx.libraryMembership.accessibleIdsForUser(
      userBId,
      "tv_episode",
      [episodeId],
    );
    expect(accessibleB.has(episodeId)).toBe(false);

    // 3. Home includes movies and shows in recentlyAdded and favorites
    const homeRes = await app.inject({
      method: "GET",
      url: "/api/v1/home",
      headers: { cookie: userACookie },
    });
    expect(homeRes.statusCode).toBe(200);
    const sections = homeRes.json().data.sections;
    expect(
      sections.recentlyAdded.some(
        (x: { domain: string; item: { id: string } }) =>
          x.domain === "movie" && x.item.id === movieId,
      ),
    ).toBe(true);
    expect(
      sections.recentlyAdded.some(
        (x: { domain: string; item: { id: string } }) =>
          x.domain === "show" && x.item.id === showId,
      ),
    ).toBe(true);
    expect(
      sections.favorites.some(
        (x: { domain: string; item: { id: string } }) =>
          x.domain === "movie" && x.item.id === movieId,
      ),
    ).toBe(true);
    expect(
      sections.favorites.some(
        (x: { domain: string; item: { id: string } }) =>
          x.domain === "show" && x.item.id === showId,
      ),
    ).toBe(true);

    // 4. Smart Shelf matching TV show by genre and creator
    const shelfRes = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: { cookie: userACookie },
      payload: {
        name: "Sci-Fi TV Creators",
        kind: "basic",
        scope: "global",
        visibility: "private",
        membershipExpression: {
          type: "group",
          operator: "and",
          children: [
            {
              type: "rule",
              field: "genre",
              operator: "contains",
              value: "Sci-Fi",
            },
            {
              type: "rule",
              field: "creator",
              operator: "contains",
              value: "Jane Showrunner",
            },
          ],
        },
      },
    });
    expect([200, 201], shelfRes.body).toContain(shelfRes.statusCode);
    const shelfId = shelfRes.json().data.id as string;
    const shelfItemsRes = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfId}/items`,
      headers: { cookie: userACookie },
    });
    expect(shelfItemsRes.statusCode, shelfItemsRes.body).toBe(200);
    const shelfBody = shelfItemsRes.json();
    const shelfItems = Array.isArray(shelfBody.data)
      ? shelfBody.data
      : (shelfBody.data?.items ?? []);
    const itemRefs = shelfItems.map(
      (i: { subjectType: string; subjectId: string }) =>
        `${i.subjectType}:${i.subjectId}`,
    );
    expect(itemRefs).toContain(`show:${showId}`);

    // 5. Clubs accept tv_episode as a valid work in a video club
    const clubRes = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: { cookie: userACookie },
      payload: {
        name: "Sci-Fi Watch Club",
        context: "video",
        visibility: "private",
      },
    });
    expect([200, 201], clubRes.body).toContain(clubRes.statusCode);
    const clubId = clubRes.json().data.id as string;

    const addWorkRes = await app.inject({
      method: "POST",
      url: `/api/v1/clubs/${clubId}/works`,
      headers: { cookie: userACookie },
      payload: {
        workSubjectType: "tv_episode",
        workSubjectId: episodeId,
        status: "current",
      },
    });
    expect([200, 201], addWorkRes.body).toContain(addWorkRes.statusCode);
    const listWorksRes = await app.inject({
      method: "GET",
      url: `/api/v1/clubs/${clubId}/works`,
      headers: { cookie: userACookie },
    });
    expect(listWorksRes.statusCode).toBe(200);
    const works = listWorksRes.json().data as Array<{
      workSubjectType: string;
      workSubjectId: string;
      href: string;
    }>;
    expect(
      works.find(
        (w) =>
          w.workSubjectType === "tv_episode" && w.workSubjectId === episodeId,
      )?.href,
    ).toBe(`/tv/shows/${show.slug}/seasons/1/episodes/1`);
  });
});
