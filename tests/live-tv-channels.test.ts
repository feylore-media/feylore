import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createDb, createPool } from "../src/server/db/client.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { buildApp } from "../src/server/http/app.js";
import * as outbound from "../src/server/modules/metadata/outbound-fetch.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

vi.mock("node:dns/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:dns/promises")>()),
  lookup: async (hostname: string) => {
    if (hostname === "evil-rebind.example.com") {
      return [{ address: "127.0.0.1", family: 4 }];
    }
    if (
      [
        "iptv.example.com",
        "cdn.example.com",
        "keys.example.com",
        "epg.example.com",
      ].includes(hostname)
    ) {
      return [{ address: "198.51.100.25", family: 4 }];
    }
    throw new Error(`Unexpected test DNS lookup: ${hostname}`);
  },
}));

const DATABASE_URL = testDatabaseUrl();
const ORIGIN = "http://localhost:5173";

// Minimal valid 1x1 PNG
const VALID_PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

describe("Live TV & Feylore Channels behavioral integration guarantees", () => {
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let db: ReturnType<typeof createDb>;
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let storageDir: string;

  let curatorCookie: string;
  let curatorId: string;
  let memberCookie: string;
  let memberId: string;

  let restrictedMovieId: string;
  let sharedMovieId: string;

  beforeAll(async () => {
    storageDir = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-livetv-it-"));
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET =
      "test-secret-minimum-32-characters-long-livetv";
    process.env.APP_URL = ORIGIN;
    process.env.STORAGE_ROOT = storageDir;

    const setupPool = createPool(DATABASE_URL);
    const setupDb = createDb(setupPool);
    await migrate(setupDb, { migrationsFolder: "./drizzle" });
    await seed(setupDb);
    await setupPool.end();

    const built = await buildApp({ rateLimitMax: 2000 });
    app = built.app;
    pool = built.pool;
    ctx = built.ctx;
    db = createDb(pool);
    await app.ready();

    const pwHash = await hash("Password123!");
    const curatorRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.CURATOR),
    });
    const memberRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });

    curatorId = generateId();
    await db.insert(schema.users).values({
      id: curatorId,
      email: "curator-ch@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2048",
      profileHandle: "curator_ch",
      displayName: "Channel Curator",
      passwordHash: pwHash,
    });
    await db.insert(schema.userRoles).values({
      userId: curatorId,
      roleId: curatorRole!.id,
    });

    memberId = generateId();
    await db.insert(schema.users).values({
      id: memberId,
      email: "viewer-ch@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2049",
      profileHandle: "viewer_ch",
      displayName: "Channel Viewer",
      passwordHash: pwHash,
    });
    await db.insert(schema.userRoles).values({
      userId: memberId,
      roleId: memberRole!.id,
    });

    const loginUser = async (email: string) => {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin: ORIGIN },
        payload: { email, password: "Password123!" },
      });
      expect(res.statusCode).toBe(200);
      return res.headers["set-cookie"] as string;
    };

    curatorCookie = await loginUser("curator-ch@test.local");
    memberCookie = await loginUser("viewer-ch@test.local");

    // Register storage location + 2 playable movie fixtures:
    // - restrictedMovieId: ONLY in curator's library (NOT in member's library!)
    // - sharedMovieId: in BOTH curator's and member's libraries
    const storageLocId = generateId();
    await db.insert(schema.storageLocations).values({
      id: storageLocId,
      name: "Test Media",
      kind: "managed",
      rootPath: storageDir,
      hashEnabled: true,
      operations: { write: true, move: true, delete: true, hardlink: false },
    });
    await ctx.files.loadStorageLocations();

    const makePlayableMovie = async (
      title: string,
      runtimeSeconds: number,
      grantToUserIds: string[],
    ) => {
      const rel = `${title.toLowerCase().replace(/\s+/g, "-")}.mp4`;
      await fs.writeFile(path.join(storageDir, rel), Buffer.alloc(2048, 0x11));
      const fileId = await ctx.files.registerFileAtLocation({
        storageLocationId: storageLocId,
        relativePath: rel,
        size: 2048,
        mediaType: "video/mp4",
      });
      const movieId = await ctx.movies.createMovie({
        title,
        runtimeSeconds,
      });
      const expr = await db.query.creativeWorkExpressions.findFirst({
        where: eq(schema.creativeWorkExpressions.workId, movieId),
      });
      const manif = await db.query.creativeWorkManifestations.findFirst({
        where: eq(schema.creativeWorkManifestations.expressionId, expr!.id),
      });
      const repId = await ctx.representations.create({
        domainModule: "movies",
        manifestationId: manif!.id,
        format: "mp4",
      });
      await db.insert(schema.representationFiles).values({
        representationId: repId,
        fileId,
        role: "content",
        sortOrder: 0,
      });
      for (const uid of grantToUserIds) {
        await ctx.libraryMembership.add(uid, "movie", movieId);
      }
      return movieId;
    };

    restrictedMovieId = await makePlayableMovie("Vault Restricted Cut", 3600, [
      curatorId,
    ]);
    sharedMovieId = await makePlayableMovie("Public Domain Classic", 3600, [
      curatorId,
      memberId,
    ]);
  });

  afterAll(async () => {
    await ctx?.liveTv.close();
    ctx?.channelRealtime.closeAll();
    await app?.close();
    await fs.rm(storageDir, { recursive: true, force: true }).catch(() => {});
  });

  it("isolates personal IPTV sources, auto-discovers XMLTV, rewrites nested HLS keys/segments, and blocks SSRF redirects & SVG logos", async () => {
    const curatorHeaders = { cookie: curatorCookie, origin: ORIGIN };
    const memberHeaders = { cookie: memberCookie, origin: ORIGIN };

    const nowMs = Date.now();
    const fmtXmlTime = (ms: number) => {
      const iso = new Date(ms).toISOString();
      return `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)} +0000`;
    };

    const m3uPayload = `#EXTM3U url-tvg="https://epg.example.com/auto.xml"
#EXTINF:-1 tvg-id="priv1" tvg-chno="12" tvg-logo="https://cdn.example.com/logo.png" group-title="Science",Curator Science HD
https://iptv.example.com/live/science.m3u8
#EXTINF:-1 tvg-id="svg1" tvg-logo="https://cdn.example.com/evil.svg" radio="true" group-title="Radio",Science Radio
https://iptv.example.com/radio/science.mp3`;

    const xmlPayload = `<tv>
  <programme channel="priv1" start="${fmtXmlTime(nowMs - 1800_000)}" stop="${fmtXmlTime(nowMs + 1800_000)}">
    <title>Orbital Mechanics Live</title>
    <category>Science</category>
  </programme>
</tv>`;

    const outboundSpy = vi
      .spyOn(outbound, "outboundFetch")
      .mockImplementation(async (url) => ({
        status: 200,
        headers: new Headers({ etag: '"v1"' }),
        body: url.includes(".xml") ? xmlPayload : m3uPayload,
      }));

    const originalFetch = globalThis.fetch;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const u = String(input);
        if (u === "https://cdn.example.com/logo.png") {
          return new Response(new Uint8Array(VALID_PNG_BYTES), {
            status: 200,
            headers: { "content-type": "image/png" },
          });
        }
        if (u === "https://cdn.example.com/evil.svg") {
          return new Response("<svg><script>alert(1)</script></svg>", {
            status: 200,
            headers: { "content-type": "image/svg+xml" },
          });
        }
        if (u === "https://iptv.example.com/live/science.m3u8") {
          const hls = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-KEY:METHOD=AES-128,URI="https://keys.example.com/secret.key"
#EXTINF:6.0,
https://cdn.example.com/seg_ok.ts
#EXTINF:6.0,
https://cdn.example.com/seg_ssrf_redirect.ts`;
          return new Response(hls, {
            status: 200,
            headers: { "content-type": "application/vnd.apple.mpegurl" },
          });
        }
        if (u === "https://cdn.example.com/seg_ok.ts") {
          return new Response(new Uint8Array([0x47, 0x40, 0x00, 0x10]), {
            status: 200,
            headers: { "content-type": "video/mp2t" },
          });
        }
        if (u === "https://cdn.example.com/seg_ssrf_redirect.ts") {
          return new Response(null, {
            status: 302,
            headers: { location: "http://127.0.0.1:9000/internal-secret" },
          });
        }
        if (u === "https://keys.example.com/secret.key") {
          return new Response(null, {
            status: 302,
            headers: { location: "https://evil-rebind.example.com/pwn" },
          });
        }
        return new Response("not found", { status: 404 });
      });

    try {
      // Create personal IPTV source with credentials
      const created = await app.inject({
        method: "POST",
        url: "/api/v1/tv/live/playlists",
        headers: curatorHeaders,
        payload: {
          name: "Curator Personal Feed",
          sourceKind: "m3u",
          visibility: "personal",
          sourceUrl: "https://iptv.example.com/playlist.m3u8",
          authType: "bearer",
          authSecret: "super-private-iptv-token",
          maxConnections: 2,
        },
      });
      expect(created.statusCode).toBe(201);
      const playlist = created.json().data;
      expect(playlist.visibility).toBe("personal");
      expect(playlist.hasCredentials).toBe(true);
      expect(JSON.stringify(playlist)).not.toContain(
        "super-private-iptv-token",
      );

      const syncRes = await app.inject({
        method: "POST",
        url: `/api/v1/tv/live/playlists/${playlist.id}/sync`,
        headers: curatorHeaders,
      });
      expect(syncRes.statusCode).toBe(202);
      expect(syncRes.json().data.channelCount).toBe(2);

      // Member MUST NOT see curator's personal source or channels in list or guide!
      const memberList = await app.inject({
        method: "GET",
        url: "/api/v1/tv/live/playlists",
        headers: memberHeaders,
      });
      expect(memberList.json().data).toHaveLength(0);

      const memberDirect = await app.inject({
        method: "GET",
        url: `/api/v1/tv/live/playlists/${playlist.id}`,
        headers: memberHeaders,
      });
      expect(memberDirect.statusCode).toBe(404);

      const curatorGuide = await app.inject({
        method: "GET",
        url: "/api/v1/tv/live/guide",
        headers: curatorHeaders,
      });
      expect(curatorGuide.statusCode).toBe(200);
      expect(curatorGuide.json().data.channels).toHaveLength(2);
      const videoCh = curatorGuide
        .json()
        .data.channels.find(
          (c: { mediaKind: string }) => c.mediaKind === "video",
        );
      const radioCh = curatorGuide
        .json()
        .data.channels.find(
          (c: { mediaKind: string }) => c.mediaKind === "audio",
        );
      expect(videoCh.nowPlaying.title).toBe("Orbital Mechanics Live");
      expect(videoCh.logoUrl).toBe(
        `/api/v1/tv/live/channels/${videoCh.id}/logo`,
      );

      // Valid PNG logo succeeds; SVG logo is rejected
      const okLogo = await app.inject({
        method: "GET",
        url: `/api/v1/tv/live/channels/${videoCh.id}/logo`,
        headers: curatorHeaders,
      });
      expect(okLogo.statusCode).toBe(200);
      expect(okLogo.headers["content-type"]).toBe("image/png");

      const svgLogo = await app.inject({
        method: "GET",
        url: `/api/v1/tv/live/channels/${radioCh.id}/logo`,
        headers: curatorHeaders,
      });
      expect(svgLogo.statusCode).toBe(422);

      // Playback manifest never exposes raw upstream streamUrl
      const pb = await app.inject({
        method: "GET",
        url: `/api/v1/tv/live/channels/${videoCh.id}/playback`,
        headers: curatorHeaders,
      });
      expect(pb.statusCode).toBe(200);
      expect(pb.json().data.sources[0].url).toBe(
        `/api/v1/tv/live/channels/${videoCh.id}/hls.m3u8`,
      );

      // Proxied HLS manifest rewrites both segments and #EXT-X-KEY URI
      const hlsRes = await app.inject({
        method: "GET",
        url: `/api/v1/tv/live/channels/${videoCh.id}/hls.m3u8`,
        headers: curatorHeaders,
      });
      expect(hlsRes.statusCode).toBe(200);
      const rewrittenText = hlsRes.body;
      expect(rewrittenText).not.toContain("https://cdn.example.com");
      expect(rewrittenText).not.toContain("https://keys.example.com");

      const resourceUrls = Array.from(
        rewrittenText.matchAll(
          /\/api\/v1\/tv\/live\/channels\/[^"\s]+\/hls-resource\?token=[^"\s]+/g,
        ),
      ).map((m) => m[0]);
      expect(resourceUrls).toHaveLength(3); // 1 key + 2 segments

      // Member attempting to fetch curator's signed personal HLS token MUST get 404!
      const memberSteal = await app.inject({
        method: "GET",
        url: resourceUrls[1]!,
        headers: memberHeaders,
      });
      expect(memberSteal.statusCode).toBe(404);

      // Curator fetching valid public segment succeeds
      const segOk = await app.inject({
        method: "GET",
        url: resourceUrls[1]!,
        headers: curatorHeaders,
      });
      expect(segOk.statusCode).toBe(200);

      // Curator fetching segment that 302-redirects to 127.0.0.1 is BLOCKED by nested SSRF check!
      const segLoopbackRedirect = await app.inject({
        method: "GET",
        url: resourceUrls[2]!,
        headers: curatorHeaders,
      });
      expect(segLoopbackRedirect.statusCode).toBe(422);

      // Curator fetching #EXT-X-KEY that redirects to DNS-rebound 127.0.0.1 host is BLOCKED!
      const keyDnsRebind = await app.inject({
        method: "GET",
        url: resourceUrls[0]!,
        headers: curatorHeaders,
      });
      expect(keyDnsRebind.statusCode).toBe(422);
    } finally {
      outboundSpy.mockRestore();
      fetchSpy.mockRestore();
      globalThis.fetch = originalFetch;
    }
  });

  it("enforces one authoritative Feylore Channel timeline across differing viewer permissions, boundary revisions, chat moderation, and revocable IPTV exports", async () => {
    const curatorHeaders = { cookie: curatorCookie, origin: ORIGIN };
    const memberHeaders = { cookie: memberCookie, origin: ORIGIN };

    // Create an instance-visible channel programmed sequentially with [restrictedMovie, sharedMovie]
    const createRes = await app.inject({
      method: "POST",
      url: "/api/v1/channels",
      headers: curatorHeaders,
      payload: {
        name: "Archive Screening Network",
        callsign: "KARC",
        channelNumber: 7,
        visibility: "instance",
        channelKind: "video",
        timezone: "UTC",
        branding: {
          accentPreset: "violet",
          layoutPreset: "standard",
          watermarkEnabled: true,
          watermarkText: "KARC-7",
          showWhatsNext: true,
          tickerEnabled: true,
          tickerText: "Tonight: Classic Double Feature",
          intermissionTitle: "Intermission",
        },
        blocks: [
          {
            name: "Double Feature",
            blockKind: "rotation",
            playbackOrder: "sequential",
            repeatAvoidanceWindow: 0,
            sourceKind: "manual_items",
            manualItems: [
              { workType: "movie", workId: restrictedMovieId, weight: 1 },
              { workType: "movie", workId: sharedMovieId, weight: 1 },
            ],
          },
        ],
      },
    });
    expect(createRes.statusCode).toBe(201);
    const channel = createRes.json().data;
    const slug = channel.slug as string;

    // Member arrives FIRST, Curator arrives SECOND: arrival order must not alter programming!
    const [memberTune, curatorTune] = await Promise.all([
      app.inject({
        method: "GET",
        url: `/api/v1/channels/${slug}/tune-in`,
        headers: memberHeaders,
      }),
      app.inject({
        method: "GET",
        url: `/api/v1/channels/${slug}/tune-in`,
        headers: curatorHeaders,
      }),
    ]);
    expect(memberTune.statusCode).toBe(200);
    expect(curatorTune.statusCode).toBe(200);

    const cNow = curatorTune.json().data.nowPlaying;
    const mNow = memberTune.json().data.nowPlaying;

    // Authoritative timeline timestamps MUST match identically!
    expect(cNow.startsAt).toBe(mNow.startsAt);
    expect(cNow.endsAt).toBe(mNow.endsAt);
    expect(cNow.durationSeconds).toBe(mNow.durationSeconds);

    // Curator has library access to Slot 1 (Vault Restricted Cut)
    expect(cNow.authorized).toBe(true);
    expect(cNow.workId).toBe(restrictedMovieId);
    expect(cNow.title).toBe("Vault Restricted Cut");
    expect(cNow.playbackManifest).not.toBeNull();

    // Member LACKS library access to Slot 1: metadata, IDs, and manifest MUST be redacted,
    // while Up Next (Slot 2 = Public Domain Classic) IS authorized for Member!
    expect(mNow.authorized).toBe(false);
    expect(mNow.workId).toBeNull();
    expect(mNow.workType).toBeNull();
    expect(mNow.playbackManifest).toBeNull();
    expect(mNow.title).not.toContain("Vault Restricted Cut");

    const mNext = memberTune.json().data.whatsNext;
    expect(mNext.authorized).toBe(true);
    expect(mNext.workId).toBe(sharedMovieId);
    expect(mNext.title).toBe("Public Domain Classic");

    // Schedule edit without immediateEffective must NOT alter the currently playing slot!
    const editRes = await app.inject({
      method: "PUT",
      url: `/api/v1/channels/${slug}/blocks`,
      headers: curatorHeaders,
      payload: {
        immediateEffective: false,
        blocks: [
          {
            name: "Updated Lineup",
            blockKind: "rotation",
            playbackOrder: "sequential",
            repeatAvoidanceWindow: 0,
            sourceKind: "manual_items",
            manualItems: [
              { workType: "movie", workId: sharedMovieId, weight: 1 },
            ],
          },
        ],
      },
    });
    expect(editRes.statusCode).toBe(200);

    const afterEditTune = await app.inject({
      method: "GET",
      url: `/api/v1/channels/${slug}/tune-in`,
      headers: curatorHeaders,
    });
    expect(afterEditTune.json().data.nowPlaying.workId).toBe(restrictedMovieId);
    expect(afterEditTune.json().data.nowPlaying.startsAt).toBe(cNow.startsAt);

    // Chat posting + moderation (mute & delete)
    const msgRes = await app.inject({
      method: "POST",
      url: `/api/v1/channels/${slug}/chat`,
      headers: memberHeaders,
      payload: { body: "Hello from the screening room!" },
    });
    expect(msgRes.statusCode).toBe(201);
    const msgId = msgRes.json().data.id as string;

    const muteRes = await app.inject({
      method: "POST",
      url: `/api/v1/channels/${slug}/mute/${memberId}`,
      headers: curatorHeaders,
      payload: { durationMinutes: 10 },
    });
    expect(muteRes.statusCode).toBe(200);

    const mutedPost = await app.inject({
      method: "POST",
      url: `/api/v1/channels/${slug}/chat`,
      headers: memberHeaders,
      payload: { body: "Should be blocked while muted" },
    });
    expect(mutedPost.statusCode).toBe(403);

    const delMsg = await app.inject({
      method: "DELETE",
      url: `/api/v1/channels/${slug}/chat/${msgId}`,
      headers: curatorHeaders,
    });
    expect(delMsg.statusCode).toBe(200);

    const listChat = await app.inject({
      method: "GET",
      url: `/api/v1/channels/${slug}/chat`,
      headers: memberHeaders,
    });
    expect(listChat.json().data).toHaveLength(0);

    // Search integration must NOT leak restricted media titles via channel results
    const searchRes = await app.inject({
      method: "GET",
      url: "/api/v1/search?q=Archive",
      headers: memberHeaders,
    });
    expect(searchRes.statusCode).toBe(200);
    const channelHits = (
      searchRes.json().data as Array<{ type: string; snippet?: string }>
    ).filter(
      (item) =>
        item.type === "feylore_channel" || item.type === "live_tv_channel",
    );
    expect(JSON.stringify(channelHits)).not.toContain("Vault Restricted Cut");

    // External IPTV M3U8 & XMLTV Interoperability via revocable client_app_credentials
    // Primary password MUST be rejected!
    const primaryPwAttempt = await app.inject({
      method: "GET",
      url: "/api/iptv/channels.m3u?u=viewer_ch&p=Password123!",
    });
    expect(primaryPwAttempt.statusCode).toBe(401);

    const credRes = await app.inject({
      method: "POST",
      url: "/api/v1/account/client-credentials",
      headers: memberHeaders,
      payload: { label: "Living Room IPTV", clientType: "iptv" },
    });
    expect(credRes.statusCode).toBe(201);
    const {
      id: credId,
      clientLogin: iptvUser,
      appPassword,
    } = credRes.json().data;

    const m3uExport = await app.inject({
      method: "GET",
      url: `/api/iptv/channels.m3u?u=${encodeURIComponent(iptvUser)}&p=${encodeURIComponent(appPassword)}`,
    });
    expect(m3uExport.statusCode).toBe(200);
    expect(m3uExport.body).toContain("#EXTM3U");
    expect(m3uExport.body).toContain("Archive Screening Network");
    // Must NOT include Curator's personal IPTV channels!
    expect(m3uExport.body).not.toContain("Curator Science HD");

    const xmlExport = await app.inject({
      method: "GET",
      url: `/api/iptv/xmltv.xml?u=${encodeURIComponent(iptvUser)}&p=${encodeURIComponent(appPassword)}`,
    });
    expect(xmlExport.statusCode).toBe(200);
    expect(xmlExport.body).toContain("Public Domain Classic");
    // Member lacks access to Vault Restricted Cut, so XMLTV export MUST redact its title too!
    expect(xmlExport.body).not.toContain("Vault Restricted Cut");

    // Revoking IPTV credential immediately blocks access
    const revokeRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/account/client-credentials/${credId}`,
      headers: memberHeaders,
    });
    expect(revokeRes.statusCode).toBe(204);

    const afterRevoke = await app.inject({
      method: "GET",
      url: `/api/iptv/channels.m3u?u=${encodeURIComponent(iptvUser)}&p=${encodeURIComponent(appPassword)}`,
    });
    expect(afterRevoke.statusCode).toBe(401);

    // Deduplicated live consumption logging
    const log1 = await app.inject({
      method: "POST",
      url: "/api/v1/tv/live/consumption",
      headers: curatorHeaders,
      payload: {
        sourceType: "feylore_channel",
        sourceId: channel.id,
        actualSeconds: 30,
        mediaKind: "video",
        clientSessionId: "sess-dedup-1",
      },
    });
    expect(log1.statusCode).toBe(200);
    expect(log1.json().data.deduplicated).toBe(false);

    const log2 = await app.inject({
      method: "POST",
      url: "/api/v1/tv/live/consumption",
      headers: curatorHeaders,
      payload: {
        sourceType: "feylore_channel",
        sourceId: channel.id,
        actualSeconds: 45,
        mediaKind: "video",
        clientSessionId: "sess-dedup-1",
      },
    });
    expect(log2.statusCode).toBe(200);
    expect(log2.json().data.deduplicated).toBe(true);
    expect(log2.json().data.recordedSeconds).toBe(45);
  });
});
