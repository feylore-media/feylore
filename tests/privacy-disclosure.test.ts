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
const ORIGIN = "http://localhost:5173";

const OWNER_EMAIL = "privacy-owner@test.local";
const MEMBER_EMAIL = "privacy-member@test.local";
const STRANGER_EMAIL = "privacy-stranger@test.local";
const ADMIN_EMAIL = "privacy-admin@test.local";

describe("Privacy Disclosure Enforcement", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let db: ReturnType<typeof createDb>;
  let setupPool: ReturnType<typeof createPool>;

  let ownerId = "";
  let memberId = "";
  let strangerId = "";
  let adminId = "";

  let ownerCookie = "";
  let memberCookie = "";
  let strangerCookie = "";
  let adminCookie = "";

  let sharedBookId = "";
  let secretBookId = "";
  let publicShelfId = "";
  let privateShelfId = "";

  async function login(email: string): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      payload: { email, password: "password123" },
    });
    expect(res.statusCode).toBe(200);
    return res.headers["set-cookie"]?.toString() ?? "";
  }

  function jsonHeaders(cookie: string) {
    return { cookie, origin: ORIGIN, "content-type": "application/json" };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-privacy-"),
    );

    setupPool = createPool(DATABASE_URL);
    db = createDb(setupPool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    for (const email of [
      OWNER_EMAIL,
      MEMBER_EMAIL,
      STRANGER_EMAIL,
      ADMIN_EMAIL,
    ]) {
      const existing = await db.query.users.findFirst({
        where: eq(schema.users.email, email),
      });
      if (existing) {
        await db
          .delete(schema.userStatFacts)
          .where(eq(schema.userStatFacts.userId, existing.id));
        await db
          .delete(schema.userRatings)
          .where(eq(schema.userRatings.userId, existing.id));
        await db
          .delete(schema.userRoles)
          .where(eq(schema.userRoles.userId, existing.id));
        await db.delete(schema.users).where(eq(schema.users.id, existing.id));
      }
    }

    const passwordHash = await hash("password123");
    ownerId = generateId();
    memberId = generateId();
    strangerId = generateId();
    adminId = generateId();

    for (const u of [
      {
        id: ownerId,
        email: OWNER_EMAIL,
        displayNameNormalized: "privacy owner",
        discriminator: "1003",
        profileHandle: "priv_owner",
        displayName: "Privacy Owner",
      },
      {
        id: memberId,
        email: MEMBER_EMAIL,
        displayNameNormalized: "club member",
        discriminator: "1004",
        profileHandle: "priv_member",
        displayName: "Club Member",
      },
      {
        id: strangerId,
        email: STRANGER_EMAIL,
        displayNameNormalized: "stranger",
        discriminator: "1001",
        profileHandle: "priv_stranger",
        displayName: "Stranger",
      },
      {
        id: adminId,
        email: ADMIN_EMAIL,
        displayNameNormalized: "admin viewer",
        discriminator: "1002",
        profileHandle: "priv_admin",
        displayName: "Admin Viewer",
      },
    ]) {
      await db.insert(schema.users).values({
        ...u,
        passwordHash,
      });
      await db.insert(schema.userPreferences).values({ userId: u.id });
      await db
        .insert(schema.profileHandleClaims)
        .values({
          handle: u.profileHandle,
          claimantUserId: u.id,
          isActive: true,
        })
        .onConflictDoNothing();
    }

    const memberRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
    });
    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    expect(memberRole).toBeDefined();
    expect(adminRole).toBeDefined();

    await db.insert(schema.userRoles).values([
      { userId: ownerId, roleId: memberRole!.id },
      { userId: memberId, roleId: memberRole!.id },
      { userId: strangerId, roleId: memberRole!.id },
      { userId: adminId, roleId: adminRole!.id },
    ]);

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;

    ownerCookie = await login(OWNER_EMAIL);
    memberCookie = await login(MEMBER_EMAIL);
    strangerCookie = await login(STRANGER_EMAIL);
    adminCookie = await login(ADMIN_EMAIL);

    // Put owner + member in a shared club and have member follow owner.
    const clubRes = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: jsonHeaders(ownerCookie),
      payload: { name: "Privacy Disclosure Club", visibility: "private" },
    });
    expect(clubRes.statusCode).toBe(201);
    const clubId = clubRes.json().data.id as string;
    await db.insert(schema.clubMembers).values({
      clubId,
      userId: memberId,
      role: "member",
    });
    await db
      .insert(schema.userFollows)
      .values({ followerUserId: memberId, followedUserId: ownerId })
      .onConflictDoNothing();

    // Create two books: sharedBook (accessible to member & stranger) and secretBook (owner only).
    const sharedRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: jsonHeaders(ownerCookie),
      payload: { title: "Publicly Accessible Book" },
    });
    expect(sharedRes.statusCode).toBe(201);
    sharedBookId = sharedRes.json().data.id as string;
    const sharedSlug = sharedRes.json().data.slug as string;

    const secretRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: jsonHeaders(ownerCookie),
      payload: { title: "Owner Secret Book" },
    });
    expect(secretRes.statusCode).toBe(201);
    secretBookId = secretRes.json().data.id as string;
    const secretSlug = secretRes.json().data.slug as string;

    await ctx.libraryMembership.add(ownerId, "book", sharedBookId);
    await ctx.libraryMembership.add(ownerId, "book", secretBookId);
    await ctx.libraryMembership.add(memberId, "book", sharedBookId);
    await ctx.libraryMembership.add(strangerId, "book", sharedBookId);
    await ctx.libraryMembership.add(adminId, "book", sharedBookId);

    // Owner rates both books 5 stars (creates userRatings + userStatFacts) and creates reading progress.
    for (const [bookId, slug] of [
      [sharedBookId, sharedSlug],
      [secretBookId, secretSlug],
    ] as const) {
      const rateRes = await app.inject({
        method: "PUT",
        url: `/api/v1/books/${slug}/rating`,
        headers: jsonHeaders(ownerCookie),
        payload: { rating: 5 },
      });
      expect(rateRes.statusCode).toBe(200);
      await db
        .update(schema.userRatings)
        .set({ rating: 10 })
        .where(eq(schema.userRatings.userId, ownerId));
      await db
        .update(schema.userStatFacts)
        .set({ visibility: "public" })
        .where(eq(schema.userStatFacts.userId, ownerId));

      const repId = generateId();
      await db.insert(schema.representations).values({
        id: repId,
        format: "epub",
        domainModule: "books",
      });
      await db.insert(schema.representationProgress).values({
        id: generateId(),
        userId: ownerId,
        representationId: repId,
        workType: "book",
        workId: bookId,
        locatorJson: { percentage: 45 },
      });
    }

    // Create a shared shelf and a private shelf.
    publicShelfId = generateId();
    privateShelfId = generateId();
    await db.insert(schema.shelves).values([
      {
        id: publicShelfId,
        ownerUserId: ownerId,
        name: "Public Shelf",
        visibility: "shared",
      },
      {
        id: privateShelfId,
        ownerUserId: ownerId,
        name: "Secret Private Shelf",
        visibility: "private",
      },
    ]);

    // Owner favorites both books
    for (const bookId of [sharedBookId, secretBookId]) {
      await db.insert(schema.userFavorites).values({
        userId: ownerId,
        subjectType: "book",
        subjectId: bookId,
      });
    }

    // Put mixed artifacts on owner's profile.
    for (const artifact of [
      { artifactType: "favorites", config: {} },
      { artifactType: "recent-five-star", config: {} },
      { artifactType: "currently-reading", config: {} },
      { artifactType: "shelf-preview", config: { shelfId: privateShelfId } },
      { artifactType: "shelf-preview", config: { shelfId: publicShelfId } },
      { artifactType: "stats", config: {} },
    ]) {
      const artRes = await app.inject({
        method: "POST",
        url: "/api/v1/profiles/me/artifacts",
        headers: jsonHeaders(ownerCookie),
        payload: { ...artifact, isVisible: true },
      });
      expect(artRes.statusCode).toBe(201);
    }
  });

  afterAll(async () => {
    await app?.close();
    await setupPool?.end();
  });

  it("rejects unauthenticated bypasses and invalid privacy enum values", async () => {
    const anonFull = await app.inject({
      method: "GET",
      url: "/api/v1/u/priv_owner/full",
    });
    expect(anonFull.statusCode).toBe(401);

    const anonStats = await app.inject({
      method: "GET",
      url: `/api/v1/users/${ownerId}/stats`,
    });
    expect(anonStats.statusCode).toBe(401);

    const invalidPatch = await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/privacy",
      headers: jsonHeaders(ownerCookie),
      payload: { ratingsVisibility: "everyone" },
    });
    expect(invalidPatch.statusCode).toBe(400);
  });

  it("denies private ratings, history, stats and private shelves to strangers and admins while allowing owner", async () => {
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/privacy",
      headers: jsonHeaders(ownerCookie),
      payload: {
        profileVisibility: "app",
        statsVisibility: "private",
        ratingsVisibility: "private",
        historyVisibility: "private",
      },
    });

    // Owner sees everything, including private shelf and both books.
    const ownerFull = await app.inject({
      method: "GET",
      url: "/api/v1/u/priv_owner/full",
      headers: { cookie: ownerCookie, origin: ORIGIN },
    });
    expect(ownerFull.statusCode).toBe(200);
    const ownerArtifacts = ownerFull.json().data.artifacts as Array<{
      artifactType: string;
      data: Record<string, unknown>;
    }>;
    const ownerFiveStar = ownerArtifacts.find(
      (a) => a.artifactType === "recent-five-star",
    );
    expect((ownerFiveStar?.data.items as unknown[]).length).toBe(2);
    const ownerStats = ownerArtifacts.find((a) => a.artifactType === "stats");
    expect(ownerStats?.data.shelves).toBe(2);

    // Stranger and Admin are both denied ratings/history/stats/private shelf/secretBook.
    for (const cookie of [strangerCookie, adminCookie]) {
      const fullRes = await app.inject({
        method: "GET",
        url: "/api/v1/u/priv_owner/full",
        headers: { cookie, origin: ORIGIN },
      });
      expect(fullRes.statusCode).toBe(200);
      const arts = fullRes.json().data.artifacts as Array<{
        artifactType: string;
        data: Record<string, unknown>;
      }>;
      const fiveStar = arts.find((a) => a.artifactType === "recent-five-star");
      expect(fiveStar?.data.items).toEqual([]);
      const reading = arts.find((a) => a.artifactType === "currently-reading");
      expect(reading?.data.items).toEqual([]);
      const favs = arts.find((a) => a.artifactType === "favorites");
      const favIds = (favs?.data.items as Array<{ subjectId: string }>).map(
        (i) => i.subjectId,
      );
      expect(favIds).toEqual([sharedBookId]);
      const shelfPreviews = arts.filter(
        (a) => a.artifactType === "shelf-preview",
      );
      expect(shelfPreviews.some((s) => s.data.restricted === true)).toBe(true);
      expect(
        shelfPreviews.some(
          (s) =>
            s.data.restricted !== true &&
            (s.data.shelf as { id?: string } | null)?.id === publicShelfId,
        ),
      ).toBe(true);
      const statsArt = arts.find((a) => a.artifactType === "stats");
      expect(statsArt?.data).toBeNull();
    }
  });

  it("allows club members when audience is 'members' and shares aggregate stats without leaking individual records", async () => {
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/privacy",
      headers: jsonHeaders(ownerCookie),
      payload: {
        profileVisibility: "followers",
        statsVisibility: "app",
        ratingsVisibility: "followers",
        historyVisibility: "private",
      },
    });

    const strangerProfile = await app.inject({
      method: "GET",
      url: "/api/v1/u/priv_owner/full",
      headers: { cookie: strangerCookie, origin: ORIGIN },
    });
    expect(strangerProfile.statusCode).toBe(404);

    const memberFull = await app.inject({
      method: "GET",
      url: "/api/v1/u/priv_owner/full",
      headers: { cookie: memberCookie, origin: ORIGIN },
    });
    expect(memberFull.statusCode).toBe(200);
    const arts = memberFull.json().data.artifacts as Array<{
      artifactType: string;
      data: Record<string, unknown>;
    }>;
    const fiveStar = arts.find((a) => a.artifactType === "recent-five-star");
    const fiveStarIds = (
      fiveStar?.data.items as Array<{ subjectId: string }>
    ).map((i) => i.subjectId);
    expect(fiveStarIds).toEqual([sharedBookId]);
    const reading = arts.find((a) => a.artifactType === "currently-reading");
    expect(reading?.data.items).toEqual([]);

    const memberStats = await app.inject({
      method: "GET",
      url: `/api/v1/users/${ownerId}/stats?from=2000-01-01&to=2100-12-31`,
      headers: { cookie: memberCookie, origin: ORIGIN },
    });
    expect(memberStats.statusCode).toBe(200);
    expect(memberStats.json().data.rating.count).toBe(2);
    const highlightIds = (
      memberStats.json().data.highlights as Array<{ subjectId: string }>
    ).map((h) => h.subjectId);
    expect(highlightIds).toEqual([sharedBookId]);

    // Revoke member's library access to sharedBookId -> immediately disappears from member's profile/stats.
    await ctx.libraryMembership.remove(memberId, "book", sharedBookId);
    const memberAfterRevoke = await app.inject({
      method: "GET",
      url: "/api/v1/u/priv_owner/full",
      headers: { cookie: memberCookie, origin: ORIGIN },
    });
    const artsAfter = memberAfterRevoke.json().data.artifacts as Array<{
      artifactType: string;
      data: Record<string, unknown>;
    }>;
    const favsAfter = artsAfter.find((a) => a.artifactType === "favorites");
    expect(favsAfter?.data.items).toEqual([]);
  });

  it("blocks all non-owner profile and stats access when owner account is disabled", async () => {
    await app.inject({
      method: "PATCH",
      url: "/api/v1/settings/privacy",
      headers: jsonHeaders(ownerCookie),
      payload: { profileVisibility: "app", statsVisibility: "app" },
    });

    await app.inject({
      method: "POST",
      url: `/api/v1/users/${ownerId}/disable`,
      headers: jsonHeaders(adminCookie),
      payload: { disabled: true },
    });

    const strangerFull = await app.inject({
      method: "GET",
      url: "/api/v1/u/priv_owner/full",
      headers: { cookie: strangerCookie, origin: ORIGIN },
    });
    expect(strangerFull.statusCode).toBe(404);

    const strangerStats = await app.inject({
      method: "GET",
      url: `/api/v1/users/${ownerId}/stats`,
      headers: { cookie: strangerCookie, origin: ORIGIN },
    });
    expect(strangerStats.statusCode).toBe(404);

    await app.inject({
      method: "POST",
      url: `/api/v1/users/${ownerId}/disable`,
      headers: jsonHeaders(adminCookie),
      payload: { disabled: false },
    });
  });
});
