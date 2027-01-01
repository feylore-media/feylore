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

describe("Club overview API", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: ReturnType<typeof createPool>;
  let ownerCookie = "";
  let bookClubId = "";
  let videoClubId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-club-overview-"),
    );

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;

    const userId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "overview-owner@test.local"));
    await db.insert(schema.users).values({
      id: userId,
      email: "overview-owner@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2022",
      profileHandle: "overviewowner",
      displayName: "Overview Owner",
      passwordHash: await hash("password123"),
    });
    await db.insert(schema.userPreferences).values({ userId });
    const role = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.MEMBER),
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
      payload: { email: "overview-owner@test.local", password: "password123" },
    });
    ownerCookie = login.headers["set-cookie"]?.toString() ?? "";

    const bookClub = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Overview Book Club",
        visibility: "private",
        context: "book",
      },
    });
    bookClubId = bookClub.json().data.id;

    const videoClub = await app.inject({
      method: "POST",
      url: "/api/v1/clubs",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Overview Video Club",
        visibility: "private",
        context: "video",
      },
    });
    videoClubId = videoClub.json().data.id;
  });

  afterAll(async () => {
    await pool.end();
  });

  it("returns aggregated overview for a book club", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/clubs/${bookClubId}/overview`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
      },
    });

    expect(res.statusCode).toBe(200);
    const overview = res.json().data;
    expect(overview).toMatchObject({
      work: null,
      activePoll: null,
      viewerProgress: null,
    });
    expect(overview.checkIn).toBeDefined();
    expect(Array.isArray(overview.discussionAnchors)).toBe(true);
    expect(Array.isArray(overview.quotes)).toBe(true);
  });

  it("omits quotes for non-book clubs", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/clubs/${videoClubId}/overview`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
      },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json().data.quotes).toEqual([]);
  });
  it("scopes campaign sections, assignments, movement and visibility to Club and library", async () => {
    const headers = { cookie: ownerCookie, origin: "http://localhost:5173" };
    const db = createDb(pool);
    const owner = await db.query.users.findFirst({
      where: eq(schema.users.email, "overview-owner@test.local"),
    });
    const userId = owner!.id;
    const ids = ["gm0001", "gm0002", "gm0003"];
    await db
      .insert(schema.books)
      .values(
        ids.map((id) => ({ id, title: id, slug: id, slugStatus: "canonical" })),
      );
    await db
      .insert(schema.libraryMemberships)
      .values(
        ids
          .slice(0, 2)
          .map((targetId) => ({ userId, targetId, targetType: "book" })),
      );
    async function create(name: string) {
      const r = await app.inject({
        method: "POST",
        url: "/api/v1/clubs",
        headers,
        payload: { name, context: "ttrpg", visibility: "private" },
      });
      expect(r.statusCode, r.body).toBe(201);
      return "/api/v1/clubs/" + r.json().data.id + "/resources";
    }
    const first = await create("Forest"),
      second = await create("Castle");
    const put = (
      url: string,
      book: string,
      action = "assign",
      more: Record<string, string> = { section: "Maps" },
    ) =>
      app.inject({
        method: "PUT",
        url: url + "/" + book,
        headers,
        payload: { action, ...more },
      });
    async function list(url: string) {
      const response = await app.inject({ method: "GET", url, headers });
      expect(response.statusCode, response.body).toBe(200);
      return response
        .json()
        .data.items.map((i: { bookId: string }) => i.bookId);
    }
    expect((await put(first, ids[2])).statusCode).toBe(404);
    expect(
      (await put("/api/v1/clubs/" + bookClubId + "/resources", ids[0]))
        .statusCode,
    ).toBe(403);
    for (const id of ids.slice(0, 2))
      expect((await put(first, id)).statusCode).toBe(200);
    await put(second, ids[0]);
    expect(await list(first)).toEqual(ids.slice(0, 2));
    await put(first, ids[1], "move", { direction: "up" });
    expect(await list(first)).toEqual([ids[1], ids[0]]);
    await put(first, ids[0], "assign", { section: "Adventure" });
    expect(await list(first)).toEqual(ids.slice(0, 2));
    expect(await list(first + "?q=AdVen")).toEqual([ids[0]]);
    expect(await list(first + "?q=GM0002")).toEqual([ids[1]]);
    expect(await list(first + "?q=%25")).toEqual([]);
    await put(first, ids[0], "remove", {});
    expect(await list(first)).toEqual([ids[1]]);
    expect(await list(second)).toEqual([ids[0]]);
    await db
      .delete(schema.libraryMemberships)
      .where(eq(schema.libraryMemberships.targetId, ids[1]));
    expect(await list(first)).toEqual([]);
    expect((await app.inject({ method: "GET", url: first })).statusCode).toBe(
      401,
    );
  });
});
