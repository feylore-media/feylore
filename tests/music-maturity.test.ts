import { testDatabaseUrl } from "./helpers/test-database.js";
import { createHash } from "node:crypto";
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
import { computeReplayGainLinear } from "../src/shared/playback.js";
import { isQualifyingMusicPlay } from "../src/shared/music-domain.js";
import { parseSyncedLrc } from "../src/server/modules/music/lrclib.js";
import { releaseToPayload } from "../src/providers/musicbrainz/canonical-map.js";

const DATABASE_URL = testDatabaseUrl();

describe("Music Module Maturity (Waves 1-4)", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let cookie = "";
  let userId = "";
  const origin = "http://localhost:5173";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-music-maturity-"),
    );

    const migratePool = createPool(DATABASE_URL);
    const migrateDb = createDb(migratePool);
    await migrate(migrateDb, { migrationsFolder: "./drizzle" });
    await seed(migrateDb);
    await migratePool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    pool = built.pool;
    const db = createDb(pool);

    userId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "music-maturity@test.local"));
    await db.insert(schema.users).values({
      id: userId,
      email: "music-maturity@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2053",
      profileHandle: "musicmature",
      displayName: "Music Maturity",
      passwordHash: await hash("PrimaryPassword123!"),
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
      headers: { origin, "content-type": "application/json" },
      payload: {
        email: "music-maturity@test.local",
        password: "PrimaryPassword123!",
      },
    });
    cookie = login.headers["set-cookie"]?.toString() ?? "";
  }, 60000);

  afterAll(async () => {
    if (app) await app.close();
  });

  it("verifies ReplayGain math, qualifying play thresholds, LRC parsing, and MusicBrainz mapping", () => {
    expect(
      computeReplayGainLinear({ trackGainDb: -6, trackPeak: 0.9 }, "track", 0),
    ).toBeCloseTo(0.501, 2);
    // Clipping prevention caps linear gain at 1 / peak
    expect(
      computeReplayGainLinear({ trackGainDb: 6, trackPeak: 0.95 }, "track", 0),
    ).toBeLessThanOrEqual(1 / 0.95 + 0.0001);

    expect(isQualifyingMusicPlay(120, 200)).toBe(true);
    expect(isQualifyingMusicPlay(40, 200)).toBe(false);
    expect(isQualifyingMusicPlay(240, 900)).toBe(true);

    const parsed = parseSyncedLrc("[00:12.50]Line one\n[01:02.00]Line two");
    expect(parsed).toEqual([
      { timeSeconds: 12.5, text: "Line one" },
      { timeSeconds: 62, text: "Line two" },
    ]);

    const mb = releaseToPayload({
      id: "11111111-1111-4111-8111-111111111111",
      title: "Kid A",
      date: "2000-10-02",
      country: "GB",
      "artist-credit": [{ name: "Radiohead" }],
      "release-group": {
        id: "22222222-2222-4222-8222-222222222222",
        "primary-type": "Album",
        "secondary-types": ["Compilation"],
      },
      tags: [{ name: "electronic", count: 10 }],
    });
    expect(mb.releaseType).toBe("album");
    expect(mb.secondaryTypes).toEqual(["compilation"]);
    expect(mb.genres).toEqual(["electronic"]);
    expect(String(mb.coverUrl)).toContain("coverartarchive.org/release/");
  });

  it("manages release groups, alternate pressings, multi-disc, physical vinyl, duplicate playlists, M3U/XSPF, and music goals", async () => {
    // 1. Create Release Group + two alternate pressings
    const rgRes = await app.inject({
      method: "POST",
      url: "/api/v1/music/release-groups",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        title: "In Rainbows",
        primaryType: "album",
        firstReleaseDate: "2007-10-10",
      },
    });
    expect(rgRes.statusCode).toBe(201);
    const rgId = rgRes.json().data.id as string;

    const a1Res = await app.inject({
      method: "POST",
      url: "/api/v1/music/albums",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        title: "In Rainbows",
        releaseGroupId: rgId,
        releaseType: "album",
        editionLabel: "Original 2007 Release",
        releaseDate: "2007-10-10",
        recordLabel: "XL Recordings",
        catalogNumber: "XLCD 324",
        totalDiscs: 2,
        artistNames: ["Radiohead"],
        genres: ["Alternative Rock", "Art Rock"],
      },
    });
    expect(a1Res.statusCode).toBe(201);
    const album1 = a1Res.json().data;

    const a2Res = await app.inject({
      method: "POST",
      url: "/api/v1/music/albums",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        title: "In Rainbows",
        releaseGroupId: rgId,
        releaseType: "album",
        editionLabel: "Discbox 2xCD + 2xLP",
        releaseDate: "2007-12-03",
        artistNames: ["Radiohead"],
      },
    });
    expect(a2Res.statusCode).toBe(201);

    // Add 2 tracks across 2 discs + lyrics
    const t1Id = await ctx.music.createTrackForAlbum(album1.id, {
      title: "15 Step",
      discNumber: 1,
      trackNumber: 1,
      durationSeconds: 237,
    });
    const t2Id = await ctx.music.createTrackForAlbum(album1.id, {
      title: "MK 1",
      discNumber: 2,
      trackNumber: 1,
      durationSeconds: 64,
    });

    const lyricsPut = await app.inject({
      method: "PUT",
      url: `/api/v1/music/tracks/${t1Id}/lyrics`,
      headers: { cookie, origin, "content-type": "application/json" },
      payload: { lyrics: "[00:05.00]How come I end up where I started" },
    });
    expect(lyricsPut.statusCode).toBe(200);
    expect(lyricsPut.json().data.lyricsSynced).toBe(true);

    // Verify alternate pressing & multi-disc detail
    const detailRes = await app.inject({
      method: "GET",
      url: `/api/v1/music/albums/${album1.slug}`,
      headers: { cookie },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().data.alternateReleases).toHaveLength(1);
    expect(detailRes.json().data.tracks).toHaveLength(2);

    // Verify Release Group collapsing vs individual pressings & dedicated Track browsing
    const groupedAlbums = await app.inject({
      method: "GET",
      url: "/api/v1/music/albums?groupByReleaseGroup=true",
      headers: { cookie },
    });
    expect(groupedAlbums.statusCode).toBe(200);
    expect(groupedAlbums.json().data).toHaveLength(1);
    expect(groupedAlbums.json().data[0].editionCount).toBe(2);

    const allPressings = await app.inject({
      method: "GET",
      url: "/api/v1/music/albums?groupByReleaseGroup=false",
      headers: { cookie },
    });
    expect(allPressings.statusCode).toBe(200);
    expect(allPressings.json().data).toHaveLength(2);

    const trackBrowse = await app.inject({
      method: "GET",
      url: "/api/v1/music/tracks?q=15",
      headers: { cookie },
    });
    expect(trackBrowse.statusCode).toBe(200);
    expect(trackBrowse.json().data).toHaveLength(1);
    expect(trackBrowse.json().data[0].title).toBe("15 Step");

    // Manual physical album listen (distinct from ownership)
    const manualListen = await app.inject({
      method: "POST",
      url: `/api/v1/music/albums/${album1.slug}/listen`,
      headers: { cookie, origin, "content-type": "application/json" },
      payload: { source: "vinyl" },
    });
    expect(manualListen.statusCode).toBe(201);
    expect(manualListen.json().data.source).toBe("vinyl");

    // 2. Physical Vinyl ownership (works on physical-only / fileless release!)
    const physPost = await app.inject({
      method: "POST",
      url: `/api/v1/music/albums/${album1.slug}/physical`,
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        format: "vinyl_12",
        edition: "180g UK First Pressing",
        catalogNumber: "XLLP 324",
        rpm: "33⅓ RPM",
        colorVariant: "Black",
        location: "Record Crate 1",
      },
    });
    expect(physPost.statusCode).toBe(201);
    expect(physPost.json().data.format).toBe("vinyl_12");

    // 3. Duplicate playlist entries + entry-ID removal + M3U8 & XSPF roundtrip
    const plRes = await app.inject({
      method: "POST",
      url: "/api/v1/music/playlists",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: { name: "Late Night Mix" },
    });
    expect(plRes.statusCode).toBe(201);
    const plSlug = plRes.json().data.slug as string;

    // Add t1 twice + t2 once (duplicates allowed!)
    for (const tid of [t1Id, t2Id, t1Id]) {
      const addRes = await app.inject({
        method: "POST",
        url: `/api/v1/music/playlists/${plSlug}/tracks`,
        headers: { cookie, origin, "content-type": "application/json" },
        payload: { trackId: tid },
      });
      expect(addRes.statusCode).toBe(201);
    }

    const plDetail = await app.inject({
      method: "GET",
      url: `/api/v1/music/playlists/${plSlug}`,
      headers: { cookie },
    });
    expect(plDetail.json().data.tracks).toHaveLength(3);

    // Export M3U8 and re-import safely (with one unknown track + host path that must not be read)
    const expM3u = await app.inject({
      method: "GET",
      url: `/api/v1/music/playlists/${plSlug}/export?format=m3u`,
      headers: { cookie },
    });
    expect(expM3u.statusCode).toBe(200);
    const m3uBody = `${expM3u.body}\n#EXTINF:180,Unknown Artist - Missing Song\n/etc/passwd\n`;

    const impRes = await app.inject({
      method: "POST",
      url: "/api/v1/music/playlists/import",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        name: "Imported M3U Mix",
        format: "m3u",
        content: m3uBody,
      },
    });
    expect(impRes.statusCode).toBe(201);
    expect(impRes.json().data.matchedCount).toBe(3);
    expect(impRes.json().data.unmatchedCount).toBe(1);

    // Export XSPF and re-import preserving duplicate order
    const expXspf = await app.inject({
      method: "GET",
      url: `/api/v1/music/playlists/${plSlug}/export?format=xspf`,
      headers: { cookie },
    });
    expect(expXspf.statusCode).toBe(200);
    expect(expXspf.body).toContain("<playlist");
    const impXspf = await app.inject({
      method: "POST",
      url: "/api/v1/music/playlists/import",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        name: "Imported XSPF Mix",
        format: "xspf",
        content: expXspf.body,
      },
    });
    expect(impXspf.statusCode).toBe(201);
    expect(impXspf.json().data.matchedCount).toBe(3);

    // Remove just ONE duplicate entry by entryId
    const entryToRemove = plDetail.json().data.tracks[2].playlistEntryId;
    const delEntry = await app.inject({
      method: "DELETE",
      url: `/api/v1/music/playlists/${plSlug}/entries/${entryToRemove}`,
      headers: { cookie, origin },
    });
    expect(delEntry.statusCode).toBe(204);
    const plAfterDel = await app.inject({
      method: "GET",
      url: `/api/v1/music/playlists/${plSlug}`,
      headers: { cookie },
    });
    expect(plAfterDel.json().data.tracks).toHaveLength(2);

    // 4. Qualifying listening events + Music Goal evaluation (both track & completed album!)
    for (const tid of [t1Id, t2Id]) {
      const listenRes = await app.inject({
        method: "POST",
        url: `/api/v1/music/tracks/${tid}/listen`,
        headers: { cookie, origin, "content-type": "application/json" },
        payload: { listenedSeconds: 180, source: "web" },
      });
      expect(listenRes.statusCode).toBe(201);
      expect(listenRes.json().data.qualifying).toBe(true);
    }

    const albumGoalRes = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        title: "Complete Albums",
        metric: "albums",
        target: 1,
        activity: "finish",
        basis: "completed",
        domains: ["music"],
      },
    });
    expect(albumGoalRes.statusCode).toBe(200);
    const albumGoalEval = await app.inject({
      method: "GET",
      url: `/api/v1/goals/${albumGoalRes.json().data.id}/progress`,
      headers: { cookie },
    });
    expect(albumGoalEval.statusCode).toBe(200);
    expect(albumGoalEval.json().data.current).toBe(1);

    const trackGoalRes = await app.inject({
      method: "POST",
      url: "/api/v1/goals",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        title: "Qualifying Tracks",
        metric: "tracks",
        target: 2,
        activity: "consume",
        basis: "consumed",
        domains: ["music"],
      },
    });
    expect(trackGoalRes.statusCode).toBe(200);
    const trackGoalEval = await app.inject({
      method: "GET",
      url: `/api/v1/goals/${trackGoalRes.json().data.id}/progress`,
      headers: { cookie },
    });
    expect(trackGoalEval.statusCode).toBe(200);
    expect(trackGoalEval.json().data.current).toBe(2);

    // 5. OpenSubsonic API with dedicated revocable app password (primary password rejected!)
    const credRes = await app.inject({
      method: "POST",
      url: "/api/v1/account/client-credentials",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: { label: "Symfonium Phone", clientType: "opensubsonic" },
    });
    expect(credRes.statusCode).toBe(201);
    const { id: credId, clientLogin, appPassword } = credRes.json().data;
    expect(appPassword).toBeTruthy();

    // Primary login password MUST NOT authenticate OpenSubsonic
    const badPing = await app.inject({
      method: "GET",
      url: `/rest/ping.view?u=${encodeURIComponent(clientLogin)}&p=PrimaryPassword123!&v=1.16.1&c=test&f=json`,
    });
    expect(badPing.json()["subsonic-response"].status).toBe("failed");

    // Salted MD5 token using dedicated appPassword succeeds
    const salt = "feyloreSalt99";
    const token = createHash("md5")
      .update(appPassword + salt)
      .digest("hex");
    const authQs = `u=${encodeURIComponent(clientLogin)}&t=${token}&s=${salt}&v=1.16.1&c=symfonium&f=json`;

    const okPing = await app.inject({
      method: "GET",
      url: `/rest/ping.view?${authQs}`,
    });
    expect(okPing.json()["subsonic-response"].status).toBe("ok");
    expect(okPing.json()["subsonic-response"].openSubsonic).toBe(true);

    // XML response format also supported
    const xmlPing = await app.inject({
      method: "GET",
      url: `/rest/ping.view?u=${encodeURIComponent(clientLogin)}&t=${token}&s=${salt}&v=1.16.1&c=symfonium&f=xml`,
    });
    expect(xmlPing.statusCode).toBe(200);
    expect(xmlPing.body).toContain("<subsonic-response");
    expect(xmlPing.body).toContain('status="ok"');

    // 6. ListenBrainz personal account defaults scrobble to disabled (opt-in consent) & excludes token from GET
    const lbConn = await app.inject({
      method: "POST",
      url: "/api/v1/account/connected-accounts",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        providerKey: "listenbrainz",
        accessToken: "lb-secret-token-xyz",
        externalUsername: "musicmature_lb",
      },
    });
    expect(lbConn.statusCode).toBe(201);
    const lbList = await app.inject({
      method: "GET",
      url: "/api/v1/account/connected-accounts",
      headers: { cookie },
    });
    expect(lbList.statusCode).toBe(200);
    const lbJson = JSON.stringify(lbList.json());
    expect(lbJson).not.toContain("lb-secret-token-xyz");
    const lbEntry = lbList
      .json()
      .data.connections.find(
        (a: { providerKey: string }) => a.providerKey === "listenbrainz",
      );
    expect(lbEntry?.syncPreferences?.scrobble ?? "disabled").toBe("disabled");
    expect(lbEntry?.syncPreferences?.now_playing ?? "disabled").toBe(
      "disabled",
    );

    // Verify OpenSubsonic library isolation: another user without access to album1 cannot fetch it
    const otherUserId = generateId();
    await ctx.db.insert(schema.users).values({
      id: otherUserId,
      email: "music-other@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2054",
      profileHandle: "musicother",
      displayName: "Other User",
      passwordHash: await hash("OtherPassword123!"),
    });
    await ctx.db.insert(schema.userPreferences).values({ userId: otherUserId });
    const otherCred = await ctx.clientCredentials.createForUser(
      otherUserId,
      "musicother",
      { label: "Other App", clientType: "opensubsonic" },
    );
    const otherSalt = "otherSalt1";
    const otherTok = createHash("md5")
      .update(otherCred.appPassword + otherSalt)
      .digest("hex");
    const otherAlbumRes = await app.inject({
      method: "GET",
      url: `/rest/getAlbum.view?u=musicother&t=${otherTok}&s=${otherSalt}&v=1.16.1&c=test&f=json&id=${album1.id}`,
    });
    expect(otherAlbumRes.json()["subsonic-response"].status).toBe("failed");

    // 7. Music Smart Shelf filter compilation (genre)
    const shelfRes = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: { cookie, origin, "content-type": "application/json" },
      payload: {
        name: "Owned Art Rock",
        kind: "basic",
        scope: "music",
        membershipExpression: {
          type: "group",
          operator: "and",
          children: [
            { type: "rule", field: "genre", operator: "eq", value: "Art Rock" },
          ],
        },
      },
    });
    expect(shelfRes.statusCode).toBe(200);
    const shelfItems = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfRes.json().data.id}/items`,
      headers: { cookie },
    });
    expect(shelfItems.statusCode).toBe(200);
    expect(shelfItems.json().data.length).toBeGreaterThanOrEqual(1);

    const extRes = await app.inject({
      method: "GET",
      url: `/rest/getOpenSubsonicExtensions.view?${authQs}`,
    });
    expect(
      extRes.json()["subsonic-response"].openSubsonicExtensions.length,
    ).toBeGreaterThanOrEqual(2);

    const albumSubRes = await app.inject({
      method: "GET",
      url: `/rest/getAlbum.view?${authQs}&id=${album1.id}`,
    });
    expect(albumSubRes.json()["subsonic-response"].album.song).toHaveLength(2);

    const lyrSubRes = await app.inject({
      method: "GET",
      url: `/rest/getLyricsBySongId.view?${authQs}&id=${t1Id}`,
    });
    expect(
      lyrSubRes.json()["subsonic-response"].lyricsList.structuredLyrics[0]
        .synced,
    ).toBe(true);

    const rateSubRes = await app.inject({
      method: "GET",
      url: `/rest/setRating.view?${authQs}&id=${album1.id}&rating=5`,
    });
    expect(rateSubRes.json()["subsonic-response"].status).toBe("ok");

    // Revoking app password immediately blocks access
    const revokeRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/account/client-credentials/${credId}`,
      headers: { cookie, origin },
    });
    expect(revokeRes.statusCode).toBe(204);
    const revokedPing = await app.inject({
      method: "GET",
      url: `/rest/ping.view?${authQs}`,
    });
    expect(revokedPing.json()["subsonic-response"].status).toBe("failed");
  });
});
