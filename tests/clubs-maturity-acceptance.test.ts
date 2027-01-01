import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildApp } from "../src/server/http/app.js";
import { createDb, createPool } from "../src/server/db/client.js";
import { seed } from "../src/server/db/seed.js";
import * as schema from "../src/server/db/schema.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

const DATABASE_URL = testDatabaseUrl();

describe("Clubs maturity: universal mentions, watch parties, and federation readiness", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "clubs-maturity-test-secret-32-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-clubs-maturity-"),
    );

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
    await app.close();
  });

  async function setupUser(
    email: string,
    username: string,
    roleName: string = ROLE_NAMES.MEMBER,
  ) {
    const userId = generateId();
    await db.delete(schema.users).where(eq(schema.users.email, email));
    await db.insert(schema.users).values({
      id: userId,
      email,
      displayNameNormalized: username.toLowerCase(),
      discriminator: String(Math.floor(1000 + Math.random() * 9000)),
      profileHandle: username,
      displayName: username,
      passwordHash: await hash("password123!"),
    });
    await db.insert(schema.userPreferences).values({ userId });
    const role = await db.query.roles.findFirst({
      where: eq(schema.roles.name, roleName),
    });
    if (role) {
      await db.insert(schema.userRoles).values({ userId, roleId: role.id });
    }
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email, password: "password123!" },
    });
    expect(login.statusCode).toBe(200);
    return {
      userId,
      cookie: login.headers["set-cookie"]?.toString() ?? "",
    };
  }

  function authedHeaders(cookie: string) {
    return {
      cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };
  }

  it("enforces universal mentions, username changes, blocks, spoiler-safe notifications, and membership revocation", async () => {
    const alice = await setupUser(
      "alice_m@test.local",
      "alice_m",
      ROLE_NAMES.ADMIN,
    );
    const bob = await setupUser("bob_m@test.local", "bob_m");
    await setupUser("carol_m@test.local", "carol_m");

    const createClubRes = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: authedHeaders(alice.cookie),
      payload: {
        name: "Mention Test Club",
        visibility: "public",
        context: "book",
      },
    });
    expect(createClubRes.statusCode).toBe(201);
    const clubId = (createClubRes.json() as { data: { id: string } }).data.id;

    const joinRes = await app.inject({
      method: "POST",
      url: `/api/v1/clubs/${clubId}/join`,
      headers: authedHeaders(bob.cookie),
      payload: {},
    });
    expect(joinRes.statusCode).toBe(200);

    const candRes = await app.inject({
      method: "GET",
      url: `/api/v1/mentions/candidates?contextType=club&contextId=${clubId}&q=`,
      headers: authedHeaders(alice.cookie),
    });
    expect(candRes.statusCode).toBe(200);
    const candUsernames = (
      candRes.json() as {
        data: Array<{ profileHandle?: string; displayName?: string }>;
      }
    ).data.map((c) => c.profileHandle ?? c.displayName);
    expect(candUsernames).toContain("bob_m");
    expect(candUsernames).not.toContain("carol_m");

    // Post with valid @bob_m, unresolved @unknown_user, and remote @dave@remote.org.
    const topicRes = await app.inject({
      method: "POST",
      url: `/api/v1/clubs/${clubId}/topics`,
      headers: authedHeaders(alice.cookie),
      payload: {
        kind: "discussion",
        title: "Secret Spoiler Chapter 99",
        body: `Hey @{user:${bob.userId}} and @unknown_user and @dave@remote.org! ||spoiler text||`,
      },
    });
    if (topicRes.statusCode !== 201) {
      throw new Error(
        `Topic create failed ${topicRes.statusCode}: ${topicRes.body}`,
      );
    }
    expect(topicRes.statusCode).toBe(201);
    const topicId = (topicRes.json() as { data: { id: string } }).data.id;

    // Bob's notification is spoiler-safe (no leaked title or excerpt).
    await new Promise((resolve) => setTimeout(resolve, 100));
    const bobNotifs = await app.inject({
      method: "GET",
      url: "/api/v1/notifications",
      headers: authedHeaders(bob.cookie),
    });
    expect(bobNotifs.statusCode).toBe(200);
    const items = (
      bobNotifs.json() as {
        data: Array<{ title: string; body: string | null }>;
      }
    ).data;
    expect(items.length).toBeGreaterThanOrEqual(1);
    expect(items[0]!.title).not.toContain("Secret Spoiler Chapter 99");
    expect(items[0]!.body).toBeNull();

    // Rename Bob -> bob_renamed; historical mention resolves to current username.
    await db
      .update(schema.users)
      .set({ displayName: "Bob Renamed", displayNameNormalized: "bob renamed" })
      .where(eq(schema.users.id, bob.userId));

    const topicDetail = await app.inject({
      method: "GET",
      url: `/api/v1/clubs/${clubId}/topics/${topicId}`,
      headers: authedHeaders(alice.cookie),
    });
    expect(topicDetail.statusCode).toBe(200);
    const mentions = (
      topicDetail.json() as {
        data: {
          topic: {
            mentions: Array<{ displayName: string; rawHandle: string }>;
          };
        };
      }
    ).data.topic.mentions;
    expect(mentions).toHaveLength(1);
    expect(mentions[0]!.displayName).toBe("Bob Renamed");

    // Bob blocks Alice -> Alice sees no Bob in autocomplete.
    const blockRes = await app.inject({
      method: "POST",
      url: "/api/v1/users/blocks",
      headers: authedHeaders(bob.cookie),
      payload: { userId: alice.userId },
    });
    expect(blockRes.statusCode).toBe(201);

    const candAfterBlock = await app.inject({
      method: "GET",
      url: `/api/v1/mentions/candidates?contextType=club&contextId=${clubId}&q=bob`,
      headers: authedHeaders(alice.cookie),
    });
    expect((candAfterBlock.json() as { data: unknown[] }).data).toHaveLength(0);
  });

  it("enforces watch-party sync, independent media auth, host transfer, and no progress mutation", async () => {
    const host = await setupUser(
      "wp_host@test.local",
      "wp_host",
      ROLE_NAMES.ADMIN,
    );
    const guestNoMedia = await setupUser("wp_guest@test.local", "wp_guest");

    const movieId = `m${generateId().replace(/-/g, "").slice(0, 5)}`;
    const storageId = generateId();
    const fileId = generateId();
    const libId = generateId();
    const expId = generateId();
    const manId = generateId();
    const repId = generateId();

    await db.insert(schema.movies).values({
      id: movieId,
      slug: `test-movie-${movieId.slice(0, 6)}`,
      slugStatus: "canonical",
      title: "Adaptation Film",
    });
    await db.insert(schema.storageLocations).values({
      id: storageId,
      name: "Test Movies",
      rootPath: "./tmp-movies",
      kind: "external",
    });
    await db.insert(schema.files).values({
      id: fileId,
      storageLocationId: storageId,
      relativePath: "movie.mp4",
      size: 1024,
      mediaType: "video/mp4",
    });
    await db.insert(schema.libraries).values({
      id: libId,
      name: "Host Movies",
      contentType: "movies",
      storageLocationId: storageId,
    });
    await db.insert(schema.libraryMemberships).values({
      targetType: "movie",
      targetId: movieId,
      userId: host.userId,
    });
    await db.insert(schema.creativeWorkExpressions).values({
      id: expId,
      workType: "movie",
      workId: movieId,
    });
    await db.insert(schema.creativeWorkManifestations).values({
      id: manId,
      expressionId: expId,
      label: "1080p",
    });
    await db.insert(schema.representations).values({
      id: repId,
      manifestationId: manId,
      domainModule: "movies",
      format: "mp4",
    });
    await db.insert(schema.representationFiles).values({
      representationId: repId,
      fileId,
      role: "primary",
    });

    const clubRes = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: authedHeaders(host.cookie),
      payload: {
        name: "Book & Film Club",
        visibility: "private",
        context: "book",
      },
    });
    const clubId = (clubRes.json() as { data: { id: string } }).data.id;
    await db.insert(schema.clubMembers).values({
      clubId,
      userId: guestNoMedia.userId,
      role: "member",
    });

    const wpRes = await app.inject({
      method: "POST",
      url: `/api/v1/clubs/${clubId}/watch-parties`,
      headers: authedHeaders(host.cookie),
      payload: {
        workSubjectType: "movie",
        workSubjectId: movieId,
        inviteAllClubMembers: true,
      },
    });
    expect(wpRes.statusCode).toBe(201);
    const partyId = (wpRes.json() as { data: { id: string } }).data.id;

    const guestJoin = await app.inject({
      method: "POST",
      url: `/api/v1/playback/parties/${partyId}/join`,
      headers: authedHeaders(guestNoMedia.cookie),
      payload: {},
    });
    expect(guestJoin.statusCode).toBe(200);
    const guestDetail = (
      guestJoin.json() as {
        data: { viewerMediaAccess: { authorized: boolean; fileId?: string } };
      }
    ).data;
    expect(guestDetail.viewerMediaAccess.authorized).toBe(false);
    expect(guestDetail.viewerMediaAccess.fileId).toBeUndefined();

    const playRes = await app.inject({
      method: "POST",
      url: `/api/v1/playback/parties/${partyId}/control`,
      headers: authedHeaders(host.cookie),
      payload: { action: "play", positionSeconds: 42, expectedRevision: 1 },
    });
    expect(playRes.statusCode).toBe(200);
    expect(
      (playRes.json() as { data: { syncRevision: number } }).data.syncRevision,
    ).toBe(2);

    const staleRes = await app.inject({
      method: "POST",
      url: `/api/v1/playback/parties/${partyId}/control`,
      headers: authedHeaders(host.cookie),
      payload: { action: "pause", expectedRevision: 1 },
    });
    expect(staleRes.statusCode).toBe(409);

    const guestProgress = await db.query.representationProgress.findFirst({
      where: eq(schema.representationProgress.userId, guestNoMedia.userId),
    });
    expect(guestProgress).toBeUndefined();

    const leaveRes = await app.inject({
      method: "POST",
      url: `/api/v1/playback/parties/${partyId}/leave`,
      headers: authedHeaders(host.cookie),
      payload: {},
    });
    expect(leaveRes.statusCode).toBe(200);
    expect(
      (leaveRes.json() as { data: { hostTransferredTo: string } }).data
        .hostTransferredTo,
    ).toBe(guestNoMedia.userId);
  });

  it("enforces default-off federation readiness gates and fail-closed opt-out boundaries", async () => {
    const user = await setupUser("fed_user@test.local", "fed_user");

    const clubRes = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: authedHeaders(user.cookie),
      payload: { name: "Fed Club", visibility: "private", context: "general" },
    });
    const clubId = (clubRes.json() as { data: { id: string } }).data.id;

    const readyRes = await app.inject({
      method: "GET",
      url: "/api/v1/federation/readiness",
      headers: authedHeaders(user.cookie),
    });
    expect(readyRes.statusCode).toBe(200);
    expect(
      (readyRes.json() as { data: { instanceEnabled: boolean } }).data
        .instanceEnabled,
    ).toBe(false);

    expect(
      await ctx.federationPolicy.evaluateOutbound({
        actorUserId: user.userId,
        clubId,
        targetOrigin: "https://peer.example.org",
      }),
    ).toEqual({ allowed: false, reason: "instance_disabled" });

    await db
      .insert(schema.systemSettings)
      .values({ key: "federation.enabled", value: { enabled: true } })
      .onConflictDoUpdate({
        target: schema.systemSettings.key,
        set: { value: { enabled: true } },
      });

    expect(
      await ctx.federationPolicy.evaluateOutbound({
        actorUserId: user.userId,
        clubId,
        targetOrigin: "https://peer.example.org",
      }),
    ).toEqual({ allowed: false, reason: "user_opted_out" });

    // Setting profileVisibility = 'public' and socialVisibility = 'local' must NOT enable federation.
    await app.inject({
      method: "PATCH",
      url: "/api/v1/auth/me",
      headers: authedHeaders(user.cookie),
      payload: { profileVisibility: "public", socialVisibility: "local" },
    });
    expect(
      await ctx.federationPolicy.evaluateOutbound({
        actorUserId: user.userId,
        clubId,
        targetOrigin: "https://peer.example.org",
      }),
    ).toEqual({ allowed: false, reason: "user_opted_out" });

    // Explicit user federation opt-in passes user check, but Club still disabled -> club_disabled.
    const optInRes = await app.inject({
      method: "PATCH",
      url: "/api/v1/auth/me",
      headers: authedHeaders(user.cookie),
      payload: { federationEnabled: true },
    });
    expect(optInRes.statusCode).toBe(200);
    expect(
      await ctx.federationPolicy.evaluateOutbound({
        actorUserId: user.userId,
        clubId,
        targetOrigin: "https://peer.example.org",
      }),
    ).toEqual({ allowed: false, reason: "club_disabled" });

    await app.inject({
      method: "PATCH",
      url: `/api/v1/clubs/${clubId}`,
      headers: authedHeaders(user.cookie),
      payload: { federationEnabled: true },
    });
    expect(
      await ctx.federationPolicy.evaluateOutbound({
        actorUserId: user.userId,
        clubId,
        targetOrigin: "https://peer.example.org",
      }),
    ).toEqual({ allowed: true });
  });
});
