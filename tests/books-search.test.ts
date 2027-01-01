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
import { createAccessibleBookRepresentation } from "./helpers/book-representation.js";

const DATABASE_URL = testDatabaseUrl();

describe("Books search", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let cookieA = "";
  let cookieB = "";
  let bookAlphaId = "";
  let bookAlphaSlug = "";
  let bookBetaId = "";
  let seriesId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-books-search-"),
    );

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;
    pool = built.pool;

    async function setupUser(email: string, username: string) {
      const userId = generateId();
      await db.delete(schema.users).where(eq(schema.users.email, email));
      await db.insert(schema.users).values({
        id: userId,
        email,
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "7004",
        profileHandle: username,
        displayName: username,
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
        payload: { email, password: "password123" },
      });
      return login.headers["set-cookie"]?.toString() ?? "";
    }

    cookieA = await setupUser("search-a@test.local", "searcha");
    cookieB = await setupUser("search-b@test.local", "searchb");

    const createAlpha = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: cookieA,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        title: "Alpha Searchable Novel",
        authors: ["Alice Author"],
        genres: ["Mystery"],
      },
    });
    bookAlphaId = createAlpha.json().data.id;
    bookAlphaSlug = createAlpha.json().data.slug;

    const createBeta = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: cookieA,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        title: "Beta Different Book",
        authors: ["Bob Writer"],
        genres: ["Romance"],
      },
    });
    bookBetaId = createBeta.json().data.id;

    const storageId = generateId();
    await db.insert(schema.storageLocations).values({
      id: storageId,
      name: "Books Search Storage",
      kind: "managed",
      rootPath: process.env.STORAGE_ROOT!,
    });
    const progressRepresentationId = await createAccessibleBookRepresentation(
      db,
      bookAlphaId,
      storageId,
      "alpha.epub",
    );
    await createAccessibleBookRepresentation(
      db,
      bookBetaId,
      storageId,
      "beta.epub",
    );

    seriesId = generateId();
    await db.insert(schema.bookSeries).values({
      id: seriesId,
      name: "Search Series",
    });
    await db.insert(schema.bookSeriesMembers).values({
      id: generateId(),
      seriesId,
      bookId: bookAlphaId,
      position: 1,
    });

    await app.inject({
      method: "PUT",
      url: `/api/v1/books/${bookAlphaSlug}/favorite`,
      headers: {
        cookie: cookieA,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { favorite: true },
    });
    const progressResponse = await app.inject({
      method: "PUT",
      url: `/api/v1/books/${bookAlphaSlug}/progress`,
      headers: {
        cookie: cookieA,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        representationId: progressRepresentationId,
        locator: { type: "epub-cfi", progression: 0.5 },
      },
    });
    expect(progressResponse.statusCode).toBe(200);
  }, 60000);

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("library-scoped search via GET /books?q=", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/books?q=Alpha",
      headers: { cookie: cookieA },
    });
    expect(res.statusCode).toBe(200);
    const ids = res.json().data.map((b: { id: string }) => b.id);
    expect(ids).toContain(bookAlphaId);
    expect(ids).not.toContain(bookBetaId);
  });

  it("user B cannot see user A books in search", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/books?q=Alpha",
      headers: { cookie: cookieB },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toHaveLength(0);
  });

  it("global search finds indexed book", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/search?q=Alpha&types=book",
      headers: { cookie: cookieA },
    });
    expect(res.statusCode).toBe(200);
    expect(
      res.json().data.some((r: { id: string }) => r.id === bookAlphaId),
    ).toBe(true);
  });

  it("filters by author and genre", async () => {
    const byAuthor = await app.inject({
      method: "GET",
      url: "/api/v1/books?author=Alice",
      headers: { cookie: cookieA },
    });
    expect(
      byAuthor.json().data.some((b: { id: string }) => b.id === bookAlphaId),
    ).toBe(true);

    const byGenre = await app.inject({
      method: "GET",
      url: "/api/v1/books?genre=Romance",
      headers: { cookie: cookieA },
    });
    expect(
      byGenre.json().data.some((b: { id: string }) => b.id === bookBetaId),
    ).toBe(true);
  });

  it("filters by series and favorite", async () => {
    const bySeries = await app.inject({
      method: "GET",
      url: `/api/v1/books?series=${seriesId}`,
      headers: { cookie: cookieA },
    });
    expect(bySeries.json().data).toHaveLength(1);
    expect(bySeries.json().data[0].id).toBe(bookAlphaId);

    const favorites = await app.inject({
      method: "GET",
      url: "/api/v1/books?favorite=true",
      headers: { cookie: cookieA },
    });
    expect(
      favorites.json().data.every((b: { favorite: boolean }) => b.favorite),
    ).toBe(true);
  });

  it("continue view returns in-progress books", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/books?view=continue",
      headers: { cookie: cookieA },
    });
    expect(
      res.json().data.some((b: { id: string }) => b.id === bookAlphaId),
    ).toBe(true);
  });

  it("sort and pagination", async () => {
    const sorted = await app.inject({
      method: "GET",
      url: "/api/v1/books?sort=title&order=asc&limit=1",
      headers: { cookie: cookieA },
    });
    expect(sorted.statusCode).toBe(200);
    expect(sorted.json().data).toHaveLength(1);
    expect(sorted.json().page.nextCursor).toBeTruthy();

    const page2 = await app.inject({
      method: "GET",
      url: `/api/v1/books?sort=title&order=asc&limit=1&cursor=${sorted.json().page.nextCursor}`,
      headers: { cookie: cookieA },
    });
    expect(page2.json().data).toHaveLength(1);
    expect(page2.json().data[0].id).not.toBe(sorted.json().data[0].id);
  });

  it("delete removes book from search index", async () => {
    const temp = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: cookieA,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Temporary Delete Me" },
    });
    const tempId = temp.json().data.id;
    const tempSlug = temp.json().data.slug;

    await app.inject({
      method: "DELETE",
      url: `/api/v1/books/${tempSlug}`,
      headers: { cookie: cookieA, origin: "http://localhost:5173" },
    });

    const search = await app.inject({
      method: "GET",
      url: "/api/v1/search?q=Temporary+Delete+Me&types=book",
      headers: { cookie: cookieA },
    });
    expect(
      search.json().data.some((r: { id: string }) => r.id === tempId),
    ).toBe(false);
  });

  it("searches catalog and personal tags without leaking other users' labels", async () => {
    const save = (cookie: string, tags: string[]) =>
      app.inject({
        method: "PUT",
        url: "/api/v1/search/tags",
        headers: { cookie },
        payload: { type: "book", id: bookAlphaId, tags },
      });
    const search = async (cookie: string, q: string, route = "search") => {
      const result = await app.inject({
        method: "GET",
        url: "/api/v1/" + route + "?q=" + encodeURIComponent(q),
        headers: { cookie },
      });
      expect(result.statusCode, result.body).toBe(200);
      return result.json().data;
    };
    await pool.query(
      "INSERT INTO book_tags(id,book_id,name) VALUES($1,$2,$3)",
      [generateId(), bookAlphaId, "Cozy Mystery"],
    );
    expect((await save(cookieB, ["Hidden"])).statusCode).toBe(404);
    const saved = await save(cookieA, [
      " Road Trip ",
      "road trip",
      "100%_ready",
    ]);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().data.tags).toEqual(["road trip", "100%_ready"]);
    for (const q of [
      "#ROAD tr",
      "tag:road trip",
      "Road Trip",
      "#%_",
      "#Cozy Mys",
    ]) {
      expect(await search(cookieA, q)).toMatchObject([
        {
          id: bookAlphaId,
          personalTags: ["road trip", "100%_ready"],
          catalogTags: ["Cozy Mystery"],
        },
      ]);
      expect(await search(cookieB, q)).toEqual([]);
    }
    expect(await search(cookieA, "#road, #cozy")).toHaveLength(1);
    expect(await search(cookieA, "#road, #missing")).toEqual([]);
    expect(await search(cookieA, "road", "search/tags")).toEqual([
      { name: "road trip", count: 1 },
    ]);
    expect(await search(cookieB, "road", "search/tags")).toEqual([]);
    const detail = await app.inject({
      method: "GET",
      url: "/api/v1/search/tags?type=book&id=" + bookAlphaId,
      headers: { cookie: cookieA },
    });
    expect(detail.json().data.personalTags).toEqual([
      "road trip",
      "100%_ready",
    ]);
    expect(await search(cookieA, "#Alpha")).toHaveLength(0);
    expect(await search(cookieA, "#Road", "books")).toMatchObject([
      { id: bookAlphaId },
    ]);
    const patch = (cookie: string, payload: Record<string, unknown>) =>
      app.inject({
        method: "PATCH",
        url: "/api/v1/search/tags",
        headers: { cookie },
        payload,
      });
    const book = { type: "book", id: bookAlphaId };
    const staleHeaders = {
      cookie: cookieA,
      "x-feylore-expected-user-id": generateId(),
    };
    for (const url of ["/api/v1/search?q=road", "/api/v1/search/tags?q=road"]) {
      expect(
        (await app.inject({ method: "GET", url, headers: staleHeaders }))
          .statusCode,
      ).toBe(409);
    }
    const stale = await app.inject({
      method: "PATCH",
      url: "/api/v1/search/tags",
      headers: staleHeaders,
      payload: { action: "delete", name: "road trip" },
    });
    expect(stale.statusCode).toBe(409);
    expect(await search(cookieA, "#road")).toHaveLength(1);
    expect(
      (
        await patch(cookieA, {
          action: "add",
          name: "Holiday",
          items: [book, { ...book, id: "absent" }],
        })
      ).statusCode,
    ).toBe(404);
    expect(await search(cookieA, "#Holiday")).toEqual([]);
    expect(
      (
        await patch(cookieA, {
          action: "add",
          name: "Holiday",
          items: [book, book],
        })
      ).json().data,
    ).toEqual({ changed: 1 });
    expect(
      (await patch(cookieB, { action: "delete", name: "Holiday" })).json().data,
    ).toEqual({ changed: 0 });
    expect(
      (
        await patch(cookieB, {
          action: "remove",
          name: "Holiday",
          items: [book],
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await patch(cookieA, {
          action: "rename",
          name: "HOLIDAY",
          replacement: "road trip",
        })
      ).json().data,
    ).toEqual({ changed: 1 });
    expect(await search(cookieA, "#Holiday")).toEqual([]);
    expect((await search(cookieA, "#road"))[0].personalTags).toEqual([
      "road trip",
      "100%_ready",
    ]);
    expect(
      (await patch(cookieA, { action: "delete", name: "road trip" })).json()
        .data,
    ).toEqual({ changed: 1 });
    expect(
      (
        await patch(cookieA, {
          action: "remove",
          name: "100%_ready",
          items: [book],
        })
      ).json().data,
    ).toEqual({ changed: 1 });
    expect(
      (
        await patch(cookieA, {
          action: "rename",
          name: "Cozy Mystery",
          replacement: "No",
        })
      ).json().data,
    ).toEqual({ changed: 0 });
    expect((await save(cookieA, [" "])).statusCode).toBeGreaterThanOrEqual(400);
    expect((await save(cookieA, [])).statusCode).toBe(200);
    expect(await search(cookieA, "#road")).toEqual([]);
    expect(await search(cookieA, "#Cozy")).toHaveLength(1);
    expect((await save(cookieA, ["#", "fferent"])).statusCode).toBe(200);
    expect(await search(cookieA, "##, #fferent")).toMatchObject([
      { id: bookAlphaId },
    ]);
    expect(
      (await search(cookieA, "fferent", "books"))
        .map((row: { id: string }) => row.id)
        .sort(),
    ).toEqual([bookAlphaId, bookBetaId].sort());
    await pool.query(
      "INSERT INTO physical_holdings(id,user_id,work_id) SELECT $1,id,$2 FROM users WHERE email='search-b@test.local'",
      [generateId(), bookAlphaId],
    );
    expect((await save(cookieB, ["My print copy"])).statusCode).toBe(200);
    expect(await search(cookieB, "#print")).toMatchObject([
      { id: bookAlphaId },
    ]);
    expect(await search(cookieA, "#print")).toEqual([]);
    const { tagQuery, tagLabels } = await import("../src/shared/tag-query.js");
    const literal = ["Mystery, Crime", "#literal", "path\\,comma"];
    expect(tagLabels(tagQuery(literal))).toEqual(literal);
    await pool.query(
      "INSERT INTO book_tags(id,book_id,name) VALUES ($1,$2,$3),($4,$5,'Mystery'),($6,$5,'Crime')",
      [
        generateId(),
        bookAlphaId,
        literal[0],
        generateId(),
        bookBetaId,
        generateId(),
      ],
    );
    expect(await search(cookieA, tagQuery(["Mystery, Crime"]))).toMatchObject([
      { id: bookAlphaId },
    ]);
    expect(await search(cookieA, "#Mystery, #Crime")).toHaveLength(2);
  });
});
