import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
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
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let db: ReturnType<typeof createDb>;
  let storageRoot = "";
  let cookieA = "";
  let cookieB = "";
  let userAId = "";
  let userBId = "";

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
    await db.insert(schema.users).values([
      {
        id: userAId,
        email: "pod-a@test.local",
        username: "podusera",
        displayName: "Pod User A",
        passwordHash: await hash("PasswordA123!"),
      },
      {
        id: userBId,
        email: "pod-b@test.local",
        username: "poduserb",
        displayName: "Pod User B",
        passwordHash: await hash("PasswordB123!"),
      },
    ]);
    await db
      .insert(schema.userPreferences)
      .values([{ userId: userAId }, { userId: userBId }]);
    await db.insert(schema.userRoles).values([
      { userId: userAId, roleId: adminRole!.id },
      { userId: userBId, roleId: memberRole!.id },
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
  });

  afterAll(async () => {
    vi.restoreAllMocks();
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
});
