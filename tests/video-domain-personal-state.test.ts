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

describe("Wave 2 Video Domain Models & Personal State", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let storageDir = "";
  let userACookie = "";
  let userBCookie = "";
  let userAId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-video-w2-"));
    process.env.STORAGE_ROOT = storageDir;

    const initPool = createPool(DATABASE_URL);
    const db = createDb(initPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);
    await initPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;

    const createAndLogin = async (email: string, username: string) => {
      const id = generateId();
      await ctx.db.delete(schema.users).where(eq(schema.users.email, email));
      await ctx.db.insert(schema.users).values({
        id,
        email,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "7028",
        profileHandle: username,
        displayName: username,
        passwordHash: await hash("Password123!"),
        locale: "en",
      });
      const role = await ctx.db.query.roles.findFirst({
        where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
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

    const userA = await createAndLogin("w2-user-a@test.local", "w2_user_a");
    userAId = userA.id;
    userACookie = userA.cookie;
    const userB = await createAndLogin("w2-user-b@test.local", "w2_user_b");
    userBCookie = userB.cookie;
  });

  afterAll(async () => {
    await app?.close();
    if (storageDir) {
      await fs.rm(storageDir, { recursive: true, force: true });
    }
  });

  it("separates creative editions/cuts from technical representations, supports extras and physical discs/box sets", async () => {
    const movieId = await ctx.movies.createMovie({
      title: "Blade Runner",
      releaseDate: "1982-06-25",
    });

    // 1. Creative editions: Theatrical Cut vs Final Cut
    const theatrical = await app.inject({
      method: "POST",
      url: `/api/v1/video/movie/${movieId}/editions`,
      headers: { cookie: userACookie },
      payload: {
        editionKind: "theatrical",
        title: "1982 Theatrical Cut",
        runtimeSeconds: 7020,
        releaseYear: 1982,
        isDefault: false,
      },
    });
    expect(theatrical.statusCode, theatrical.body).toBe(201);

    const finalCut = await app.inject({
      method: "POST",
      url: `/api/v1/video/movie/${movieId}/editions`,
      headers: { cookie: userACookie },
      payload: {
        editionKind: "directors_cut",
        title: "The Final Cut",
        runtimeSeconds: 7050,
        releaseYear: 2007,
        isDefault: true,
      },
    });
    expect(finalCut.statusCode, finalCut.body).toBe(201);
    const finalCutId = finalCut.json().data.id as string;

    const editionsRes = await app.inject({
      method: "GET",
      url: `/api/v1/video/movie/${movieId}/editions`,
      headers: { cookie: userACookie },
    });
    expect(editionsRes.statusCode).toBe(200);
    expect(editionsRes.json().data).toHaveLength(2);
    expect(
      editionsRes.json().data.find((e: { id: string }) => e.id === finalCutId)
        .isDefault,
    ).toBe(true);

    // 2. Supplementary content (trailer + commentary linked to Final Cut)
    const extraRes = await app.inject({
      method: "POST",
      url: `/api/v1/video/movie/${movieId}/extras`,
      headers: { cookie: userACookie },
      payload: {
        editionId: finalCutId,
        extraKind: "behind_the_scenes",
        title: "Dangerous Days: Making Blade Runner",
        runtimeSeconds: 12840,
      },
    });
    expect(extraRes.statusCode, extraRes.body).toBe(201);

    const extrasList = await app.inject({
      method: "GET",
      url: `/api/v1/video/movie/${movieId}/extras`,
      headers: { cookie: userACookie },
    });
    expect(extrasList.json().data).toHaveLength(1);
    expect(extrasList.json().data[0].extraKind).toBe("behind_the_scenes");

    // 3. Physical discs & box sets (user-scoped)
    const copyRes = await app.inject({
      method: "POST",
      url: `/api/v1/video/movie/${movieId}/physical`,
      headers: { cookie: userACookie },
      payload: {
        format: "4k_uhd",
        edition: "5-Disc Collector's Edition",
        regionCode: "Region Free",
        boxSetTitle: "Blade Runner 35th Anniversary Box Set",
        upcEan: "883929584321",
      },
    });
    expect(copyRes.statusCode, copyRes.body).toBe(201);
    const copyId = copyRes.json().data.id as string;

    // User B does not see User A's physical copy and cannot delete it
    const userBCopies = await app.inject({
      method: "GET",
      url: `/api/v1/video/movie/${movieId}/physical`,
      headers: { cookie: userBCookie },
    });
    expect(userBCopies.json().data).toHaveLength(0);

    const userBDelete = await app.inject({
      method: "DELETE",
      url: `/api/v1/video/physical/copies/${copyId}`,
      headers: { cookie: userBCookie },
    });
    expect(userBDelete.statusCode).toBe(404);
  });

  it("supports stable TV episode identity across named/provider-defined alternate orders", async () => {
    const showId = await ctx.tv.createShow({
      title: "Firefly",
      premiereDate: "2002-09-20",
    });
    const show = await ctx.tv.getShow(showId);
    const s1 = await ctx.tv.createSeason(showId, { seasonNumber: 1 });
    const epTrainJob = await ctx.tv.createEpisode(showId, s1, {
      episodeNumber: 1,
      title: "The Train Job",
      airDate: "2002-09-20",
    });
    const epSerenity = await ctx.tv.createEpisode(showId, s1, {
      episodeNumber: 11,
      title: "Serenity",
      airDate: "2002-12-20",
    });

    // Create a named DVD / Intended Order where Serenity is Episode 1!
    const orderRes = await app.inject({
      method: "POST",
      url: `/api/v1/tv/shows/${show.slug}/orders`,
      headers: { cookie: userACookie },
      payload: {
        slug: "dvd-intended",
        name: "DVD / Intended Order",
        orderKind: "dvd",
        provider: "tmdb",
        externalOrderId: "5c12345",
        isDefault: true,
        entries: [
          {
            episodeId: epSerenity,
            groupNumber: 1,
            groupTitle: "Season 1",
            position: 1,
            absolutePosition: 1,
          },
          {
            episodeId: epTrainJob,
            groupNumber: 1,
            groupTitle: "Season 1",
            position: 2,
            absolutePosition: 2,
          },
        ],
      },
    });
    expect(orderRes.statusCode, orderRes.body).toBe(201);

    const detailRes = await app.inject({
      method: "GET",
      url: `/api/v1/tv/shows/${show.slug}/orders/dvd-intended`,
      headers: { cookie: userACookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const entries = detailRes.json().data.entries as Array<{
      episodeId: string;
      position: number;
      originalEpisodeNumber: number;
    }>;
    expect(entries).toHaveLength(2);
    // Stable episode IDs preserved while order flips
    expect(entries[0]).toMatchObject({
      episodeId: epSerenity,
      position: 1,
      originalEpisodeNumber: 11,
    });
    expect(entries[1]).toMatchObject({
      episodeId: epTrainJob,
      position: 2,
      originalEpisodeNumber: 1,
    });
  });

  it("supports fileless planned watchlist vs acquisition wishlist, watch occurrences/rewatches, progress reset preserving history, bulk watched, episode ratings, and skip markers", async () => {
    // Fileless movie (no local files or library membership required)
    const movieId = await ctx.movies.createMovie({ title: "Dune: Part Two" });

    // 1. Distinguish planned consumption (Watchlist) from acquisition wishlist
    await app.inject({
      method: "PUT",
      url: `/api/v1/planned/movie/${movieId}`,
      headers: { cookie: userACookie },
      payload: { intent: "planned", priority: 1, notes: "Watch this weekend" },
    });
    await app.inject({
      method: "PUT",
      url: `/api/v1/planned/movie/${movieId}`,
      headers: { cookie: userACookie },
      payload: { intent: "acquisition_wishlist", notes: "Buy 4K Steelbook" },
    });

    const plannedRes = await app.inject({
      method: "GET",
      url: "/api/v1/planned?intent=planned",
      headers: { cookie: userACookie },
    });
    expect(plannedRes.json().data).toHaveLength(1);
    expect(plannedRes.json().data[0].intent).toBe("planned");

    const wishlistRes = await app.inject({
      method: "GET",
      url: "/api/v1/planned?intent=acquisition_wishlist",
      headers: { cookie: userACookie },
    });
    expect(wishlistRes.json().data).toHaveLength(1);
    expect(wishlistRes.json().data[0].intent).toBe("acquisition_wishlist");

    // 2. Watch occurrences & automatic rewatch detection
    const firstWatch = await app.inject({
      method: "POST",
      url: `/api/v1/video/movie/${movieId}/watches`,
      headers: { cookie: userACookie },
      payload: { source: "manual", notes: "IMAX theater" },
    });
    expect(firstWatch.statusCode).toBe(201);
    expect(firstWatch.json().data.isRewatch).toBe(false);

    const secondWatch = await app.inject({
      method: "POST",
      url: `/api/v1/video/movie/${movieId}/watches`,
      headers: { cookie: userACookie },
      payload: { source: "manual", notes: "Home rewatch" },
    });
    expect(secondWatch.statusCode).toBe(201);
    expect(secondWatch.json().data.isRewatch).toBe(true);

    // 3. Intentional progress reset preserves historical watch occurrences!
    const resetRes = await app.inject({
      method: "POST",
      url: `/api/v1/video/movie/${movieId}/progress/reset`,
      headers: { cookie: userACookie },
    });
    expect(resetRes.statusCode).toBe(204);

    const watchesAfterReset = await app.inject({
      method: "GET",
      url: `/api/v1/video/movie/${movieId}/watches`,
      headers: { cookie: userACookie },
    });
    expect(watchesAfterReset.json().data.watchCount).toBe(2);

    // 4. TV bulk mark-season-watched + episode rating + intro/credits skip markers
    const showId = await ctx.tv.createShow({ title: "Severance" });
    const show = await ctx.tv.getShow(showId);
    const s1 = await ctx.tv.createSeason(showId, { seasonNumber: 1 });
    const ep1 = await ctx.tv.createEpisode(showId, s1, {
      episodeNumber: 1,
      title: "Good News About Hell",
    });
    const ep2 = await ctx.tv.createEpisode(showId, s1, {
      episodeNumber: 2,
      title: "Half Loop",
    });

    const bulkRes = await app.inject({
      method: "POST",
      url: `/api/v1/tv/shows/${show.slug}/seasons/1/mark-watched`,
      headers: { cookie: userACookie },
      payload: {},
    });
    expect(bulkRes.statusCode, bulkRes.body).toBe(200);
    expect(bulkRes.json().data.affectedCount).toBe(2);

    const ep1Watches = await ctx.videoDomain.listWatchOccurrences(
      userAId,
      "tv_episode",
      ep1,
    );
    expect(ep1Watches).toHaveLength(1);

    // Episode rating
    const rateRes = await app.inject({
      method: "PUT",
      url: `/api/v1/tv/shows/${show.slug}/episodes/${ep2}/rating`,
      headers: { cookie: userACookie },
      payload: { rating: 5 },
    });
    expect(rateRes.statusCode).toBe(200);
    expect(rateRes.json().data.rating).toBe(5);

    // Skip markers (intro & credits)
    const introMarker = await app.inject({
      method: "POST",
      url: `/api/v1/video/tv_episode/${ep1}/markers`,
      headers: { cookie: userACookie },
      payload: {
        markerType: "intro",
        label: "Opening Sequence",
        startSeconds: 45,
        endSeconds: 135,
      },
    });
    expect(introMarker.statusCode, introMarker.body).toBe(201);

    const creditsMarker = await app.inject({
      method: "POST",
      url: `/api/v1/video/tv_episode/${ep1}/markers`,
      headers: { cookie: userACookie },
      payload: {
        markerType: "credits",
        startSeconds: 3180,
        endSeconds: 3300,
      },
    });
    expect(creditsMarker.statusCode).toBe(201);

    const markersRes = await app.inject({
      method: "GET",
      url: `/api/v1/video/tv_episode/${ep1}/markers`,
      headers: { cookie: userACookie },
    });
    expect(markersRes.json().data).toHaveLength(2);
    expect(markersRes.json().data[0].markerType).toBe("intro");
    expect(markersRes.json().data[1].markerType).toBe("credits");
  });
});
