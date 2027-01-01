import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { InjectOptions } from "fastify";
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

describe("Shelves Maturity Acceptance", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let database: ReturnType<typeof createDb>;
  let storageRoot = "";
  let ownerCookie = "";
  let otherCookie = "";
  let ownerId = "";
  let otherId = "";

  async function injectAs(
    cookie: string,
    opts: Omit<InjectOptions, "headers"> & { headers?: Record<string, string> },
  ) {
    return app.inject({
      ...opts,
      headers: {
        cookie,
        "x-forwarded-for": "192.0.2.211",
        ...(opts.headers ?? {}),
      },
    });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-shelves-maturity-"),
    );
    process.env.STORAGE_ROOT = storageRoot;

    pool = createPool(DATABASE_URL);
    database = createDb(pool);
    await migrate(database, { migrationsFolder: "./drizzle" });
    await seed(database);
    await pool.end();

    const built = await buildApp({ rateLimitMax: 10_000 });
    app = built.app;
    pool = built.pool;
    database = createDb(pool);

    async function setupUser(email: string, username: string) {
      const userId = generateId();
      await database.delete(schema.users).where(eq(schema.users.email, email));
      await database.insert(schema.users).values({
        id: userId,
        email,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "7024",
        profileHandle: username,
        displayName: username,
        passwordHash: await hash("password123"),
      });
      await database.insert(schema.userPreferences).values({ userId });
      const role = await database.query.roles.findFirst({
        where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
      });
      if (role) {
        await database
          .insert(schema.userRoles)
          .values({ userId, roleId: role.id })
          .onConflictDoNothing();
      }
      const login = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { "x-forwarded-for": "192.0.2.211" },
        payload: { email, password: "password123" },
      });
      expect(login.statusCode).toBe(200);
      return {
        userId,
        cookie: login.headers["set-cookie"]!.toString().split(";")[0]!,
      };
    }

    const owner = await setupUser(
      "shelf-maturity-owner@example.com",
      "shelf_mat_owner",
    );
    ownerId = owner.userId;
    ownerCookie = owner.cookie;

    const other = await setupUser(
      "shelf-maturity-other@example.com",
      "shelf_mat_other",
    );
    otherId = other.userId;
    otherCookie = other.cookie;
  });

  afterAll(async () => {
    await app.close();
    if (storageRoot) {
      await fs.rm(storageRoot, { recursive: true, force: true });
    }
  });

  it("verifies the 9-step Unified Shelf Lifecycle without separate Manual/Smart shelf types", async () => {
    const book1 = generateId().replaceAll("-", "").slice(-6);
    const book2 = generateId().replaceAll("-", "").slice(-6);
    const book3 = generateId().replaceAll("-", "").slice(-6);
    await database.insert(schema.books).values([
      {
        id: book1,
        slug: `uni-b1-${book1}`,
        title: "Unified Manual Book",
        slugStatus: "canonical",
      },
      {
        id: book2,
        slug: `uni-b2-${book2}`,
        title: "Unified Rule Book",
        slugStatus: "canonical",
      },
      {
        id: book3,
        slug: `uni-b3-${book3}`,
        title: "Unified Excluded Book",
        slugStatus: "canonical",
      },
    ]);
    await database.insert(schema.libraryMemberships).values([
      { userId: ownerId, targetType: "book", targetId: book1 },
      { userId: ownerId, targetType: "book", targetId: book2 },
      { userId: ownerId, targetType: "book", targetId: book3 },
    ]);
    await database.insert(schema.userFavorites).values([
      { userId: ownerId, subjectType: "book", subjectId: book1 },
      { userId: ownerId, subjectType: "book", subjectId: book2 },
      { userId: ownerId, subjectType: "book", subjectId: book3 },
    ]);

    // 1. Create a Shelf without rules
    const createRes = await injectAs(ownerCookie, {
      method: "POST",
      url: "/api/v1/shelves",
      payload: { name: "Unified Lifecycle Shelf", scope: "books" },
    });
    expect(createRes.statusCode).toBe(200);
    const shelfId = createRes.json().data.id as string;

    // 2. Manually add media
    const addRes = await injectAs(ownerCookie, {
      method: "POST",
      url: `/api/v1/shelves/${shelfId}/items`,
      payload: { subjectType: "book", subjectId: book1 },
    });
    expect(addRes.statusCode).toBe(201);

    // 3. Add membership rules later (favorites)
    const addRuleRes = await injectAs(ownerCookie, {
      method: "PATCH",
      url: `/api/v1/shelves/${shelfId}`,
      payload: {
        membershipExpression: {
          type: "rule",
          field: "favorite",
          operator: "eq",
          value: true,
        },
      },
    });
    expect(addRuleRes.statusCode).toBe(200);

    // 4. See manual and automatic membership together without duplicates
    const detailWithRules = await injectAs(ownerCookie, {
      method: "GET",
      url: `/api/v1/shelves/${shelfId}?limit=50`,
    });
    expect(detailWithRules.statusCode).toBe(200);
    const items = detailWithRules.json().data.items as Array<{
      subjectId: string;
      membershipSources: string[];
    }>;
    const b1Item = items.find((i) => i.subjectId === book1);
    expect(b1Item?.membershipSources).toEqual(
      expect.arrayContaining(["manual", "rule"]),
    );
    expect(items.filter((i) => i.subjectId === book1)).toHaveLength(1);
    expect(items.some((i) => i.subjectId === book2)).toBe(true);
    expect(items.some((i) => i.subjectId === book3)).toBe(true);

    // 5. Exclude an automatically included item
    const excludeRes = await injectAs(ownerCookie, {
      method: "POST",
      url: `/api/v1/shelves/${shelfId}/items/bulk`,
      payload: {
        action: "exclude",
        items: [{ subjectType: "book", subjectId: book3 }],
      },
    });
    expect(excludeRes.statusCode).toBe(200);

    // Attach an Order to verify retention
    const orderRes = await injectAs(ownerCookie, {
      method: "POST",
      url: "/api/v1/orders",
      payload: {
        name: "Retained Order",
        shelfId,
        entries: [{ title: "Unified Manual Book", domain: "book" }],
      },
    });
    expect(orderRes.statusCode).toBe(201);

    // 6. Remove rules
    const removeRuleRes = await injectAs(ownerCookie, {
      method: "PATCH",
      url: `/api/v1/shelves/${shelfId}`,
      payload: { membershipExpression: null },
    });
    expect(removeRuleRes.statusCode).toBe(200);

    // 7. Retain manual items and Orders while rule-only items disappear
    const afterRemove = await injectAs(ownerCookie, {
      method: "GET",
      url: `/api/v1/shelves/${shelfId}?limit=50`,
    });
    expect(afterRemove.statusCode).toBe(200);
    const afterIds = (
      afterRemove.json().data.items as Array<{ subjectId: string }>
    ).map((i) => i.subjectId);
    expect(afterIds).toContain(book1);
    expect(afterIds).not.toContain(book2);
    expect(afterIds).not.toContain(book3);

    const ordersList = await injectAs(ownerCookie, {
      method: "GET",
      url: `/api/v1/orders?shelfId=${shelfId}`,
    });
    expect(ordersList.statusCode).toBe(200);
    expect(ordersList.json().data).toHaveLength(1);

    // 8 & 9. Save library views using both modes and edit both through unified editor
    const dynamicSaved = await injectAs(ownerCookie, {
      method: "POST",
      url: "/api/v1/shelves/from-view",
      payload: {
        name: "Saved Dynamic View",
        scope: "books",
        mode: "dynamic",
        expression: {
          type: "rule",
          field: "favorite",
          operator: "eq",
          value: true,
        },
        sortLevels: [],
      },
    });
    expect(dynamicSaved.statusCode).toBe(201);
    const snapshotSaved = await injectAs(ownerCookie, {
      method: "POST",
      url: "/api/v1/shelves/from-view",
      payload: {
        name: "Saved Snapshot View",
        scope: "books",
        mode: "snapshot",
        expression: {
          type: "rule",
          field: "favorite",
          operator: "eq",
          value: true,
        },
        sortLevels: [],
      },
    });
    expect(snapshotSaved.statusCode).toBe(201);

    expect(
      (
        await injectAs(ownerCookie, {
          method: "PATCH",
          url: `/api/v1/shelves/${dynamicSaved.json().data.id}`,
          payload: { membershipExpression: null },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await injectAs(ownerCookie, {
          method: "PATCH",
          url: `/api/v1/shelves/${snapshotSaved.json().data.id}`,
          payload: {
            membershipExpression: {
              type: "rule",
              field: "favorite",
              operator: "eq",
              value: true,
            },
          },
        })
      ).statusCode,
    ).toBe(200);
  });

  it("fixes People-consolidation Movie/TV creator rules, Comics/Audiobooks resolution, and Podcasts standalone access", async () => {
    const personId = generateId().replaceAll("-", "").slice(-6);
    const movieId = generateId().replaceAll("-", "").slice(-6);
    const comicId = generateId().replaceAll("-", "").slice(-6);
    const audiobookId = generateId().replaceAll("-", "").slice(-6);
    const podcastId = generateId().replaceAll("-", "").slice(-6);

    await database.insert(schema.people).values({
      id: personId,
      slug: `dir-${personId}`,
      name: "Greta Director",
      sortName: "Director, Greta",
    });
    await database.insert(schema.movies).values({
      id: movieId,
      slug: `mov-${movieId}`,
      slugStatus: "canonical",
      title: "Canonical Person Movie",
      runtimeSeconds: 5400,
      originalLanguage: "en",
    });
    await database.insert(schema.personCredits).values({
      id: generateId(),
      peopleId: personId,
      targetType: "movie",
      targetId: movieId,
      role: "director",
    });
    await database.insert(schema.comics).values({
      id: comicId,
      slug: `com-${comicId}`,
      title: "Physical Comic Issue",
      sortTitle: "Physical Comic Issue",
    });
    await database.insert(schema.audiobooks).values({
      id: audiobookId,
      slug: `ab-${audiobookId}`,
      slugStatus: "canonical",
      title: "Physical Audiobook",
    });
    await database.insert(schema.podcastShows).values({
      id: podcastId,
      slug: `pod-${podcastId}`,
      slugStatus: "canonical",
      title: "Standalone Podcast",
      isPrivate: false,
    });

    await database.insert(schema.libraryMemberships).values([
      { userId: ownerId, targetType: "movie", targetId: movieId },
      { userId: ownerId, targetType: "podcast", targetId: podcastId },
    ]);
    await database.insert(schema.physicalHoldings).values([
      { id: generateId(), userId: ownerId, workType: "comic", workId: comicId },
      {
        id: generateId(),
        userId: ownerId,
        workType: "audiobook",
        workId: audiobookId,
      },
    ]);

    // Movie creator + personId + durationSeconds + language smart rules
    const movieShelf = await injectAs(ownerCookie, {
      method: "POST",
      url: "/api/v1/shelves",
      payload: {
        name: "Movie Person Rule",
        scope: "movies",
        membershipExpression: {
          type: "group",
          operator: "and",
          children: [
            {
              type: "rule",
              field: "creator",
              operator: "contains",
              value: "Greta",
            },
            {
              type: "rule",
              field: "personId",
              operator: "eq",
              value: personId,
            },
            {
              type: "rule",
              field: "durationSeconds",
              operator: "gte",
              value: 3600,
            },
            { type: "rule", field: "language", operator: "eq", value: "en" },
          ],
        },
      },
    });
    expect(movieShelf.statusCode).toBe(200);
    const movieDetail = await injectAs(ownerCookie, {
      method: "GET",
      url: `/api/v1/shelves/${movieShelf.json().data.id}?limit=20`,
    });
    expect(movieDetail.statusCode).toBe(200);
    expect(
      movieDetail
        .json()
        .data.items.map((i: { subjectId: string }) => i.subjectId),
    ).toEqual([movieId]);

    // Physical Comic + Audiobook + Standalone Podcast in a global shelf
    const globalShelf = await injectAs(ownerCookie, {
      method: "POST",
      url: "/api/v1/shelves",
      payload: { name: "Mixed Domains Shelf", scope: "global" },
    });
    const globalId = globalShelf.json().data.id as string;
    const bulkRes = await injectAs(ownerCookie, {
      method: "POST",
      url: `/api/v1/shelves/${globalId}/items/bulk`,
      payload: {
        action: "add",
        items: [
          { subjectType: "comic", subjectId: comicId },
          { subjectType: "audiobook", subjectId: audiobookId },
          { subjectType: "podcast", subjectId: podcastId },
        ],
      },
    });
    expect(bulkRes.statusCode).toBe(200);
    const globalDetail = await injectAs(ownerCookie, {
      method: "GET",
      url: `/api/v1/shelves/${globalId}?limit=20`,
    });
    expect(globalDetail.statusCode).toBe(200);
    const resolvedItems = globalDetail.json().data.items as Array<{
      subjectType: string;
      work: { title: string; href?: string; slug?: string } | null;
    }>;
    expect(
      resolvedItems.find((i) => i.subjectType === "comic")?.work?.href,
    ).toBe(`/comics/com-${comicId}`);
    expect(
      resolvedItems.find((i) => i.subjectType === "audiobook")?.work?.title,
    ).toBe("Physical Audiobook");
    expect(
      resolvedItems.find((i) => i.subjectType === "podcast")?.work?.title,
    ).toBe("Standalone Podcast");

    // Photos and TTRPG scopes rejected on create
    expect(
      (
        await injectAs(ownerCookie, {
          method: "POST",
          url: "/api/v1/shelves",
          payload: { name: "Invalid Photo Scope", scope: "photos" },
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await injectAs(ownerCookie, {
          method: "POST",
          url: "/api/v1/shelves",
          payload: { name: "Invalid TTRPG Scope", scope: "ttrpg" },
        })
      ).statusCode,
    ).toBe(422);
  });

  it("supports narrowly scoped V1 Live Mirroring with live resolution, revocation, deletion safety, and convert-to-clone", async () => {
    const bookA = generateId().replaceAll("-", "").slice(-6);
    const bookB = generateId().replaceAll("-", "").slice(-6);
    await database.insert(schema.books).values([
      {
        id: bookA,
        slug: `mir-a-${bookA}`,
        title: "Mirror Book A",
        slugStatus: "canonical",
      },
      {
        id: bookB,
        slug: `mir-b-${bookB}`,
        title: "Mirror Book B",
        slugStatus: "canonical",
      },
    ]);
    await database.insert(schema.libraryMemberships).values([
      { userId: ownerId, targetType: "book", targetId: bookA },
      { userId: otherId, targetType: "book", targetId: bookA },
      { userId: otherId, targetType: "book", targetId: bookB },
    ]);

    const sourceRes = await injectAs(ownerCookie, {
      method: "POST",
      url: "/api/v1/shelves",
      payload: {
        name: "Canonical Shared Source",
        scope: "books",
        visibility: "shared",
      },
    });
    const sourceId = sourceRes.json().data.id as string;
    await injectAs(ownerCookie, {
      method: "POST",
      url: `/api/v1/shelves/${sourceId}/items`,
      payload: { subjectType: "book", subjectId: bookA },
    });

    // Other user creates a Live Mirror
    const mirrorRes = await injectAs(otherCookie, {
      method: "POST",
      url: `/api/v1/shelves/${sourceId}/mirror`,
      payload: { name: "My Live Mirror" },
    });
    expect(mirrorRes.statusCode).toBe(201);
    const mirrorId = mirrorRes.json().data.id as string;

    // Mirror resolves live and allows local name override, but rejects item/rule/child edits
    const mirrorDetail1 = await injectAs(otherCookie, {
      method: "GET",
      url: `/api/v1/shelves/${mirrorId}?limit=20`,
    });
    expect(mirrorDetail1.statusCode).toBe(200);
    expect(mirrorDetail1.json().data.shelf.mirror).toMatchObject({
      sourceShelfId: sourceId,
      sourceAvailable: true,
      sourceName: "Canonical Shared Source",
    });
    expect(
      mirrorDetail1
        .json()
        .data.items.map((i: { subjectId: string }) => i.subjectId),
    ).toEqual([bookA]);

    expect(
      (
        await injectAs(otherCookie, {
          method: "POST",
          url: `/api/v1/shelves/${mirrorId}/items`,
          payload: { subjectType: "book", subjectId: bookB },
        })
      ).statusCode,
    ).toBe(422);

    // No mirror-to-mirror chains
    expect(
      (
        await injectAs(otherCookie, {
          method: "POST",
          url: `/api/v1/shelves/${mirrorId}/mirror`,
          payload: {},
        })
      ).statusCode,
    ).toBe(422);

    // Place mirror inside a parent shelf and verify rollup
    const parentRes = await injectAs(otherCookie, {
      method: "POST",
      url: "/api/v1/shelves",
      payload: { name: "Mirror Parent", scope: "books" },
    });
    const parentId = parentRes.json().data.id as string;
    expect(
      (
        await injectAs(otherCookie, {
          method: "POST",
          url: `/api/v1/shelves/${parentId}/children`,
          payload: { childShelfId: mirrorId },
        })
      ).statusCode,
    ).toBe(201);
    const parentDetail = await injectAs(otherCookie, {
      method: "GET",
      url: `/api/v1/shelves/${parentId}?limit=20`,
    });
    expect(
      parentDetail
        .json()
        .data.items.map((i: { subjectId: string }) => i.subjectId),
    ).toContain(bookA);

    // Revoke source access (make source private) -> mirror immediately hides sourceName & items
    await injectAs(ownerCookie, {
      method: "PATCH",
      url: `/api/v1/shelves/${sourceId}`,
      payload: { visibility: "private" },
    });
    const revokedDetail = await injectAs(otherCookie, {
      method: "GET",
      url: `/api/v1/shelves/${mirrorId}?limit=20`,
    });
    expect(revokedDetail.statusCode).toBe(200);
    expect(revokedDetail.json().data.shelf.mirror).toEqual({
      sourceShelfId: null,
      sourceAvailable: false,
      sourceName: null,
    });
    expect(revokedDetail.json().data.items).toEqual([]);

    // Restore source access, then test convert-to-clone
    await injectAs(ownerCookie, {
      method: "PATCH",
      url: `/api/v1/shelves/${sourceId}`,
      payload: { visibility: "shared" },
    });
    const converted = await injectAs(otherCookie, {
      method: "POST",
      url: `/api/v1/shelves/${mirrorId}/mirror/convert-to-clone`,
      payload: { name: "Converted Independent Clone", deleteMirror: true },
    });
    expect(converted.statusCode).toBe(201);
    const cloneId = converted.json().data.id as string;
    const cloneDetail = await injectAs(otherCookie, {
      method: "GET",
      url: `/api/v1/shelves/${cloneId}?limit=20`,
    });
    expect(cloneDetail.statusCode).toBe(200);
    expect(cloneDetail.json().data.shelf.mirror).toBeUndefined();
    expect(
      cloneDetail
        .json()
        .data.items.map((i: { subjectId: string }) => i.subjectId),
    ).toEqual([bookA]);

    // Deleting source shelf leaves any remaining mirror safely unavailable
    const mirror2Res = await injectAs(otherCookie, {
      method: "POST",
      url: `/api/v1/shelves/${sourceId}/mirror`,
      payload: { name: "Orphaned Mirror" },
    });
    const mirror2Id = mirror2Res.json().data.id as string;
    await injectAs(ownerCookie, {
      method: "DELETE",
      url: `/api/v1/shelves/${sourceId}`,
    });
    const afterDeleteDetail = await injectAs(otherCookie, {
      method: "GET",
      url: `/api/v1/shelves/${mirror2Id}?limit=20`,
    });
    expect(afterDeleteDetail.statusCode).toBe(200);
    expect(afterDeleteDetail.json().data.shelf.mirror.sourceAvailable).toBe(
      false,
    );
    expect(afterDeleteDetail.json().data.items).toEqual([]);
  });

  it("supports bounded Order entry pagination, batched Shelf previews, and filtered Shelf directory", async () => {
    const shelfRes = await injectAs(ownerCookie, {
      method: "POST",
      url: "/api/v1/shelves",
      payload: { name: "Directory Filter Target", scope: "books" },
    });
    const shelfId = shelfRes.json().data.id as string;

    const orderRes = await injectAs(ownerCookie, {
      method: "POST",
      url: "/api/v1/orders",
      payload: {
        name: "Large Paged Order",
        shelfId,
        entries: [
          { title: "Entry 1", domain: "book" },
          { title: "Entry 2", domain: "book" },
          { title: "Entry 3", domain: "book" },
        ],
      },
    });
    const orderId = orderRes.json().data.id as string;

    const pagedOrder = await injectAs(ownerCookie, {
      method: "GET",
      url: `/api/v1/orders/${orderId}?offset=1&limit=1`,
    });
    expect(pagedOrder.statusCode).toBe(200);
    expect(pagedOrder.json().data.entries).toHaveLength(1);
    expect(pagedOrder.json().data.entries[0].title).toBe("Entry 2");
    expect(pagedOrder.json().data.page).toEqual({
      totalEntries: 3,
      offset: 1,
      limit: 1,
    });

    const previews = await injectAs(ownerCookie, {
      method: "GET",
      url: "/api/v1/shelves/previews?scope=books&limit=6",
    });
    expect(previews.statusCode).toBe(200);
    expect(Array.isArray(previews.json().data)).toBe(true);

    const directory = await injectAs(ownerCookie, {
      method: "GET",
      url: "/api/v1/shelves?q=Directory%20Filter&ownedOnly=true&limit=20",
    });
    expect(directory.statusCode).toBe(200);
    expect(
      directory.json().data.some((s: { id: string }) => s.id === shelfId),
    ).toBe(true);
    expect(directory.json().page.total).toBeGreaterThanOrEqual(1);
  });
});
