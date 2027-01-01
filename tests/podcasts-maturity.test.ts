import { listDueSources } from "../src/server/modules/subscriptions/sync.js";
import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq, inArray } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { PERMISSIONS, ROLE_NAMES } from "../src/shared/permissions.js";
import { parsePodcastFeed } from "../src/server/modules/podcasts/feed-parser.js";
import {
  parsePodcastJsonChapters,
  parseVttOrSrtTranscript,
} from "../src/server/modules/podcasts/podcasting2.js";
import {
  exportOpmlFeeds,
  parseOpmlFeeds,
} from "../src/server/modules/podcasts/opml.js";
import {
  listDueSubscribedFeeds,
  redactFeedError,
} from "../src/server/modules/podcasts/feed-sync.js";
import { createPodcastListeningProvider } from "../src/server/modules/goals/providers.js";

vi.mock("node:dns/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:dns/promises")>()),
  lookup: async (hostname: string) => {
    if (
      ![
        "example.com",
        "feeds.example.com",
        "private.example.com",
        "cdn.example.com",
        "api.mangadex.org",
        "graphql.anilist.co",
        "metron.cloud",
      ].includes(hostname)
    ) {
      throw new Error(`Unexpected fixture host: ${hostname}`);
    }
    return [{ address: "192.0.2.10", family: 4 }];
  },
}));

const DATABASE_URL = testDatabaseUrl();

const PODCAST2_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
  xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>Signal &amp; Lore</title>
    <description>Deep dives into distributed craft.</description>
    <language>en-us</language>
    <link>https://feeds.example.com/signal-lore</link>
    <itunes:author>Ada Vance</itunes:author>
    <itunes:type>serial</itunes:type>
    <itunes:explicit>false</itunes:explicit>
    <itunes:category text="Technology" />
    <podcast:guid>9b024349-ccf0-5f69-a609-6b82873eab3c</podcast:guid>
    <podcast:locked>yes</podcast:locked>
    <podcast:funding url="https://feeds.example.com/support">Support Signal &amp; Lore</podcast:funding>
    <podcast:person role="host" href="https://feeds.example.com/ada">Ada Vance</podcast:person>
    <podcast:liveItem status="live" start="2026-12-25T10:00:00Z" end="2026-12-25T11:00:00Z">
      <title>Live Q&amp;A Special</title>
      <guid>live-qa-1</guid>
      <enclosure url="https://cdn.example.com/live.mp3" type="audio/mpeg" length="1024" />
    </podcast:liveItem>
    <item>
      <title>Episode 1: Foundations</title>
      <guid>ep-1</guid>
      <pubDate>Mon, 01 Dec 2025 12:00:00 GMT</pubDate>
      <itunes:duration>1800</itunes:duration>
      <itunes:season>1</itunes:season>
      <itunes:episode>1</itunes:episode>
      <itunes:episodeType>full</itunes:episodeType>
      <enclosure url="https://cdn.example.com/ep1.mp3" type="audio/mpeg" length="4096" />
      <podcast:chapters url="https://cdn.example.com/ep1-chapters.json" type="application/json+chapters" />
      <podcast:transcript url="https://cdn.example.com/ep1.vtt" type="text/vtt" language="en" />
      <podcast:person role="guest">Linus Mercer</podcast:person>
      <podcast:alternateEnclosure type="audio/opus" length="2048" bitrate="96000" title="Opus 96k">
        <podcast:source uri="https://cdn.example.com/ep1.opus" />
      </podcast:alternateEnclosure>
      <podcast:soundbite startTime="120" duration="30">Key Insight</podcast:soundbite>
    </item>
    <item>
      <title>Episode 2: Protocols</title>
      <guid>ep-2</guid>
      <pubDate>Mon, 08 Dec 2025 12:00:00 GMT</pubDate>
      <itunes:duration>2400</itunes:duration>
      <itunes:season>1</itunes:season>
      <itunes:episode>2</itunes:episode>
      <enclosure url="https://cdn.example.com/ep2.mp3" type="audio/mpeg" length="5120" />
    </item>
  </channel>
</rss>`;

const PRIVATE_FEED_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>Backstage Patron Feed</title>
    <itunes:author>Patron Studio</itunes:author>
    <item>
      <title>Secret Episode 1</title>
      <guid>priv-ep-1</guid>
      <pubDate>Tue, 09 Dec 2025 12:00:00 GMT</pubDate>
      <itunes:duration>600</itunes:duration>
      <enclosure url="https://private.example.com/secret1.mp3" type="audio/mpeg" length="2048" />
    </item>
  </channel>
</rss>`;

describe("Podcasts Maturity — Parser, Security, Domain State, gPodder & Cross-Module", () => {
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let db: ReturnType<typeof createDb>;
  let storageRoot = "";
  let cookieA = "";
  let cookieB = "";
  let cookieNoAdd = "";
  let userAId = "";
  let userBId = "";
  let userNoAddId = "";
  let noAddRoleId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-podcasts-maturity-"),
    );
    process.env.STORAGE_ROOT = storageRoot;

    const setupPool = createPool(DATABASE_URL);
    const setupDb = createDb(setupPool);
    await migrate(setupDb, { migrationsFolder: "./drizzle" });
    await seed(setupDb);
    await setupPool.end();

    const built = await buildApp();
    ctx = built.ctx;
    app = built.app;
    pool = built.pool;
    db = createDb(pool);

    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    const memberRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });

    userAId = generateId();
    userBId = generateId();
    userNoAddId = generateId();
    noAddRoleId = generateId();
    await db.insert(schema.users).values([
      {
        id: userAId,
        email: "pod-a@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2073",
        profileHandle: "podusera",
        displayName: "Pod User A",
        passwordHash: await hash("PasswordA123!"),
      },
      {
        id: userBId,
        email: "pod-b@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2074",
        profileHandle: "poduserb",
        displayName: "Pod User B",
        passwordHash: await hash("PasswordB123!"),
      },
      {
        id: userNoAddId,
        email: "pod-no-add@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2075",
        profileHandle: "podusernoadd",
        displayName: "Podcast Follow Only",
        passwordHash: await hash("PasswordC123!"),
      },
    ]);
    await db
      .insert(schema.userPreferences)
      .values([
        { userId: userAId },
        { userId: userBId },
        { userId: userNoAddId },
      ]);
    await db.insert(schema.roles).values({
      id: noAddRoleId,
      name: `podcast-follow-only-${noAddRoleId.slice(0, 8)}`,
    });
    const noAddPermissions = await db
      .select({ id: schema.permissions.id, key: schema.permissions.key })
      .from(schema.permissions)
      .where(
        inArray(schema.permissions.key, [
          PERMISSIONS.PODCASTS_READ,
          PERMISSIONS.PODCASTS_WRITE,
          PERMISSIONS.COMICS_READ,
          PERMISSIONS.COMICS_WRITE,
        ]),
      );
    await db.insert(schema.rolePermissions).values(
      noAddPermissions.map((permission) => ({
        roleId: noAddRoleId,
        permissionId: permission.id,
      })),
    );
    await db.insert(schema.userRoles).values([
      { userId: userAId, roleId: adminRole!.id },
      { userId: userBId, roleId: memberRole!.id },
      { userId: userNoAddId, roleId: noAddRoleId },
    ]);

    const loginA = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "pod-a@test.local", password: "PasswordA123!" },
    });
    cookieA = loginA.headers["set-cookie"] as string;

    const loginB = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "pod-b@test.local", password: "PasswordB123!" },
    });
    cookieB = loginB.headers["set-cookie"] as string;
    const loginNoAdd = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { email: "pod-no-add@test.local", password: "PasswordC123!" },
    });
    cookieNoAdd = loginNoAdd.headers["set-cookie"] as string;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    if (userNoAddId)
      await db.delete(schema.users).where(eq(schema.users.id, userNoAddId));
    if (noAddRoleId)
      await db.delete(schema.roles).where(eq(schema.roles.id, noAddRoleId));
    await app.close();
    if (storageRoot) {
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  it("parses Podcasting 2.0 metadata, chapters, transcripts, OPML and rejects XXE", async () => {
    const parsed = await parsePodcastFeed(PODCAST2_FEED_XML);
    expect(parsed.title).toBe("Signal & Lore");
    expect(parsed.showType).toBe("serial");
    expect(parsed.locked).toBe(true);
    expect(parsed.podcastGuid).toBe("9b024349-ccf0-5f69-a609-6b82873eab3c");
    expect(parsed.categories).toContain("Technology");
    expect(parsed.funding[0]?.label).toContain("Support");
    expect(parsed.persons[0]?.name).toBe("Ada Vance");

    const live = parsed.episodes.find((e) => e.guid === "live-qa-1");
    expect(live?.liveStatus).toBe("live");

    const ep1 = parsed.episodes.find((e) => e.guid === "ep-1");
    expect(ep1?.chaptersUrl).toBe("https://cdn.example.com/ep1-chapters.json");
    expect(ep1?.transcripts[0]?.type).toBe("text/vtt");
    expect(ep1?.alternateEnclosures[0]?.type).toBe("audio/opus");
    expect(ep1?.soundbites[0]?.duration).toBe(30);

    await expect(
      parsePodcastFeed(
        `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><rss><channel><title>&xxe;</title></channel></rss>`,
      ),
    ).rejects.toThrow(/DOCTYPE|ENTITY/i);

    const chapters = parsePodcastJsonChapters(
      JSON.stringify({
        version: "1.2.0",
        chapters: [
          { startTime: 0, title: "Intro" },
          { startTime: 180, title: "Deep Dive" },
        ],
      }),
    );
    expect(chapters).toHaveLength(2);
    expect(chapters[1]?.title).toBe("Deep Dive");

    const vttCues = parseVttOrSrtTranscript(
      `WEBVTT\n\n00:00:01.000 --> 00:00:04.500\n<v Ada>Welcome to Signal and Lore.\n\n00:00:05.000 --> 00:00:09.000\nLet us discuss protocols.`,
    );
    expect(vttCues).toHaveLength(2);
    expect(vttCues[0]?.speaker).toBe("Ada");
    expect(vttCues[1]?.text).toContain("protocols");

    const opmlRes = exportOpmlFeeds([
      {
        title: "Signal & Lore",
        feedUrl: "https://feeds.example.com/signal.xml",
        websiteUrl: "https://feeds.example.com/signal-lore",
        isPrivate: false,
      },
    ]);
    const opmlOutlines = parseOpmlFeeds(opmlRes.xml);
    expect(opmlOutlines).toHaveLength(1);
    expect(opmlOutlines[0]?.feedUrl).toBe(
      "https://feeds.example.com/signal.xml",
    );

    expect(() =>
      parseOpmlFeeds(
        `<?xml version="1.0"?><!DOCTYPE opml [<!ENTITY x SYSTEM "file:///etc/passwd">]><opml/>`,
      ),
    ).toThrow(/DOCTYPE|ENTITY/i);

    expect(
      redactFeedError(
        "Failed https://alice:supersecret@private.example.com/feed.xml Bearer tok_12345",
      ),
    ).not.toContain("supersecret");
  });

  it("subscribes public & private feeds, isolates private feeds, and protects OPML export", async () => {
    const seenHeaders: Record<string, string | null> = {};
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = typeof input === "string" ? input : input.toString();
        const headers = new Headers(init?.headers);
        if (url === "https://feeds.example.com/signal.xml") {
          return new Response(PODCAST2_FEED_XML, {
            status: 200,
            headers: {
              "content-type": "application/rss+xml",
              etag: '"sig-v1"',
            },
          });
        }
        if (url === "https://private.example.com/patron.xml") {
          seenHeaders.auth = headers.get("authorization");
          return new Response(PRIVATE_FEED_XML, {
            status: 200,
            headers: { "content-type": "application/rss+xml" },
          });
        }
        return new Response("Not Found", { status: 404 });
      });

    // Subscribe public feed as User A
    const subPub = await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/subscribe-feed",
      headers: { cookie: cookieA },
      payload: {
        feedUrl: "https://feeds.example.com/signal.xml",
        isPrivate: false,
      },
    });
    expect(subPub.statusCode).toBe(201);
    const pubShowSlug = subPub.json().data.slug as string;

    const requestsBeforeFollowingExisting = fetchSpy.mock.calls.length;
    const followedExisting = await app.inject({
      method: "POST",
      url: `/api/v1/podcasts/${pubShowSlug}/subscribe`,
      headers: { cookie: cookieNoAdd },
    });
    expect(followedExisting.statusCode).toBe(200);
    expect(fetchSpy.mock.calls).toHaveLength(requestsBeforeFollowingExisting);
    const deniedFeedImport = await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/subscribe-feed",
      headers: { cookie: cookieNoAdd },
      payload: {
        feedUrl: "https://feeds.example.com/signal.xml",
        isPrivate: false,
      },
    });
    expect(deniedFeedImport.statusCode).toBe(403);
    const deniedLocalShow = await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/local",
      headers: { cookie: cookieNoAdd },
      payload: { title: "Unauthorized local show" },
    });
    expect(deniedLocalShow.statusCode).toBe(403);
    const deniedOpmlImport = await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/opml/import",
      headers: { cookie: cookieNoAdd },
      payload: { content: "<opml version='2.0'><body/></opml>" },
    });
    expect(deniedOpmlImport.statusCode).toBe(403);
    const deniedIndexedPodcastImport = await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/import",
      headers: { cookie: cookieNoAdd },
      payload: {},
    });
    expect(deniedIndexedPodcastImport.statusCode).toBe(403);
    const deniedLegacyFeedImport = await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/subscribe",
      headers: { cookie: cookieNoAdd },
      payload: { feedUrl: "https://feeds.example.com/signal.xml" },
    });
    expect(deniedLegacyFeedImport.statusCode).toBe(403);
    const deniedComicCreation = await app.inject({
      method: "POST",
      url: "/api/v1/comics",
      headers: { cookie: cookieNoAdd },
      payload: { title: "Unauthorized comic" },
    });
    expect(deniedComicCreation.statusCode).toBe(403);

    // Subscribe private Bearer-authenticated feed as User A
    const subPriv = await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/subscribe-feed",
      headers: { cookie: cookieA },
      payload: {
        feedUrl: "https://private.example.com/patron.xml",
        isPrivate: true,
        authType: "bearer",
        authSecret: "patron-secret-token",
      },
    });
    expect(subPriv.statusCode).toBe(201);
    expect(seenHeaders.auth).toBe("Bearer patron-secret-token");
    const privShowSlug = subPriv.json().data.slug as string;

    // User B MUST NOT access User A's private show or see it in discovery
    const privAttempt = await app.inject({
      method: "GET",
      url: `/api/v1/podcasts/${privShowSlug}`,
      headers: { cookie: cookieB },
    });
    expect(privAttempt.statusCode).toBe(403);

    const discB = await app.inject({
      method: "GET",
      url: "/api/v1/podcasts/discover",
      headers: { cookie: cookieB },
    });
    expect(discB.statusCode).toBe(200);
    const discTitles = (discB.json().data as Array<{ title: string }>).map(
      (s) => s.title,
    );
    expect(discTitles).toContain("Signal & Lore");
    expect(discTitles).not.toContain("Backstage Patron Feed");

    // OPML export excludes private feeds by default and includes them only when explicitly requested
    const opmlDefault = await app.inject({
      method: "GET",
      url: "/api/v1/podcasts/opml/export",
      headers: { cookie: cookieA },
    });
    expect(opmlDefault.statusCode).toBe(200);
    expect(opmlDefault.headers["x-feylore-excluded-private-count"]).toBe("1");
    expect(opmlDefault.body).toContain("https://feeds.example.com/signal.xml");
    expect(opmlDefault.body).not.toContain(
      "https://private.example.com/patron.xml",
    );

    const opmlWithPriv = await app.inject({
      method: "GET",
      url: "/api/v1/podcasts/opml/export?includePrivate=true",
      headers: { cookie: cookieA },
    });
    expect(opmlWithPriv.statusCode).toBe(200);
    expect(opmlWithPriv.body).toContain(
      "https://private.example.com/patron.xml",
    );

    // Due-time-driven idle-safe scheduler: freshly synced feeds have nextFetchAt in the future => 0 due feeds
    const dueNow = await listDueSubscribedFeeds(db, 20, new Date());
    expect(dueNow).toHaveLength(0);

    // Verify serial ordering on public show detail
    const showDetail = await app.inject({
      method: "GET",
      url: `/api/v1/podcasts/${pubShowSlug}`,
      headers: { cookie: cookieA },
    });
    expect(showDetail.statusCode).toBe(200);
    expect(showDetail.json().data.showType).toBe("serial");
    expect(showDetail.json().data.feedHealth.lastHttpStatus).toBe(200);

    fetchSpy.mockRestore();
  });

  it("supports local feedless shows, episode triage, listening events, bookmarks, queue & retention", async () => {
    // 1. Feedless local show creation
    const localRes = await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/local",
      headers: { cookie: cookieA },
      payload: {
        title: "Archived Radio Lectures",
        author: "Dr. Mercer",
        showType: "serial",
        categories: ["History"],
      },
    });
    expect(localRes.statusCode).toBe(201);
    const localShow = localRes.json().data;
    expect(localShow.local).toBe(true);

    // 2. Grab episodes from Signal & Lore
    const showsRes = await app.inject({
      method: "GET",
      url: "/api/v1/podcasts",
      headers: { cookie: cookieA },
    });
    const signalShow = (
      showsRes.json().data as Array<{ id: string; slug: string; title: string }>
    ).find((s) => s.title === "Signal & Lore")!;

    const epsRes = await app.inject({
      method: "GET",
      url: `/api/v1/podcasts/${signalShow.slug}/episodes`,
      headers: { cookie: cookieA },
    });
    const episodes = epsRes.json().data as Array<{ id: string; title: string }>;
    const ep1 = episodes.find((e) => e.title.includes("Foundations"))!;
    const ep2 = episodes.find((e) => e.title.includes("Protocols"))!;

    // 3. Episode triage: save ep1, archive ep2
    const saveRes = await app.inject({
      method: "PUT",
      url: `/api/v1/podcasts/episodes/${ep1.id}/state`,
      headers: { cookie: cookieA },
      payload: { saved: true },
    });
    expect(saveRes.statusCode).toBe(200);
    expect(saveRes.json().data.saved).toBe(true);

    // 4. Listening event with actualListenedSeconds distinct from position & idempotent clientActionId
    const listen1 = await app.inject({
      method: "POST",
      url: `/api/v1/podcasts/episodes/${ep1.id}/listen`,
      headers: { cookie: cookieA },
      payload: {
        actualListenedSeconds: 900,
        mediaPositionSeconds: 1800,
        completed: true,
        source: "web",
        actionType: "complete",
        clientActionId: "act-ep1-done",
      },
    });
    expect(listen1.statusCode).toBe(201);

    // Duplicate clientActionId must not double-count!
    const listenDup = await app.inject({
      method: "POST",
      url: `/api/v1/podcasts/episodes/${ep1.id}/listen`,
      headers: { cookie: cookieA },
      payload: {
        actualListenedSeconds: 900,
        mediaPositionSeconds: 1800,
        completed: true,
        source: "web",
        actionType: "complete",
        clientActionId: "act-ep1-done",
      },
    });
    expect(listenDup.statusCode).toBe(201);
    expect(listenDup.json().data.deduplicated).toBe(true);

    // 5. Bookmarks CRUD
    const bmCreate = await app.inject({
      method: "POST",
      url: `/api/v1/podcasts/episodes/${ep1.id}/bookmarks`,
      headers: { cookie: cookieA },
      payload: { positionSeconds: 420, title: "Great quote", note: "Revisit" },
    });
    expect(bmCreate.statusCode).toBe(201);
    const bmId = bmCreate.json().data.id as string;

    const bmList = await app.inject({
      method: "GET",
      url: `/api/v1/podcasts/episodes/${ep1.id}/bookmarks`,
      headers: { cookie: cookieA },
    });
    expect(bmList.json().data).toHaveLength(1);

    // User B cannot delete User A's bookmark
    const bmDelB = await app.inject({
      method: "DELETE",
      url: `/api/v1/podcasts/bookmarks/${bmId}`,
      headers: { cookie: cookieB },
    });
    expect(bmDelB.statusCode).toBe(404);

    // 6. Persistent Podcast Up Next queue & reorder
    await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/queue",
      headers: { cookie: cookieA },
      payload: { episodeId: ep1.id, placement: "end" },
    });
    await app.inject({
      method: "POST",
      url: "/api/v1/podcasts/queue",
      headers: { cookie: cookieA },
      payload: { episodeId: ep2.id, placement: "next" },
    });
    const qRes = await app.inject({
      method: "GET",
      url: "/api/v1/podcasts/queue",
      headers: { cookie: cookieA },
    });
    expect(
      (qRes.json().data as Array<{ id: string }>).map((e) => e.id),
    ).toEqual([ep2.id, ep1.id]);

    // 7. Retention protects saved ep1 while pruning un-saved, un-queued cached ep2
    await app.inject({
      method: "DELETE",
      url: `/api/v1/podcasts/queue/${ep2.id}`,
      headers: { cookie: cookieA },
    });
    const rep1Id = generateId();
    const rep2Id = generateId();
    await db.insert(schema.representations).values([
      { id: rep1Id, format: "mp3", domainModule: "podcasts" },
      { id: rep2Id, format: "mp3", domainModule: "podcasts" },
    ]);
    await db
      .update(schema.podcastEpisodes)
      .set({
        mediaStorageKind: "cached",
        prepareStatus: "ready",
        representationId: rep1Id,
      })
      .where(eq(schema.podcastEpisodes.id, ep1.id));
    await db
      .update(schema.podcastEpisodes)
      .set({
        mediaStorageKind: "cached",
        prepareStatus: "ready",
        representationId: rep2Id,
      })
      .where(eq(schema.podcastEpisodes.id, ep2.id));
    await app.inject({
      method: "PATCH",
      url: `/api/v1/podcasts/${signalShow.slug}/preferences`,
      headers: { cookie: cookieA },
      payload: { keepLatestCount: 0, deleteAfterPlayed: true },
    });
    const retained = await app.inject({
      method: "POST",
      url: `/api/v1/podcasts/${signalShow.slug}/retention`,
      headers: { cookie: cookieA },
    });
    expect(retained.json().data.trimmedCount).toBe(0);
    const leave = await app.inject({
      method: "DELETE",
      url: `/api/v1/podcasts/${signalShow.slug}/subscribe`,
      headers: { cookie: cookieNoAdd },
    });
    expect(leave.statusCode).toBe(200);
    const retRes = await app.inject({
      method: "POST",
      url: `/api/v1/podcasts/${signalShow.slug}/retention`,
      headers: { cookie: cookieA },
    });
    expect(retRes.statusCode).toBe(200);
    expect(retRes.json().data.trimmedCount).toBe(1);
    const ep1After = await db.query.podcastEpisodes.findFirst({
      where: eq(schema.podcastEpisodes.id, ep1.id),
    });
    const ep2After = await db.query.podcastEpisodes.findFirst({
      where: eq(schema.podcastEpisodes.id, ep2.id),
    });
    expect(ep1After?.mediaStorageKind).toBe("cached"); // Saved ep1 protected!
    expect(ep2After?.mediaStorageKind).toBe("remote"); // Un-saved ep2 trimmed!
  });

  it("authenticates gPodder API v2 with revocable app credentials, rejects primary passwords, excludes private feeds", async () => {
    // Primary password MUST be rejected on gPodder
    const badPrimary = await app.inject({
      method: "POST",
      url: "/api/2/auth/podusera/login.json",
      headers: {
        authorization:
          "Basic " + Buffer.from("podusera:PasswordA123!").toString("base64"),
      },
    });
    expect(badPrimary.statusCode).toBe(401);

    // Create dedicated revocable gPodder app credential
    const credRes = await app.inject({
      method: "POST",
      url: "/api/v1/account/client-credentials",
      headers: { cookie: cookieA },
      payload: { label: "AntennaPod Phone", clientType: "gpodder" },
    });
    expect(credRes.statusCode).toBe(201);
    const { id: credId, appPassword } = credRes.json().data as {
      id: string;
      appPassword: string;
    };
    const basicHeader =
      "Basic " + Buffer.from(`podusera:${appPassword}`).toString("base64");

    // Login succeeds
    const loginOk = await app.inject({
      method: "POST",
      url: "/api/2/auth/podusera/login.json",
      headers: { authorization: basicHeader },
    });
    expect(loginOk.statusCode).toBe(200);

    // Subscriptions list includes public feed, NEVER private feed
    const subsRes = await app.inject({
      method: "GET",
      url: "/subscriptions/podusera/phone.json",
      headers: { authorization: basicHeader },
    });
    expect(subsRes.statusCode).toBe(200);
    const urls = subsRes.json() as string[];
    expect(urls).toContain("https://feeds.example.com/signal.xml");
    expect(urls).not.toContain("https://private.example.com/patron.xml");

    // Episode action sync (play with rewind + completion)
    const actPost = await app.inject({
      method: "POST",
      url: "/api/2/episodes/podusera.json",
      headers: { authorization: basicHeader },
      payload: [
        {
          podcast: "https://feeds.example.com/signal.xml",
          episode: "https://cdn.example.com/ep2.mp3",
          action: "play",
          started: 600,
          position: 300, // intentional rewind!
          total: 2400,
          timestamp: "2025-12-10T10:00:00Z",
        },
      ],
    });
    expect(actPost.statusCode).toBe(200);

    // Revoke credential => immediate 401
    const revokeRes = await app.inject({
      method: "DELETE",
      url: `/api/v1/account/client-credentials/${credId}`,
      headers: { cookie: cookieA },
    });
    expect(revokeRes.statusCode).toBe(204);

    const afterRevoke = await app.inject({
      method: "POST",
      url: "/api/2/auth/podusera/login.json",
      headers: { authorization: basicHeader },
    });
    expect(afterRevoke.statusCode).toBe(401);
  });

  it("integrates Podcasts with Goals (actualListenedSeconds), Clubs and Smart Shelves", async () => {
    // 1. Goals provider tracks actualListenedSeconds (900s = 15m, NOT 1800s media position) & completed episodes
    const provider = createPodcastListeningProvider(db);
    const evs = await provider.getCandidates({
      userId: userAId,
      period: {
        start: new Date("2020-01-01T00:00:00Z"),
        end: new Date("2030-01-01T00:00:00Z"),
      },
      goalId: "test-goal",
      metric: { unit: "minutes", activity: "consumed" },
    } as never);
    const ep1Completed = evs.find((e) => e.attributes.finished === true);
    expect(ep1Completed).toBeDefined();
    expect(ep1Completed?.attributes.consumedDurationMinutes).toBe(15);

    // 2. Clubs supports "podcast" context
    const clubRes = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: { cookie: cookieA },
      payload: {
        name: "Podcast Listening Club",
        visibility: "public",
        context: "podcast",
      },
    });
    expect(clubRes.statusCode).toBe(201);
    const clubId = clubRes.json().data.id as string;
    const clubDetail = await app.inject({
      method: "GET",
      url: `/api/v1/clubs/${clubId}`,
      headers: { cookie: cookieA },
    });
    expect(clubDetail.statusCode).toBe(200);
    expect(clubDetail.json().data.club.context).toBe("podcast");

    // 3. Smart Shelf with podcast genre rule
    const shelfRes = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: { cookie: cookieA },
      payload: {
        name: "Tech Podcasts",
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
              value: "Technology",
            },
          ],
        },
      },
    });
    expect([200, 201], shelfRes.body).toContain(shelfRes.statusCode);
    const shelfId = shelfRes.json().data.id as string;

    const shelfDetail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfId}`,
      headers: { cookie: cookieA },
    });
    expect(shelfDetail.statusCode).toBe(200);
    const items = shelfDetail.json().data.items as Array<{
      subjectType: string;
    }>;
    expect(items.some((i) => i.subjectType === "podcast")).toBe(true);
  });
  it("discovers provider releases without acquisition and reconciles linked manga and translations", async () => {
    const id = generateId(),
      one = generateId(),
      two = generateId(),
      author = generateId(),
      title = "Harbor " + id.slice(-7);
    const url = "/api/v1/comics/discovery";
    const request = (
      cookie: string,
      action: string,
      extra: Record<string, unknown> = {},
    ) =>
      app.inject({
        method: "POST",
        url,
        headers: { cookie },
        payload: { provider: "mangadex", query: title, id, action, ...extra },
      });
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const u = String(input);
        if (u.includes("graphql.anilist.co"))
          return Response.json({
            data: {
              Page: {
                media: [
                  {
                    id: 1234,
                    title: { english: title, native: "Port" },
                    staff: {
                      edges: [
                        {
                          role: "Author",
                          node: { id: 12, name: { full: title + " Creator" } },
                        },
                      ],
                    },
                    description: "Another description",
                  },
                ],
              },
            },
          });
        if (u.includes("metron.cloud")) {
          expect(new Headers(init?.headers).get("authorization")).toBe(
            "Bearer fixture-token",
          );
          return Response.json({
            id: 44,
            issue: "Harbor #2B",
            number: "2B",
            series: { id: 52, name: "Harbor", volume: 3 },
            publisher: { name: "Press" },
            arcs: [{ name: "Spring" }],
            credits: [
              { id: 44, creator: "Test Writer", role: [{ name: "Writer" }] },
            ],
          });
        }
        if (u.includes("/feed"))
          return Response.json({
            data: [one, two].map((id, i) => ({
              id,
              type: "chapter",
              attributes: {
                chapter: "1.5",
                translatedLanguage: i ? "de" : "en",
                publishAt: "2026-02-10T00:00:00Z",
              },
              relationships: [
                { type: "scanlation_group", attributes: { name: "Team " + i } },
              ],
            })),
          });
        if (u.includes("throttled"))
          return new Response(null, {
            status: 429,
            headers: { "retry-after": "1" },
          });
        return Response.json({
          data: [
            {
              id,
              attributes: {
                title: { en: title },
                description: { en: "A voyage" },
                links: { al: "1234" },
                contentRating: "safe",
                originalLanguage: "ja",
                tags: [
                  { attributes: { group: "genre", name: { en: "Adventure" } } },
                ],
              },
              relationships: [
                {
                  type: "author",
                  id: author,
                  attributes: { name: title + " Creator" },
                },
              ],
            },
          ],
        });
      });
    try {
      const search = await request(cookieNoAdd, "search");
      expect(search.statusCode, search.body).toBe(200);
      expect(search.json().data[0].match).toBeUndefined();
      expect(
        (await request(cookieNoAdd, "acquire", { chapter: one })).statusCode,
      ).toBe(403);
      expect((await request(cookieNoAdd, "subscribe")).statusCode).toBe(403);
      expect((await request(cookieNoAdd, "wish")).statusCode).toBe(200);
      expect((await request(cookieA, "search")).json().data[0].wish).toBe(
        false,
      );
      expect((await request(cookieNoAdd, "search")).json().data[0].wish).toBe(
        true,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
      const a = await request(cookieA, "acquire", { chapter: one });
      expect(a.statusCode, a.body).toBe(200);
      const comicId = a.json().data.id;
      const b = await request(cookieA, "acquire", { chapter: two });
      expect(b.json().data.id).toBe(comicId);
      const comic = await ctx.comics.getForUser(userAId, comicId);
      expect(comic.issueNumberText).toBe("1.5");
      expect(comic.externalSources.map((s) => s.language).sort()).toEqual([
        "de",
        "en",
      ]);
      expect(
        (await request(cookieNoAdd, "search")).json().data[0].match,
      ).toBeUndefined();
      const sub = await request(cookieA, "subscribe");
      expect(sub.statusCode, sub.body).toBe(200);
      expect(
        await db
          .select()
          .from(schema.publicationReleases)
          .where(eq(schema.publicationReleases.feedId, sub.json().data.id)),
      ).toHaveLength(2);
      const ani = { provider: "anilist", id: "1234" };
      expect(
        (await request(cookieA, "search", ani)).json().data[0].match.id,
      ).toBe(comicId);
      expect(
        (await request(cookieNoAdd, "identify", { ...ani, target: comicId }))
          .statusCode,
      ).toBe(404);
      expect(
        (await request(cookieNoAdd, "search")).json().data[0].feed,
      ).toBeUndefined();
      await db.insert(schema.libraryMemberships).values({
        userId: userNoAddId,
        targetId: comicId,
        targetType: "comic",
      });
      const existing = (await request(cookieNoAdd, "search")).json().data[0]
        .feed;
      expect(existing).toMatchObject({
        id: sub.json().data.id,
        following: false,
      });
      const beforeFollow = fetch.mock.calls.length;
      const follow = await app.inject({
        method: "PUT",
        headers: { cookie: cookieNoAdd },
        url:
          "/api/v1/comics/series/" +
          comic.series!.id +
          "/feeds/" +
          existing.id +
          "/follow",
        payload: { following: true, notify: true },
      });
      expect(follow.statusCode).toBe(204);
      expect(
        (await request(cookieNoAdd, "search")).json().data[0].feed.notify,
      ).toBe(true);
      expect(
        (await request(cookieA, "search")).json().data[0].feed.notify,
      ).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(beforeFollow);
      const location = generateId(),
        cover = generateId();
      await db.insert(schema.storageLocations).values({
        id: location,
        name: "Fixture-" + location,
        rootPath: path.join(os.tmpdir(), location),
      });
      await db.insert(schema.files).values({
        id: cover,
        storageLocationId: location,
        relativePath: "cover.png",
        mediaType: "image/png",
      });
      await db
        .update(schema.comics)
        .set({ coverFileId: cover })
        .where(eq(schema.comics.id, comicId));
      await db.insert(schema.fieldOverrides).values({
        id: generateId(),
        subjectType: "comic",
        subjectId: comicId,
        field: "cover",
        value: cover,
        setByUserId: userAId,
      });
      const manual = await app.inject({
        method: "PATCH",
        url: "/api/v1/comics/" + comicId + "/evidence",
        headers: { cookie: cookieA },
        payload: { description: "Protected" },
      });
      expect(manual.statusCode, manual.body).toBe(204);
      const apply = await request(cookieA, "identify", {
        ...ani,
        target: comicId,
      });
      expect(apply.statusCode, apply.body).toBe(200);
      const saved = await db.query.comics.findFirst({
        where: eq(schema.comics.id, comicId),
      });
      expect(saved?.description).toBe("Protected");
      expect(saved?.coverFileId).toBe(cover);
      expect(saved?.providerEvidence?.selected.description).toBe("manual");
      expect(saved?.providerEvidence?.sources.anilist?.aliases).toContain(
        "Port",
      );
      expect(
        await db
          .select()
          .from(schema.personCredits)
          .where(eq(schema.personCredits.targetId, comicId)),
      ).toHaveLength(1);
      const western = await request(cookieA, "acquire", {
        provider: "metron",
        id: "44",
        token: "fixture-token",
      });
      expect(western.statusCode, western.body).toBe(200);
      expect(
        (await ctx.comics.getForUser(userAId, western.json().data.id))
          .issueNumberText,
      ).toBe("2B");
      await db
        .update(schema.podcastFeeds)
        .set({ nextFetchAt: new Date(0) })
        .where(eq(schema.podcastFeeds.id, sub.json().data.id));
      expect(
        (await ctx.podcasts.syncSource(sub.json().data.id, true)).status,
      ).toBe(200);
      const releases = await db
        .select()
        .from(schema.publicationReleases)
        .where(eq(schema.publicationReleases.feedId, sub.json().data.id));
      expect(releases).toHaveLength(2);
      expect(
        releases.map((r) => r.chapterDetails?.translationGroup).sort(),
      ).toEqual(["Team 0", "Team 1"]);
      const checked = await app.inject({
        method: "POST",
        headers: { cookie: cookieA },
        url:
          "/api/v1/comics/series/" +
          comic.series!.id +
          "/feeds/" +
          sub.json().data.id +
          "/releases/" +
          releases[0]!.id,
      });
      expect(checked.json().data.id).toBe(comicId);
      expect(
        (await request(cookieA, "search", { query: "throttled" })).statusCode,
      ).toBe(422);
      const count = fetch.mock.calls.length;
      expect(
        (await request(cookieA, "search", { query: "backoff" })).statusCode,
      ).toBe(422);
      expect(fetch).toHaveBeenCalledTimes(count);
      expect((await ctx.comics.getForUser(userAId, comicId)).description).toBe(
        "Protected",
      );
      await db.$client.query(
        "UPDATE metadata_provider_control SET retry_at=now()-interval '1 second' WHERE upstream_id='mangadex'",
      );
      expect(
        (await request(cookieA, "search", { query: "recovered" })).statusCode,
      ).toBe(200);
      await db
        .update(schema.metadataProviders)
        .set({ enabled: false })
        .where(eq(schema.metadataProviders.key, "mangadex"));
      try {
        expect((await request(cookieA, "search")).statusCode).toBe(422);
      } finally {
        await db
          .update(schema.metadataProviders)
          .set({ enabled: true })
          .where(eq(schema.metadataProviders.key, "mangadex"));
      }
      await db
        .delete(schema.storageLocations)
        .where(eq(schema.storageLocations.id, location));
    } finally {
      fetch.mockRestore();
    }
  }, 30000);
  it("shares authenticated series feeds and isolates acquisition, history and alerts", async () => {
    const seriesId = generateId(),
      comicId = generateId().replaceAll("-", "").slice(0, 6);
    await db.insert(schema.comicSeries).values({
      id: seriesId,
      slug: seriesId,
      title: "Creator",
      sortTitle: "Creator",
    });
    await db.insert(schema.comics).values({
      id: comicId,
      seriesId,
      title: "Pilot",
      sortTitle: "Pilot",
      slug: "pilot-" + comicId,
    });
    await db.insert(schema.libraryMemberships).values(
      [userAId, userNoAddId].map((userId) => ({
        userId,
        targetType: "comic" as const,
        targetId: comicId,
      })),
    );
    const root = "/api/v1/comics/series/" + seriesId + "/feeds";
    const request = (
      cookie: string,
      path = "",
      method: "POST" | "GET" | "PUT" = "GET",
      payload?: Record<string, unknown>,
    ) => app.inject({ method, url: root + path, headers: { cookie }, payload });
    const url = "https://feeds.example.com/creator";
    const entry =
      '<entry><id>one</id><title>First</title><published>2035-01-02T00:00:00Z</published><link href="/read/1"/></entry>';
    let mode = 200;
    let extra = "";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        if (String(input) === url)
          return new Response(
            '<html><head><link rel="alternate" type="application/atom+xml" href="/atom"></head></html>',
            { headers: { "content-type": "text/html" } },
          );
        if (String(input).endsWith("/rss"))
          return new Response(
            '<rss version="2.0"><channel><title>Print</title><item><guid>i</guid><title>Issue</title><link>https://example.com/i</link></item></channel></rss>',
          );
        if (mode === 304) {
          expect(new Headers(init?.headers).get("if-none-match")).toBe('"one"');
          expect(new Headers(init?.headers).get("if-modified-since")).toBe(
            "Tue, 01 Dec 2026 00:00:00 GMT",
          );
        }
        return new Response(
          mode === 200
            ? '<feed xmlns="http://www.w3.org/2005/Atom"><title>Strip</title>' +
                entry +
                extra +
                "</feed>"
            : null,
          {
            status: mode,
            headers: {
              etag: '"one"',
              "last-modified": "Tue, 01 Dec 2026 00:00:00 GMT",
            },
          },
        );
      });
    try {
      const data = { url, kind: "chapter" };
      expect((await request(cookieNoAdd, "", "POST", data)).statusCode).toBe(
        403,
      );
      expect(
        (
          await request(cookieA, "", "POST", {
            ...data,
            url: "https://127.0.0.1/feed",
          })
        ).statusCode,
      ).toBe(422);
      expect(fetchSpy).not.toHaveBeenCalled();
      const registration = await request(cookieA, "", "POST", data);
      expect(registration.statusCode, registration.body).toBe(200);
      const id = registration.json().data.id as string;
      expect(
        (
          await request(cookieA, "", "POST", {
            ...data,
            url: "https://FEEDS.example.com/atom#top",
          })
        ).json().data,
      ).toEqual({ id, created: false });
      const path = "/" + id;
      expect((await request(cookieB, path + "/releases")).statusCode).toBe(404);
      fetchSpy.mockClear();
      expect(
        (
          await request(cookieNoAdd, path + "/follow", "PUT", {
            following: true,
            notify: true,
          })
        ).statusCode,
      ).toBe(204);
      expect((await request(cookieA)).json().data[0].notify).toBe(false);
      expect((await request(cookieNoAdd)).json().data[0].notify).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();
      const due = async () =>
        db
          .update(schema.podcastFeeds)
          .set({ nextFetchAt: new Date(0) })
          .where(eq(schema.podcastFeeds.id, id));
      await due();
      expect(
        (await listDueSources(db)).filter((r) => r.id === id),
      ).toHaveLength(1);
      mode = 304;
      const poll = () => ctx.podcasts.syncSource(id, true);
      await Promise.all([poll(), poll()]);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect((await poll()).status).toBe(0);
      await due();
      mode = 503;
      await expect(poll()).rejects.toThrow();
      expect((await request(cookieA)).json().data[0].failed).toBe(true);
      expect((await poll()).status).toBe(0);
      await due();
      mode = 200;
      extra = entry
        .replace("one", "two")
        .replace("First", "Second")
        .replace("/1", "/2");
      await poll();
      const beforeCorrection = (
        await request(cookieA, path + "/releases")
      ).json().data;
      extra = extra.replace("/2", "/2#chapter").replace("2035", "2036");
      await due();
      await poll();
      expect((await request(cookieA)).json().data[0].failed).toBe(false);
      const alerts = await db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.type, "publication.release"));
      expect(alerts.map((row) => row.recipientUserId)).toEqual([userNoAddId]);
      const history = (await request(cookieA, path + "/releases")).json().data;
      expect(history).toHaveLength(2);
      expect(history[0].publishedAt).toContain("2036");
      expect(history[0].id).toBe(
        beforeCorrection.find(
          (item: { title: string }) => item.title === "Second",
        ).id,
      );
      expect(
        history.map((item: { destination: string }) => item.destination).sort(),
      ).toEqual([
        "https://feeds.example.com/read/1",
        "https://feeds.example.com/read/2#chapter",
      ]);
      const target = path + "/releases/" + history[0].id;
      expect((await request(cookieNoAdd, target, "POST")).statusCode).toBe(403);
      const added = await request(cookieA, target, "POST");
      expect(added.statusCode, added.body).toBe(200);
      const work = await ctx.comics.getForUser(userAId, added.json().data.id);
      expect(work.publicationKind).toBe("chapter");
      expect((await request(cookieA, target, "POST")).json().data.id).toBe(
        work.id,
      );
      expect(
        (
          await request(cookieA, "", "POST", {
            url: "https://feeds.example.com/rss",
            kind: "issue",
            private: true,
          })
        ).statusCode,
      ).toBe(200);
      expect((await request(cookieNoAdd)).json().data).toHaveLength(1);
      for (const cookie of [cookieA, cookieNoAdd])
        expect(
          (await request(cookie, path + "/follow", "PUT", { following: false }))
            .statusCode,
        ).toBe(204);
      await due();
      expect((await poll()).status).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
