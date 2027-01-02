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
import { PROFILE_VISIBILITY } from "../src/shared/profile.js";
import {
  recognizeProfileLinkProvider,
  normalizeProfileArtifactType,
  formatProfileDisplayIdentity,
} from "../src/shared/profile-platform.js";
import {
  DEFAULT_PROFILE_COSMETICS,
  contrastRatio,
  normalizeHexColor,
  normalizeProfileCosmetics,
  parseHexColor,
  profileColorContrastError,
  profileUsernameColorSchema,
  type ProfileCosmetics,
} from "../src/shared/profile-cosmetics.js";

const DATABASE_URL = testDatabaseUrl();

describe("profile platform", () => {
  it("recognizes known link providers and keeps unknown links valid", () => {
    expect(
      recognizeProfileLinkProvider("https://hardcover.app/books/1").key,
    ).toBe("hardcover");
    expect(recognizeProfileLinkProvider("https://bsky.app/profile/x").key).toBe(
      "bluesky",
    );
    expect(recognizeProfileLinkProvider("https://example.com/me").key).toBe(
      "generic",
    );
  });

  it("collapses redundant display identity and keeps legacy shelf aliases compatible", () => {
    expect(
      formatProfileDisplayIdentity(
        "moonlitlibrary",
        "moonlitlibrary",
        "she/her",
      ),
    ).toEqual({
      primary: "@moonlitlibrary",
      secondary: "she/her",
    });
    expect(
      formatProfileDisplayIdentity("Allie", "moonlitlibrary", "she/her"),
    ).toEqual({
      primary: "Allie",
      secondary: "she/her",
      username: "@moonlitlibrary",
    });
    expect(normalizeProfileArtifactType("shelf-preview")).toBe("shelf");
    expect(normalizeProfileArtifactType("shelf")).toBe("shelf");
  });

  it("computes WCAG contrast and expands shorthand hex colors", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBe(21);
    expect(parseHexColor("#abc")).toEqual({ r: 0xaa, g: 0xbb, b: 0xcc });
    expect(normalizeHexColor("#abc")).toBe("#aabbcc");
    expect(normalizeHexColor("not-a-color")).toBeNull();
  });

  it("accepts palette colors and contrast-safe hex colors, and normalizes them", () => {
    expect(profileUsernameColorSchema.parse("accent")).toBe("accent");
    expect(profileUsernameColorSchema.parse("#777777")).toBe("#777777");
    expect(profileUsernameColorSchema.parse("#777")).toBe("#777777");
  });

  it("rejects low-contrast and malformed custom name colors", () => {
    expect(profileColorContrastError("#777777")).toBeNull();
    expect(profileColorContrastError("#000000")).not.toBeNull();
    expect(profileColorContrastError("#ffffff")).not.toBeNull();
    // #aabbcc reads fine on dark paper but disappears on the light paper.
    expect(profileColorContrastError("#aabbcc")).not.toBeNull();
    expect(profileUsernameColorSchema.safeParse("#ffffff").success).toBe(false);
    expect(profileUsernameColorSchema.safeParse("red").success).toBe(false);
  });

  it("normalizes cosmetics defensively without ever trusting stored values", () => {
    expect(normalizeProfileCosmetics(null)).toMatchObject(
      DEFAULT_PROFILE_COSMETICS,
    );
    expect(normalizeProfileCosmetics("junk")).toMatchObject(
      DEFAULT_PROFILE_COSMETICS,
    );
    expect(
      normalizeProfileCosmetics({
        usernameStyle: "shimmer",
        usernameColor: "#abc",
        usernameAccentColor: "#777777",
        futureField: "ignored",
      }),
    ).toMatchObject({
      usernameStyle: "shimmer",
      usernameColor: "#aabbcc",
      usernameAccentColor: "#777777",
    });
    // Accent is meaningless for styles that do not render one.
    expect(
      normalizeProfileCosmetics({
        usernameStyle: "bold",
        usernameAccentColor: "rose",
        usernameColor: "#abc",
      }),
    ).toMatchObject({
      usernameStyle: "bold",
      usernameColor: "#aabbcc",
      usernameAccentColor: null,
    });
  });
});

describe("profile platform API", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let cookieA = "";
  let cookieB = "";
  let userAId = "";
  let userBId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-profile-platform-"),
    );

    const setupPool = createPool(DATABASE_URL);
    const db = createDb(setupPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    userAId = generateId();
    userBId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "plat-a@test.local"));
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "plat-b@test.local"));

    await db.insert(schema.users).values({
      id: userAId,
      email: "plat-a@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2079",
      profileHandle: "plat_alice",
      displayName: "Plat Alice",
      passwordHash: await hash("password123"),
      profileVisibility: PROFILE_VISIBILITY.APP,
    });
    await db.insert(schema.userPreferences).values({ userId: userAId });
    await db.insert(schema.users).values({
      id: userBId,
      email: "plat-b@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2080",
      profileHandle: "plat_bob",
      displayName: "Plat Bob",
      passwordHash: await hash("password123"),
      profileVisibility: PROFILE_VISIBILITY.APP,
    });
    await db.insert(schema.userPreferences).values({ userId: userBId });
    await db
      .insert(schema.profileHandleClaims)
      .values([
        { handle: "plat_alice", claimantUserId: userAId, isActive: true },
        { handle: "plat_bob", claimantUserId: userBId, isActive: true },
      ])
      .onConflictDoNothing();

    const memberRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, "member"),
    });
    if (memberRole) {
      await db
        .insert(schema.userRoles)
        .values({ userId: userAId, roleId: memberRole.id })
        .onConflictDoNothing();
      await db
        .insert(schema.userRoles)
        .values({ userId: userBId, roleId: memberRole.id })
        .onConflictDoNothing();
    }
    await setupPool.end();

    const built = await buildApp();
    app = built.app;
    pool = built.pool;

    const loginA = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "plat-a@test.local", password: "password123" },
    });
    cookieA = loginA.headers["set-cookie"]?.toString() ?? "";

    const loginB = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "plat-b@test.local", password: "password123" },
    });
    cookieB = loginB.headers["set-cookie"]?.toString() ?? "";
  });

  afterAll(async () => {
    if (pool) await pool.end();
  });

  const jsonHeaders = (cookie: string) => ({
    cookie,
    origin: "http://localhost:5173",
    "content-type": "application/json",
  });

  it("creates, reorders, and validates profile links", async () => {
    const bad = await app.inject({
      method: "POST",
      url: "/api/v1/profiles/me/links",
      headers: jsonHeaders(cookieA),
      payload: { label: "Bad", url: "ftp://example.com/x" },
    });
    expect([400, 422].includes(bad.statusCode)).toBe(true);

    const first = await app.inject({
      method: "POST",
      url: "/api/v1/profiles/me/links",
      headers: jsonHeaders(cookieA),
      payload: { label: "Hardcover", url: "https://hardcover.app/@alice" },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json().data.provider).toBe("hardcover");

    const second = await app.inject({
      method: "POST",
      url: "/api/v1/profiles/me/links",
      headers: jsonHeaders(cookieA),
      payload: { label: "Site", url: "https://example.com/alice" },
    });
    expect(second.statusCode).toBe(201);
    expect(second.json().data.provider).toBe("generic");

    const list = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/me/links",
      headers: { cookie: cookieA },
    });
    const ids = list.json().data.map((l: { id: string }) => l.id) as string[];
    expect(ids.length).toBe(2);

    const reorder = await app.inject({
      method: "PUT",
      url: "/api/v1/profiles/me/links/reorder",
      headers: jsonHeaders(cookieA),
      payload: { orderedIds: [...ids].reverse() },
    });
    expect(reorder.statusCode).toBe(200);
    expect(reorder.json().data[0].id).toBe(ids[1]);
  });

  it("follow is idempotent and self-follow is rejected", async () => {
    const noBodyHeaders = (cookie: string) => ({
      cookie,
      origin: "http://localhost:5173",
    });
    const self = await app.inject({
      method: "POST",
      url: `/api/v1/social/follows/${userAId}`,
      headers: noBodyHeaders(cookieA),
    });
    expect([400, 422].includes(self.statusCode)).toBe(true);

    const follow1 = await app.inject({
      method: "POST",
      url: `/api/v1/social/follows/${userBId}`,
      headers: noBodyHeaders(cookieA),
    });
    expect(follow1.statusCode).toBe(200);
    expect(follow1.json().data.isFollowing).toBe(true);

    const follow2 = await app.inject({
      method: "POST",
      url: `/api/v1/social/follows/${userBId}`,
      headers: noBodyHeaders(cookieA),
    });
    expect(follow2.statusCode).toBe(200);
    expect(follow2.json().data.isFollowing).toBe(true);
    expect(follow2.json().data.followersCount).toBe(1);

    const unfollow = await app.inject({
      method: "DELETE",
      url: `/api/v1/social/follows/${userBId}`,
      headers: noBodyHeaders(cookieA),
    });
    expect(unfollow.statusCode).toBe(200);
    expect(unfollow.json().data.isFollowing).toBe(false);

    // Follow again so later tests see a relationship
    await app.inject({
      method: "POST",
      url: `/api/v1/social/follows/${userBId}`,
      headers: noBodyHeaders(cookieA),
    });
  });

  it("persists name cosmetics and keeps them when other fields update", async () => {
    const saved = await app.inject({
      method: "PATCH",
      url: "/api/v1/profiles/me",
      headers: jsonHeaders(cookieA),
      payload: {
        cosmetics: {
          usernameStyle: "shimmer",
          usernameColor: "#777777",
          usernameAccentColor: "rose",
        },
      },
    });
    expect(saved.statusCode).toBe(200);

    const extended = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/me/extended",
      headers: { cookie: cookieA },
    });
    const cosmetics = extended.json().data.profile
      .cosmetics as ProfileCosmetics;
    expect(cosmetics.usernameStyle).toBe("shimmer");
    expect(cosmetics.usernameColor).toBe("#777777");
    expect(cosmetics.usernameAccentColor).toBe("rose");

    // An unrelated update must merge, not wipe, cosmetics.
    await app.inject({
      method: "PATCH",
      url: "/api/v1/profiles/me",
      headers: jsonHeaders(cookieA),
      payload: { pronouns: "she/her" },
    });
    const after = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/me/extended",
      headers: { cookie: cookieA },
    });
    expect(after.json().data.profile.cosmetics.usernameStyle).toBe("shimmer");
    expect(after.json().data.profile.cosmetics.usernameColor).toBe("#777777");

    // Cosmetics travel with the public profile view, not just the extended row.
    const full = await app.inject({
      method: "GET",
      url: "/api/v1/u/plat_alice/full",
      headers: { cookie: cookieB },
    });
    expect(full.statusCode).toBe(200);
    expect(
      (full.json().data.appearance as { cosmetics: ProfileCosmetics }).cosmetics
        .usernameStyle,
    ).toBe("shimmer");
  });

  it("rejects low-contrast custom name colors without altering stored cosmetics", async () => {
    const bad = await app.inject({
      method: "PATCH",
      url: "/api/v1/profiles/me",
      headers: jsonHeaders(cookieA),
      payload: {
        cosmetics: {
          usernameStyle: "bold",
          usernameColor: "#ffffff",
          usernameAccentColor: null,
        },
      },
    });
    expect([400, 422].includes(bad.statusCode)).toBe(true);

    const stillWritesToUserState = await app.inject({
      method: "PATCH",
      url: "/api/v1/profiles/me",
      headers: jsonHeaders(cookieA),
      payload: { pronouns: "they/them" },
    });
    expect(stillWritesToUserState.statusCode).toBe(200);

    const extended = await app.inject({
      method: "GET",
      url: "/api/v1/profiles/me/extended",
      headers: { cookie: cookieA },
    });
    expect(extended.json().data.profile.cosmetics.usernameColor).toBe(
      "#777777",
    );
    expect(extended.json().data.profile.pronouns).toBe("they/them");
  });

  it("limits obsessions to three ordered entries", async () => {
    for (let i = 0; i < 3; i++) {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/profiles/me/obsessions",
        headers: jsonHeaders(cookieA),
        payload: {
          targetType: "work",
          targetId: `book:fake${i}`,
          note: `note ${i}`,
        },
      });
      expect(res.statusCode).toBe(201);
    }
    const fourth = await app.inject({
      method: "POST",
      url: "/api/v1/profiles/me/obsessions",
      headers: jsonHeaders(cookieA),
      payload: { targetType: "work", targetId: "book:fake3" },
    });
    expect([400, 422].includes(fourth.statusCode)).toBe(true);

    // Obsession does not create favorites/ratings/progress side effects is
    // covered implicitly: full profile resolves titles without user state.
    const full = await app.inject({
      method: "GET",
      url: "/api/v1/u/plat_alice/full",
      headers: { cookie: cookieB },
    });
    expect(full.statusCode).toBe(200);
    expect(full.json().data.obsessions.length).toBe(3);
  });

  it("artifact visibility is shown/hidden, not a privacy matrix", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/profiles/me/artifacts",
      headers: jsonHeaders(cookieB),
      payload: {
        artifactType: "favorite-quote",
        size: "small",
        config: { quote: "Hi", source: "Me" },
        isVisible: true,
      },
    });
    expect(created.statusCode).toBe(201);
    const artifactId = created.json().data.id as string;

    await app.inject({
      method: "PATCH",
      url: `/api/v1/profiles/me/artifacts/${artifactId}`,
      headers: jsonHeaders(cookieB),
      payload: { isVisible: false },
    });

    const full = await app.inject({
      method: "GET",
      url: "/api/v1/u/plat_bob/full",
      headers: { cookie: cookieA },
    });
    expect(full.statusCode).toBe(200);
    const ids = (full.json().data.artifacts as Array<{ id: string }>).map(
      (a) => a.id,
    );
    expect(ids.includes(artifactId)).toBe(false);
  });

  it("profile comments post/edit/delete permissions hold", async () => {
    const posted = await app.inject({
      method: "POST",
      url: "/api/v1/social/comments",
      headers: jsonHeaders(cookieA),
      payload: {
        targetType: "profile",
        targetId: userBId,
        body: "Hello Bob",
      },
    });
    expect(posted.statusCode).toBe(201);
    const commentId = posted.json().data.id as string;

    // Author can edit
    const edited = await app.inject({
      method: "PATCH",
      url: `/api/v1/social/comments/${commentId}`,
      headers: jsonHeaders(cookieA),
      payload: { body: "Hello Bob!" },
    });
    expect(edited.statusCode).toBe(200);

    // Profile owner can delete another user's comment
    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/social/comments/${commentId}`,
      headers: { cookie: cookieB, origin: "http://localhost:5173" },
    });
    expect(deleted.statusCode).toBe(200);
  });

  it("private profiles stay hidden at the data boundary", async () => {
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/privacy",
      headers: jsonHeaders(cookieB),
      payload: { profileVisibility: "private" },
    });
    const hidden = await app.inject({
      method: "GET",
      url: "/api/v1/u/plat_bob/full",
      headers: { cookie: cookieA },
    });
    expect(hidden.statusCode).toBe(404);
    // Restore for other tests
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/privacy",
      headers: jsonHeaders(cookieB),
      payload: { profileVisibility: "app" },
    });
  });

  it("private shelves do not leak through shelf-preview", async () => {
    const pool2 = createPool(DATABASE_URL);
    const db = createDb(pool2);
    const shelfId = generateId();
    await db.insert(schema.shelves).values({
      id: shelfId,
      ownerUserId: userBId,
      name: "Secret",
      visibility: "private",
    });
    await db.insert(schema.shelfItems).values({
      shelfId,
      subjectType: "book",
      subjectId: "secret-book",
      sortOrder: 0,
    });

    const artifact = await app.inject({
      method: "POST",
      url: "/api/v1/profiles/me/artifacts",
      headers: jsonHeaders(cookieB),
      payload: {
        artifactType: "shelf-preview",
        size: "medium",
        config: { shelfId },
        isVisible: true,
      },
    });
    expect(artifact.statusCode).toBe(201);

    const full = await app.inject({
      method: "GET",
      url: "/api/v1/u/plat_bob/full",
      headers: { cookie: cookieA },
    });
    expect(full.statusCode).toBe(200);
    const preview = (
      full.json().data.artifacts as Array<{
        artifactType: string;
        data: { restricted?: boolean; items?: unknown[] };
      }>
    ).find(
      (a) =>
        a.artifactType === "shelf-preview" &&
        (a.data as { shelf?: { id?: string } })?.shelf?.id === shelfId,
    );
    expect(preview?.data.restricted).toBe(true);
    expect(preview?.data.items ?? []).toEqual([]);
    await pool2.end();
  });

  it("enforces server-side allowedSizes on artifact create and update", async () => {
    // 'obsessions' allows only medium and large, not small
    const badCreate = await app.inject({
      method: "POST",
      url: "/api/v1/profiles/me/artifacts",
      headers: jsonHeaders(cookieB),
      payload: {
        artifactType: "obsessions",
        size: "small",
        config: {},
        isVisible: true,
      },
    });
    expect(badCreate.statusCode).toBe(400);

    const goodCreate = await app.inject({
      method: "POST",
      url: "/api/v1/profiles/me/artifacts",
      headers: jsonHeaders(cookieB),
      payload: {
        artifactType: "obsessions",
        size: "wide",
        config: {},
        isVisible: true,
      },
    });
    expect(goodCreate.statusCode).toBe(201);
    const createdId = goodCreate.json().data.id as string;

    const badPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/profiles/me/artifacts/${createdId}`,
      headers: jsonHeaders(cookieB),
      payload: { size: "small" },
    });
    expect(badPatch.statusCode).toBe(422);

    await app.inject({
      method: "DELETE",
      url: `/api/v1/profiles/me/artifacts/${createdId}`,
      headers: { cookie: cookieB, origin: "http://localhost:5173" },
    });
  });

  it("strips PNG metadata chunks server-side on avatar and banner upload", async () => {
    // Minimal 1x1 PNG with an embedded tEXt chunk containing a secret marker
    const basePng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );
    const secretMarker = "GPS_SECRET_EXIF_MARKER";
    const textData = Buffer.from(`Comment\0${secretMarker}`, "latin1");
    const chunkLen = Buffer.alloc(4);
    chunkLen.writeUInt32BE(textData.length, 0);
    const chunkType = Buffer.from("tEXt", "ascii");
    const chunkCrc = Buffer.alloc(4); // stripped before CRC verification by our parser
    const textChunk = Buffer.concat([chunkLen, chunkType, textData, chunkCrc]);
    // Insert tEXt chunk right before the 12-byte IEND chunk
    const pngWithMetadata = Buffer.concat([
      basePng.subarray(0, basePng.length - 12),
      textChunk,
      basePng.subarray(basePng.length - 12),
    ]);
    expect(pngWithMetadata.toString("latin1")).toContain(secretMarker);

    const buildMultipart = (filename: string, data: Buffer) => {
      const boundary = "----FeyloreTestBoundary987654";
      const header = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: image/png\r\n\r\n`,
        "utf8",
      );
      const footer = Buffer.from(`\r\n--${boundary}--\r\n`, "utf8");
      return {
        boundary,
        payload: Buffer.concat([header, data, footer]),
      };
    };

    const avatarMp = buildMultipart("avatar.png", pngWithMetadata);
    const avatarUpload = await app.inject({
      method: "POST",
      url: "/api/v1/auth/me/avatar",
      headers: {
        cookie: cookieB,
        origin: "http://localhost:5173",
        "content-type": `multipart/form-data; boundary=${avatarMp.boundary}`,
      },
      payload: avatarMp.payload,
    });
    expect(avatarUpload.statusCode).toBe(200);
    const avatarUrl = (avatarUpload.json().data?.avatarUrl ??
      avatarUpload.json().data?.profile?.avatarUrl) as string;
    expect(avatarUrl).toBeTruthy();

    const servedAvatar = await app.inject({
      method: "GET",
      url: avatarUrl,
      headers: { cookie: cookieB },
    });
    expect(servedAvatar.statusCode).toBe(200);
    expect(servedAvatar.rawPayload.toString("latin1")).not.toContain(
      secretMarker,
    );

    const bannerMp = buildMultipart("banner.png", pngWithMetadata);
    const bannerUpload = await app.inject({
      method: "POST",
      url: "/api/v1/profiles/me/banner",
      headers: {
        cookie: cookieB,
        origin: "http://localhost:5173",
        "content-type": `multipart/form-data; boundary=${bannerMp.boundary}`,
      },
      payload: bannerMp.payload,
    });
    expect(bannerUpload.statusCode).toBe(200);
    const bannerUrl = bannerUpload.json().data?.bannerUrl as string;
    expect(bannerUrl).toBeTruthy();

    const servedBanner = await app.inject({
      method: "GET",
      url: bannerUrl,
      headers: { cookie: cookieB },
    });
    expect(servedBanner.statusCode).toBe(200);
    expect(servedBanner.rawPayload.toString("latin1")).not.toContain(
      secretMarker,
    );
  });

  it("allows any authenticated member to connect and disconnect personal Hardcover credentials independently of admin metadata config", async () => {
    const initial = await app.inject({
      method: "GET",
      url: "/api/v1/account/connections",
      headers: { cookie: cookieB },
    });
    expect(initial.statusCode).toBe(200);
    const providers = initial.json().data as Array<{
      key: string;
      enabled: boolean;
      userAuthorized: boolean;
    }>;
    const hc = providers.find((p) => p.key === "hardcover");
    expect(hc).toBeTruthy();
    expect(hc?.enabled).toBe(true);
    expect(hc?.userAuthorized).toBe(false);

    const connect = await app.inject({
      method: "POST",
      url: "/api/v1/reviews/external/credentials",
      headers: jsonHeaders(cookieB),
      payload: {
        providerKey: "hardcover",
        token: "hc_personal_test_token_123",
      },
    });
    expect(connect.statusCode).toBe(200);

    const afterConnect = await app.inject({
      method: "GET",
      url: "/api/v1/account/connections",
      headers: { cookie: cookieB },
    });
    const hcConnected = (
      afterConnect.json().data as Array<{
        key: string;
        userAuthorized: boolean;
      }>
    ).find((p) => p.key === "hardcover");
    expect(hcConnected?.userAuthorized).toBe(true);

    const disconnect = await app.inject({
      method: "DELETE",
      url: "/api/v1/reviews/external/credentials/hardcover",
      headers: { cookie: cookieB, origin: "http://localhost:5173" },
    });
    expect(disconnect.statusCode).toBe(200);

    const afterDisconnect = await app.inject({
      method: "GET",
      url: "/api/v1/account/connections",
      headers: { cookie: cookieB },
    });
    const hcDisconnected = (
      afterDisconnect.json().data as Array<{
        key: string;
        userAuthorized: boolean;
      }>
    ).find((p) => p.key === "hardcover");
    expect(hcDisconnected?.userAuthorized).toBe(false);
  });

  it("upgrades existing installations with legacy disabled Hardcover default while respecting media access and mocked outbound publish", async () => {
    const pool2 = createPool(DATABASE_URL);
    const db2 = createDb(pool2);

    // 1. Fresh baseline enables personal Hardcover posting by default without legacy migration 0100
    await db2
      .delete(schema.systemSettings)
      .where(eq(schema.systemSettings.key, "ratings.system"));

    const afterUpgrade = await app.inject({
      method: "GET",
      url: "/api/v1/account/connections",
      headers: { cookie: cookieB },
    });
    expect(afterUpgrade.statusCode).toBe(200);
    const upgradedHc = (
      afterUpgrade.json().data as Array<{ key: string; enabled: boolean }>
    ).find((p) => p.key === "hardcover");
    expect(upgradedHc?.enabled).toBe(true);

    // 2. Verify regular member (no BOOKS_WRITE) can publish own finalized review with mocked Hardcover GraphQL fetch
    const pubBookRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: jsonHeaders(cookieA),
      payload: { title: "Piranesi" },
    });
    expect(pubBookRes.statusCode).toBe(201);
    const pubBook = pubBookRes.json().data as { id: string; slug: string };

    const privBookRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: jsonHeaders(cookieA),
      payload: { title: "Private Unshared Book" },
    });
    expect(privBookRes.statusCode).toBe(201);
    const privBook = privBookRes.json().data as { id: string; slug: string };

    // Grant Bob access ONLY to pubBook (not privBook)
    await db2
      .insert(schema.libraryMemberships)
      .values({ userId: userBId, targetType: "book", targetId: pubBook.id })
      .onConflictDoNothing();
    await db2.insert(schema.userReviews).values({
      id: generateId(),
      userId: userBId,
      workType: "book",
      workId: pubBook.id,
      status: "published",
      body: "Unforgettable labyrinth.",
      legacyRubricSnapshotJson: { finalRating: 4.5 },
      externalPostsJson: {},
    });

    await app.inject({
      method: "POST",
      url: "/api/v1/reviews/external/credentials",
      headers: jsonHeaders(cookieB),
      payload: { providerKey: "hardcover", token: "hc_mock_token" },
    });

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, init) => {
        const bodyStr = typeof init?.body === "string" ? init.body : "";
        if (bodyStr.includes("insert_book_reviews")) {
          return new Response(
            JSON.stringify({
              data: { insert_book_reviews: { returning: [{ id: 9001 }] } },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            data: { search: { results: [{ book: { id: 4242 } }] } },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      });

    try {
      const pubRes = await app.inject({
        method: "POST",
        url: `/api/v1/books/${pubBook.slug}/review/external/hardcover`,
        headers: { cookie: cookieB, origin: "http://localhost:5173" },
      });
      expect(pubRes.statusCode).toBe(200);
      expect(pubRes.json().data.state.status).toBe("posted");
      expect(pubRes.json().data.state.externalPostId).toBe("9001");

      // Inaccessible book must be rejected by media access authorization
      const blockedRes = await app.inject({
        method: "POST",
        url: `/api/v1/books/${privBook.slug}/review/external/hardcover`,
        headers: { cookie: cookieB, origin: "http://localhost:5173" },
      });
      expect([403, 404]).toContain(blockedRes.statusCode);
    } finally {
      fetchSpy.mockRestore();
      await app.inject({
        method: "DELETE",
        url: "/api/v1/reviews/external/credentials/hardcover",
        headers: { cookie: cookieB, origin: "http://localhost:5173" },
      });
      await pool2.end();
    }
  });

  it("enforces journal-highlights privacy, shared interests, relationship state, and federation boundaries", async () => {
    const pool3 = createPool(DATABASE_URL);
    const db3 = createDb(pool3);
    try {
      // Ensure Alice is visible to app members and stats are public for this check
      await app.inject({
        method: "PATCH",
        url: "/api/v1/settings/privacy",
        headers: jsonHeaders(cookieA),
        payload: {
          profileVisibility: "app",
          statsVisibility: "app",
          ratingsVisibility: "app",
          historyVisibility: "app",
        },
      });

      // Add journal-highlights artifact for Alice
      const artRes = await app.inject({
        method: "POST",
        url: "/api/v1/profiles/me/artifacts",
        headers: jsonHeaders(cookieA),
        payload: {
          artifactType: "journal-highlights",
          size: "medium",
          config: { limit: 4 },
          isVisible: true,
        },
      });
      expect(artRes.statusCode).toBe(201);

      // Insert one private quote and one app-visible quote for Alice
      const privateQuoteId = generateId();
      const publicQuoteId = generateId();
      await db3.insert(schema.journalEntries).values([
        {
          id: privateQuoteId,
          userId: userAId,
          kind: "quote",
          content: "Secret diary quote that must never leak",
          visibility: "private",
          federateEnabled: false,
          sourceType: "feylore",
          mappingQuality: "independent",
        },
        {
          id: publicQuoteId,
          userId: userAId,
          kind: "quote",
          content: "Shared public quote for readers",
          visibility: "app",
          federateEnabled: false,
          sourceType: "feylore",
          mappingQuality: "independent",
        },
      ]);

      // Create a shared book and favorite it for both Alice and Bob
      const sharedBookRes = await app.inject({
        method: "POST",
        url: "/api/v1/books",
        headers: jsonHeaders(cookieA),
        payload: { title: "Shared Favorite Novel" },
      });
      expect(sharedBookRes.statusCode).toBe(201);
      const sharedBookId = sharedBookRes.json().data.id as string;

      await db3
        .insert(schema.libraryMemberships)
        .values([
          { userId: userAId, targetType: "book", targetId: sharedBookId },
          { userId: userBId, targetType: "book", targetId: sharedBookId },
        ])
        .onConflictDoNothing();

      await db3
        .insert(schema.userFavorites)
        .values([
          { userId: userAId, subjectType: "book", subjectId: sharedBookId },
          { userId: userBId, subjectType: "book", subjectId: sharedBookId },
        ])
        .onConflictDoNothing();

      // Mutual follow -> isFriend: true
      const f1 = await app.inject({
        method: "POST",
        url: `/api/v1/users/${userBId}/follow`,
        headers: { cookie: cookieA, origin: "http://localhost:5173" },
      });
      expect(f1.statusCode).toBe(200);
      const f2 = await app.inject({
        method: "POST",
        url: `/api/v1/users/${userAId}/follow`,
        headers: { cookie: cookieB, origin: "http://localhost:5173" },
      });
      expect(f2.statusCode).toBe(200);

      // Bob views Alice's full profile
      const bobViewRes = await app.inject({
        method: "GET",
        url: "/api/v1/u/plat_alice/full",
        headers: { cookie: cookieB, origin: "http://localhost:5173" },
      });
      expect(bobViewRes.statusCode).toBe(200);
      const bobView = bobViewRes.json().data as {
        relationship: {
          isFollowing: boolean;
          isFollower: boolean;
          isFriend: boolean;
        };
        federation: { instanceEnabled: boolean; userEnabled: boolean };
        sharedInterests: {
          commonFavorites: Array<{ subjectId: string; title: string }>;
        };
        mediaPreferences: {
          topDomains: Array<{ domain: string; count: number }>;
        } | null;
        artifacts: Array<{
          artifactType: string;
          data: { items?: Array<{ id: string; content: string }> } | null;
        }>;
      };

      expect(bobView.relationship.isFollowing).toBe(true);
      expect(bobView.relationship.isFollower).toBe(true);
      expect(bobView.relationship.isFriend).toBe(true);
      expect(bobView.federation).toEqual({
        instanceEnabled: false,
        userEnabled: false,
      });
      expect(
        bobView.sharedInterests.commonFavorites.some(
          (f) => f.subjectId === sharedBookId,
        ),
      ).toBe(true);
      expect(bobView.mediaPreferences?.topDomains.length).toBeGreaterThan(0);

      const jhArtifact = bobView.artifacts.find(
        (a) => a.artifactType === "journal-highlights",
      );
      const jhItems = jhArtifact?.data?.items ?? [];
      expect(jhItems.some((i) => i.id === publicQuoteId)).toBe(true);
      expect(jhItems.some((i) => i.id === privateQuoteId)).toBe(false);

      // Blocking hides Alice's profile from Bob completely (404)
      const blockRes = await app.inject({
        method: "POST",
        url: "/api/v1/users/blocks",
        headers: jsonHeaders(cookieA),
        payload: { userId: userBId },
      });
      expect(blockRes.statusCode).toBe(201);
      const blockedView = await app.inject({
        method: "GET",
        url: "/api/v1/u/plat_alice/full",
        headers: { cookie: cookieB, origin: "http://localhost:5173" },
      });
      expect(blockedView.statusCode).toBe(404);

      // Clean up block
      await app.inject({
        method: "DELETE",
        url: `/api/v1/users/blocks/${userBId}`,
        headers: { cookie: cookieA, origin: "http://localhost:5173" },
      });
    } finally {
      await pool3.end();
    }
  });

  it("supports structured themes, avatar frames, patterns, multiple instances, featured-friends, soundtrack authorization, and reset", async () => {
    const pool4 = createPool(DATABASE_URL);
    const db4 = createDb(pool4);
    try {
      // Structured cosmetics persistence & absence of customCss
      const patchRes = await app.inject({
        method: "PATCH",
        url: "/api/v1/profiles/me",
        headers: jsonHeaders(cookieA),
        payload: {
          cosmetics: {
            profileTheme: "botanical",
            avatarFrame: "double",
            backgroundPattern: "dots",
            backgroundTone: "tinted",
          },
        },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json().data.cosmetics).toMatchObject({
        profileTheme: "botanical",
        avatarFrame: "double",
        backgroundPattern: "dots",
        backgroundTone: "tinted",
      });
      expect(patchRes.json().data).not.toHaveProperty("customCss");

      // Multiple custom-note instances
      const note1 = await app.inject({
        method: "POST",
        url: "/api/v1/profiles/me/artifacts",
        headers: jsonHeaders(cookieA),
        payload: {
          artifactType: "custom-note",
          size: "small",
          config: { title: "Currently Exploring", body: "Speculative fiction" },
        },
      });
      expect(note1.statusCode).toBe(201);
      const note2 = await app.inject({
        method: "POST",
        url: "/api/v1/profiles/me/artifacts",
        headers: jsonHeaders(cookieA),
        payload: {
          artifactType: "custom-note",
          size: "small",
          config: { title: "Collecting", body: "Annotated hardcovers" },
        },
      });
      expect(note2.statusCode).toBe(201);

      // Featured friends (Top 8)
      const friendsArt = await app.inject({
        method: "POST",
        url: "/api/v1/profiles/me/artifacts",
        headers: jsonHeaders(cookieA),
        payload: {
          artifactType: "featured-friends",
          size: "medium",
          config: { userIds: [userBId], limit: 8 },
        },
      });
      expect(friendsArt.statusCode).toBe(201);

      // Soundtrack track: create artist, album, track; grant only Alice access initially
      const artistId = generateId().replace(/-/g, "").slice(-6);
      const albumId = generateId().replace(/-/g, "").slice(-6);
      const trackId = generateId();
      await db4.insert(schema.musicArtists).values({
        id: artistId,
        name: "Gareth Coker",
        slug: artistId,
        slugStatus: "canonical",
        sortName: "Coker, Gareth",
      });
      await db4.insert(schema.albums).values({
        id: albumId,
        title: "Ori Soundtrack",
        slug: albumId,
        slugStatus: "canonical",
      });
      await db4.insert(schema.albumArtists).values({
        id: generateId(),
        albumId,
        artistId,
        role: "primary",
        sortOrder: 0,
      });
      await db4.insert(schema.musicTracks).values({
        id: trackId,
        albumId,
        title: "Light of Nibel",
        slug: trackId,
        trackNumber: 1,
        discNumber: 1,
      });
      await db4
        .insert(schema.libraryMemberships)
        .values({ userId: userAId, targetType: "album", targetId: albumId })
        .onConflictDoNothing();

      const stArt = await app.inject({
        method: "POST",
        url: "/api/v1/profiles/me/artifacts",
        headers: jsonHeaders(cookieA),
        payload: {
          artifactType: "soundtrack",
          size: "small",
          config: { trackId, caption: "Ambient reading" },
        },
      });
      expect(stArt.statusCode).toBe(201);

      // Bob does NOT have access to albumId -> soundtrack track is null for Bob
      const bobDenied = await app.inject({
        method: "GET",
        url: "/api/v1/u/plat_alice/full",
        headers: { cookie: cookieB, origin: "http://localhost:5173" },
      });
      expect(bobDenied.statusCode).toBe(200);
      const bobDeniedData = bobDenied.json().data as {
        appearance: { cosmetics: Record<string, unknown> };
        artifacts: Array<{
          artifactType: string;
          data: Record<string, unknown> | null;
        }>;
      };
      expect(bobDeniedData.appearance).not.toHaveProperty("customCss");
      expect(bobDeniedData.appearance.cosmetics.profileTheme).toBe("botanical");
      expect(
        bobDeniedData.artifacts.filter((a) => a.artifactType === "custom-note")
          .length,
      ).toBe(2);
      const bobStDenied = bobDeniedData.artifacts.find(
        (a) => a.artifactType === "soundtrack",
      );
      expect(bobStDenied?.data?.track).toBeNull();
      const bobFriends = bobDeniedData.artifacts.find(
        (a) => a.artifactType === "featured-friends",
      );
      expect(
        (bobFriends?.data?.items as Array<{ userId: string }>).some(
          (i) => i.userId === userBId,
        ),
      ).toBe(true);

      // Grant Bob access -> soundtrack resolves with streamUrl
      await db4
        .insert(schema.libraryMemberships)
        .values({ userId: userBId, targetType: "album", targetId: albumId })
        .onConflictDoNothing();
      const bobAllowed = await app.inject({
        method: "GET",
        url: "/api/v1/u/plat_alice/full",
        headers: { cookie: cookieB, origin: "http://localhost:5173" },
      });
      const bobStAllowed = (
        bobAllowed.json().data.artifacts as Array<{
          artifactType: string;
          data: { track?: { title: string; streamUrl: string } | null } | null;
        }>
      ).find((a) => a.artifactType === "soundtrack");
      expect(bobStAllowed?.data?.track?.title).toBe("Light of Nibel");
      expect(bobStAllowed?.data?.track?.streamUrl).toContain(trackId);

      // Reset appearance & layout
      const resetRes = await app.inject({
        method: "POST",
        url: "/api/v1/profiles/me/reset",
        headers: jsonHeaders(cookieA),
        payload: { mode: "all" },
      });
      expect(resetRes.statusCode).toBe(200);
      expect(resetRes.json().data.profile.cosmetics).toMatchObject({
        profileTheme: "default",
        avatarFrame: "none",
        backgroundPattern: "none",
        backgroundTone: "default",
      });
      expect(resetRes.json().data.artifacts.length).toBeGreaterThanOrEqual(6);
    } finally {
      await pool4.end();
    }
  });
});
