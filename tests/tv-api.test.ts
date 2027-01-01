import { testDatabaseUrl } from "./helpers/test-database.js";
import * as outbound from "../src/server/modules/metadata/outbound-fetch.js";
import { parseGuide } from "../src/server/modules/tv/live-tv/xmltv.js";
import { describe, vi, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";

const DATABASE_URL = testDatabaseUrl();

describe("TV API", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let tv: Awaited<ReturnType<typeof buildApp>>["ctx"]["tv"];
  let cookie = "";
  let showSlug = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = "/tmp/feylore-tv-api-test";

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;
    tv = built.ctx.tv;
    pool = built.pool;

    const userId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "tv-api@test.local"));
    await db.insert(schema.users).values({
      id: userId,
      email: "tv-api@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2094",
      profileHandle: "tvapi",
      displayName: "TV API",
      passwordHash: await hash("password123"),
    });
    await db.insert(schema.userPreferences).values({ userId });
    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    if (adminRole) {
      await db
        .insert(schema.userRoles)
        .values({ userId, roleId: adminRole.id });
    }
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "tv-api@test.local", password: "password123" },
    });
    cookie = login.headers["set-cookie"]?.toString() ?? "";
  }, 60000);

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("creates show, season, and episode hierarchy", async () => {
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/tv/shows",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "TV API Test Show" },
    });
    expect(create.statusCode).toBe(201);
    showSlug = create.json().data.slug;

    const season = await app.inject({
      method: "POST",
      url: `/api/v1/tv/shows/${showSlug}/seasons`,
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { seasonNumber: 1, title: "Season 1" },
    });
    expect(season.statusCode).toBe(201);
    const { showId, id } = season.json().data;
    const episode = await tv.createEpisode(showId, id, {
      episodeNumber: 1,
      title: "Pilot",
    });
    const url = "/api/v1/tv/episodes/" + episode + "/next";
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(401);
    const end = await app.inject({ method: "GET", url, headers: { cookie } });
    expect(end.statusCode, end.body).toBe(200);
    expect(end.json().data).toBeNull();
    await tv.createEpisode(showId, id, {
      episodeNumber: 2,
      title: "Unpublished",
    });
    const missing = await app.inject({
      method: "GET",
      url,
      headers: { cookie },
    });
    expect(missing.statusCode, missing.body).toBe(200);
    expect(missing.json().data).toBeNull();

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/tv/shows/${showSlug}`,
      headers: { cookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data.title).toBe("TV API Test Show");
  });

  it("sets show favorite and rating only", async () => {
    const fav = await app.inject({
      method: "PUT",
      url: `/api/v1/tv/shows/${showSlug}/favorite`,
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { favorite: true },
    });
    expect(fav.statusCode).toBe(200);

    const rating = await app.inject({
      method: "PUT",
      url: `/api/v1/tv/shows/${showSlug}/rating`,
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { rating: 5 },
    });
    expect(rating.statusCode).toBe(200);
  });

  it("reads XMLTV offsets and ignores invalid program intervals", () => {
    const rows = parseGuide(`<tv>
      <programme channel="1" start="20261212080000 -0800" stop="20261212093000 -0800"><title>Morning</title></programme>
      <programme channel="1" start="20261212080000" stop="20261212073000"><title>Invalid</title></programme>
    </tv>`);
    expect(rows).toHaveLength(1);
    expect(rows[0].startsAt.toISOString()).toBe("2026-12-12T16:00:00.000Z");
    expect(() =>
      parseGuide('<!DOCTYPE tv [<!ENTITY test "value">]><tv/>'),
    ).toThrow();
  });

  it("publishes current and upcoming programs and retains channels after failed sync", async () => {
    const headers = { cookie, origin: "http://localhost:5173" };
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/tv/live/playlists",
      headers,
      payload: {
        name: "Test",
        sourceKind: "m3u",
        sourceUrl: "https://example.com/live.m3u",
        epgUrl: "https://example.com/guide.xml",
      },
    });
    expect(created.statusCode).toBe(201);
    const base = "/api/v1/tv/live/playlists/" + created.json().data.id;
    const at = (minutes: number) =>
      new Date(Date.now() + minutes * 60000)
        .toISOString()
        .slice(0, 19)
        .replace(/\D/g, "") + " +0000";
    let guide = `<tv><programme channel="test" start="${at(-60)}" stop="${at(60)}"><title>News</title></programme>
      <programme channel="test" start="${at(60)}" stop="${at(120)}"><title>Weather</title></programme></tv>`;
    let playlist =
      '#EXTM3U\n#EXTINF:-1 tvg-id="test",Local\nhttps://example.com/live.m3u8\n#EXTINF:-1 tvg-id="two",Second\nhttps://example.com/live.m3u8';
    const fetch = vi
      .spyOn(outbound, "outboundFetch")
      .mockImplementation(async (url) => ({
        status: 200,
        headers: new Headers(),
        body: url.endsWith(".xml") ? guide : playlist,
      }));
    try {
      const sync = () =>
        app.inject({ method: "POST", url: base + "/sync", headers });
      expect((await sync()).statusCode).toBe(202);
      const channels = await app.inject({
        method: "GET",
        url: base + "/channels",
        headers,
      });
      const [channel, second] = channels.json().data;
      const secondUrl = "/api/v1/tv/live/channels/" + second.id;
      expect(
        (
          await app.inject({
            method: "PUT",
            url: secondUrl + "/favorite",
            headers,
            payload: { favorite: true },
          })
        ).statusCode,
      ).toBe(200);
      expect(channel.currentProgram.title).toBe("News");
      expect(channel.streamUrl).toBeUndefined();
      const url = "/api/v1/tv/live/channels/" + channel.id;
      const detail = () => app.inject({ method: "GET", url, headers });
      expect((await detail()).json().data.upcomingPrograms[0].title).toBe(
        "Weather",
      );
      expect(channel.favorite).toBe(false);
      for (const favorite of [true, true, false]) {
        const saved = await app.inject({
          method: "PUT",
          url: url + "/favorite",
          headers,
          payload: { favorite },
        });
        expect(saved.statusCode).toBe(200);
        expect((await detail()).json().data.favorite).toBe(favorite);
        const listed = await app.inject({
          method: "GET",
          url: base + "/channels",
          headers,
        });
        expect(listed.json().data[0].favorite).toBe(favorite);
      }
      const disabled = await app.inject({
        method: "PATCH",
        url,
        headers,
        payload: { enabled: false },
      });
      expect(disabled.statusCode).toBe(200);
      expect((await sync()).statusCode).toBe(202);
      expect((await detail()).json().data.enabled).toBe(false);
      expect(
        (await app.inject({ method: "GET", url: secondUrl, headers })).json()
          .data,
      ).toMatchObject({ name: "Second", favorite: true });
      // Guide IDs can be added or removed without replacing the channel.
      playlist = playlist.replace(' tvg-id="two"', "");
      expect((await sync()).statusCode).toBe(202);
      playlist = playlist.replace(
        "EXTINF:-1,Second",
        'EXTINF:-1 tvg-id="two",Second',
      );
      expect((await sync()).statusCode).toBe(202);
      expect(
        (await app.inject({ method: "GET", url: secondUrl, headers })).json()
          .data,
      ).toMatchObject({ favorite: true });
      const [refreshed, enabled] = await Promise.all([
        sync(),
        app.inject({
          method: "PATCH",
          url,
          headers,
          payload: { enabled: true },
        }),
      ]);
      expect(refreshed.statusCode).toBe(202);
      expect(enabled.statusCode).toBe(200);
      expect((await detail()).json().data.enabled).toBe(true);
      expect(
        (
          await app.inject({
            method: "PATCH",
            url,
            headers,
            payload: { enabled: false },
          })
        ).statusCode,
      ).toBe(200);
      // Reusing both the name and guide ID must not redirect a favorite
      // or a saved channel link to new content.
      playlist = playlist.replace(
        "Second\nhttps://example.com/live.m3u8",
        "Second\nhttps://example.com/new.m3u8",
      );
      expect((await sync()).statusCode).toBe(202);
      expect(
        (await app.inject({ method: "GET", url: secondUrl, headers }))
          .statusCode,
      ).toBe(404);
      const moved = (
        await app.inject({ method: "GET", url: base + "/channels", headers })
      ).json().data[1];
      expect(moved).toMatchObject({ name: "Second", favorite: false });
      expect(moved.id).not.toBe(second.id);
      // Reusing a guide ID or a URL for a different station must not
      // transfer the previous station's ID, favorite or disabled flag.
      playlist = playlist
        .replace('",Second', '",Successor')
        .replace("test", "new-id")
        .replace("Local", "Other");
      expect((await sync()).statusCode).toBe(202);
      expect((await detail()).statusCode).toBe(404);
      const updated = (
        await app.inject({ method: "GET", url: base + "/channels", headers })
      ).json().data;
      expect(updated[0]).toMatchObject({ name: "Other", enabled: true });
      expect(updated[1]).toMatchObject({ name: "Successor", favorite: false });
      expect(updated[1].id).not.toBe(moved.id);
      // Change the configured guide while the old channel fetch is in flight.
      fetch.mockImplementationOnce(async () => {
        const edited = await app.inject({
          method: "PATCH",
          url: base,
          headers,
          payload: { epgUrl: "https://example.com/next.xml" },
        });
        expect(edited.statusCode).toBe(200);
        return {
          status: 200,
          headers: new Headers(),
          body: playlist.replace("Successor", "Stale"),
        };
      });
      expect((await sync()).statusCode).toBe(409);
      guide = "<html/>";
      expect((await sync()).statusCode).toBeGreaterThanOrEqual(400);
      expect(
        (
          await app.inject({ method: "GET", url: base + "/channels", headers })
        ).json().data,
      ).toEqual(updated);
    } finally {
      fetch.mockRestore();
    }
  });
});
