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

describe("Shelves API", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let storageRoot = "";
  let ownerCookie = "";
  let otherCookie = "";
  let editorCookie = "";
  let adminCookie = "";
  let otherId = "";
  let editorId = "";
  let shelfId = "";
  let sharedShelfId = "";
  let collaborativeShelfId = "";
  let booksScopeShelfId = "";
  let bookId = "";
  let movieId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-shelves-"));
    process.env.STORAGE_ROOT = storageRoot;

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;
    pool = built.pool;

    async function setupUser(
      email: string,
      username: string,
      roleName?: string,
    ) {
      const userId = generateId();
      await db.delete(schema.users).where(eq(schema.users.email, email));
      await db.insert(schema.users).values({
        id: userId,
        email,
        username,
        displayName: username,
        passwordHash: await hash("password123"),
      });
      await db.insert(schema.userPreferences).values({ userId });
      if (roleName) {
        const role = await db.query.roles.findFirst({
          where: eq(schema.roles.name, roleName),
        });
        if (role) {
          await db.insert(schema.userRoles).values({ userId, roleId: role.id });
        }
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
      return { userId, cookie: login.headers["set-cookie"]?.toString() ?? "" };
    }

    const owner = await setupUser(
      "shelf-owner@test.local",
      "shelfowner",
      ROLE_NAMES.MEMBER,
    );
    ownerCookie = owner.cookie;

    const other = await setupUser(
      "shelf-other@test.local",
      "shelfother",
      ROLE_NAMES.MEMBER,
    );
    otherId = other.userId;
    otherCookie = other.cookie;

    const editor = await setupUser(
      "shelf-editor@test.local",
      "shelfeditor",
      ROLE_NAMES.MEMBER,
    );
    editorId = editor.userId;
    editorCookie = editor.cookie;

    const admin = await setupUser(
      "shelf-admin@test.local",
      "shelfadmin",
      ROLE_NAMES.ADMIN,
    );
    adminCookie = admin.cookie;

    const createBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shelf Test Book", authors: ["Test Author"] },
    });
    bookId = createBook.json().data.id;

    const createMovie = await app.inject({
      method: "POST",
      url: "/api/v1/movies",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shelf Test Movie" },
    });
    movieId = createMovie.json().data.id;

    const createShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Private Shelf",
        icon: "books",
        scope: "global",
        visibility: "private",
      },
    });
    shelfId = createShelf.json().data.id;

    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${shelfId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });

    const createShared = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Shared Shelf",
        scope: "global",
        visibility: "shared",
      },
    });
    sharedShelfId = createShared.json().data.id;

    const createCollab = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Collaborative Shelf",
        scope: "books",
        visibility: "collaborative",
        editors: [editorId],
        confirmEmptyEditors: false,
      },
    });
    collaborativeShelfId = createCollab.json().data.id;

    const createBooksScope = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Books TBR",
        scope: "books",
        visibility: "private",
      },
    });
    booksScopeShelfId = createBooksScope.json().data.id;
  }, 120000);

  afterAll(async () => {
    if (pool) await pool.end();
    if (storageRoot) await fs.rm(storageRoot, { recursive: true, force: true });
  });

  it("lists shelves with scope filter", async () => {
    const booksList = await app.inject({
      method: "GET",
      url: "/api/v1/shelves?scope=books",
      headers: { cookie: ownerCookie },
    });
    expect(booksList.statusCode).toBe(200);
    const ids = booksList.json().data.map((s: { id: string }) => s.id);
    expect(ids).toContain(booksScopeShelfId);
    expect(ids).toContain(sharedShelfId);

    const moviesList = await app.inject({
      method: "GET",
      url: "/api/v1/shelves?scope=movies",
      headers: { cookie: ownerCookie },
    });
    const movieIds = moviesList.json().data.map((s: { id: string }) => s.id);
    expect(movieIds).not.toContain(booksScopeShelfId);
    expect(movieIds).toContain(sharedShelfId);
  });

  it("private shelf denied to non-owner", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(res.statusCode).toBe(403);
  });

  it("shared shelf visible but not editable by other", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.shelf.visibility).toBe("shared");
    expect(res.json().data.canEdit).toBe(false);

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Hacked" },
    });
    expect(patch.statusCode).toBe(403);
  });

  it("does not expose a shared shelf item outside the viewer's library", async () => {
    const privateBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Admin Private Shelf Item", authors: [] },
    });
    expect(privateBook.statusCode).toBe(201);
    const privateBookId = privateBook.json().data.id as string;
    const added = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${sharedShelfId}/items`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: privateBookId },
    });
    expect(added.statusCode).toBe(201);

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(
      detail
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === privateBookId,
        ),
    ).toBe(false);

    const items = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}/items`,
      headers: { cookie: otherCookie },
    });
    expect(items.statusCode).toBe(200);
    expect(items.json().data).not.toContainEqual(
      expect.objectContaining({ subjectId: privateBookId }),
    );

    const page = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}/items?limit=1`,
      headers: { cookie: otherCookie },
    });
    expect(page.statusCode).toBe(200);
    expect(page.json().data.items).not.toContainEqual(
      expect.objectContaining({ subjectId: privateBookId }),
    );
    expect(page.json().data.nextCursor).toBeUndefined();
    expect(JSON.stringify(detail.json().data)).not.toContain(privateBookId);
    expect(JSON.stringify(items.json().data)).not.toContain(privateBookId);
  });

  it("treats a viewer's physical holding as Book access without sharing ownership", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Physically accessible shared book", authors: [] },
    });
    const id = created.json().data.id as string;
    const slug = created.json().data.slug as string;
    const membershipBefore = await pool.query(
      "SELECT 1 FROM library_memberships WHERE user_id = $1 AND target_type = 'book' AND target_id = $2",
      [otherId, id],
    );
    expect(membershipBefore.rowCount).toBe(0);

    const owned = await app.inject({
      method: "POST",
      url: `/api/v1/books/${slug}/physical-holding`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {},
    });
    expect(owned.statusCode).toBe(201);

    const add = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${sharedShelfId}/items`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: id },
    });
    expect(add.statusCode).toBe(201);
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: otherCookie },
    });
    const visible = detail
      .json()
      .data.items.find((item: { subjectId: string }) => item.subjectId === id);
    expect(visible?.work.title).toBe("Physically accessible shared book");
    expect(visible.membershipSources).toEqual(["manual"]);

    const dynamic = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Physical book viewer rule",
        scope: "books",
        visibility: "shared",
        membershipExpression: {
          type: "rule",
          field: "favorite",
          operator: "eq",
          value: false,
        },
      },
    });
    expect(dynamic.statusCode).toBe(200);
    const dynamicDetail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${dynamic.json().data.id}`,
      headers: { cookie: otherCookie },
    });
    expect(
      dynamicDetail
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === id,
        ),
    ).toBe(true);

    const otherHolding = await app.inject({
      method: "GET",
      url: `/api/v1/books/${slug}/physical-holding`,
      headers: { cookie: ownerCookie },
    });
    expect(otherHolding.json().data).toBeNull();
  });

  it("resolves Audiobook and Album shelf summaries through their domain services", async () => {
    const audiobook = await app.inject({
      method: "POST",
      url: "/api/v1/audiobooks",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Resolved Shelf Audiobook", authors: ["Shelf Author"] },
    });
    expect(audiobook.statusCode).toBe(201);
    const album = await app.inject({
      method: "POST",
      url: "/api/v1/music/albums",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Resolved Shelf Album", artistNames: ["Shelf Artist"] },
    });
    expect(album.statusCode).toBe(201);

    for (const item of [
      { subjectType: "audiobook", subjectId: audiobook.json().data.id },
      { subjectType: "album", subjectId: album.json().data.id },
    ]) {
      const added = await app.inject({
        method: "POST",
        url: `/api/v1/shelves/${sharedShelfId}/items`,
        headers: {
          cookie: adminCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: item,
      });
      expect(added.statusCode).toBe(201);
    }

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: adminCookie },
    });
    const items = detail.json().data.items as Array<{
      subjectType: string;
      subjectId: string;
      work: { title?: string; slug?: string; creatorNames?: string[] };
    }>;
    const resolvedAudiobook = items.find(
      (item) => item.subjectType === "audiobook",
    );
    const resolvedAlbum = items.find((item) => item.subjectType === "album");
    expect(resolvedAudiobook?.work).toMatchObject({
      title: "Resolved Shelf Audiobook",
      creatorNames: ["Shelf Author"],
    });
    expect(resolvedAudiobook?.work.slug).toBeTruthy();
    expect(resolvedAlbum?.work).toMatchObject({
      title: "Resolved Shelf Album",
      creatorNames: ["Shelf Artist"],
    });
    expect(resolvedAlbum?.work.slug).toBeTruthy();

    const albumId = album.json().data.id as string;
    const artist = await pool.query<{ artist_id: string }>(
      "SELECT artist_id FROM album_artists WHERE album_id = $1 LIMIT 1",
      [albumId],
    );
    const artistId = artist.rows[0]!.artist_id;
    const trackId = generateId();
    await pool.query(
      "INSERT INTO music_tracks (id, album_id, slug, title) VALUES ($1, $2, 'shelf-track', 'Shelf Track')",
      [trackId, albumId],
    );
    await pool.query(
      "INSERT INTO library_memberships (user_id, target_type, target_id) VALUES ($1, 'album', $2) ON CONFLICT DO NOTHING",
      [otherId, albumId],
    );
    for (const item of [
      { subjectType: "track", subjectId: trackId },
      { subjectType: "artist", subjectId: artistId },
    ]) {
      const added = await app.inject({
        method: "POST",
        url: `/api/v1/shelves/${sharedShelfId}/items`,
        headers: {
          cookie: adminCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: item,
      });
      expect(added.statusCode).toBe(201);
    }

    const accessibleMusic = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(
      accessibleMusic
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual(expect.arrayContaining([trackId, artistId]));
    const inaccessibleMusic = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${sharedShelfId}`,
      headers: { cookie: editorCookie },
    });
    expect(
      inaccessibleMusic
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).not.toEqual(expect.arrayContaining([trackId, artistId]));
  });

  it("filters inaccessible membership from sources, rule views, pages, and mutations remain atomic", async () => {
    const isolatedShared = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Isolated privacy sentinel",
        scope: "books",
        visibility: "shared",
      },
    });
    const privacyShelfId = isolatedShared.json().data.id as string;
    const visibleBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Viewer accessible sort sentinel", authors: [] },
    });
    const visibleId = visibleBook.json().data.id as string;
    const hiddenBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Private sort sentinel must not leak", authors: [] },
    });
    const hiddenId = hiddenBook.json().data.id as string;
    await pool.query(
      "INSERT INTO library_memberships (user_id, target_type, target_id) VALUES ($1, 'book', $2) ON CONFLICT DO NOTHING",
      [otherId, visibleId],
    );
    for (const [subjectId, sortOrder] of [
      [hiddenId, 0],
      [visibleId, 1],
    ]) {
      await pool.query(
        "INSERT INTO shelf_items (shelf_id, subject_type, subject_id, sort_order) VALUES ($1, 'book', $2, $3)",
        [privacyShelfId, subjectId, sortOrder],
      );
    }

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${privacyShelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(
      detail
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual([visibleId]);
    expect(JSON.stringify(detail.json().data)).not.toContain(hiddenId);
    expect(JSON.stringify(detail.json().data)).not.toContain(
      "Private sort sentinel",
    );

    const page = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${privacyShelfId}/items?limit=1`,
      headers: { cookie: otherCookie },
    });
    expect(
      page
        .json()
        .data.items.map((item: { subjectId: string }) => item.subjectId),
    ).toEqual([visibleId]);
    expect(page.json().data.nextCursor).toBeUndefined();

    const before = await pool.query(
      "SELECT subject_id, sort_order FROM shelf_items WHERE shelf_id = $1 ORDER BY sort_order",
      [privacyShelfId],
    );
    const forbiddenAdd = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${privacyShelfId}/items`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: visibleId },
    });
    expect(forbiddenAdd.statusCode).toBe(403);
    expect(JSON.stringify(forbiddenAdd.json())).not.toContain(hiddenId);

    const forbiddenRemove = await app.inject({
      method: "DELETE",
      url: `/api/v1/shelves/${privacyShelfId}/items`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: visibleId },
    });
    expect(forbiddenRemove.statusCode).toBe(403);

    const forbiddenReorder = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${privacyShelfId}/items/order`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        items: [{ subjectType: "book", subjectId: visibleId, sortOrder: 9 }],
      },
    });
    expect(forbiddenReorder.statusCode).toBe(403);
    const after = await pool.query(
      "SELECT subject_id, sort_order FROM shelf_items WHERE shelf_id = $1 ORDER BY sort_order",
      [privacyShelfId],
    );
    expect(after.rows).toEqual(before.rows);
  });

  it("rejects invalid or inaccessible subject references on membership writes", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Other user's Shelf", scope: "books" },
    });
    expect(created.statusCode).toBe(200);
    const id = created.json().data.id as string;

    const inaccessible = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    expect(inaccessible.statusCode).toBe(422);
    expect(inaccessible.json().error.message).toBe(
      "Item is not accessible in this library",
    );

    const unknown = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "not-a-work", subjectId: generateId() },
    });
    expect(unknown.statusCode).toBe(400);
  });

  it("uses the viewing account's personal state for shared dynamic rules", async () => {
    const createdBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shared rule personal-state item", authors: [] },
    });
    expect(createdBook.statusCode).toBe(201);
    const id = createdBook.json().data.id as string;
    const bookRow = await pool.query<{ slug: string }>(
      "SELECT slug FROM books WHERE id = $1",
      [id],
    );
    const slug = bookRow.rows[0]!.slug;
    await pool.query(
      "INSERT INTO library_memberships (user_id, target_type, target_id) VALUES ($1, 'book', $2) ON CONFLICT DO NOTHING",
      [otherId, id],
    );
    await app.inject({
      method: "PUT",
      url: `/api/v1/books/${slug}/favorite`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { favorite: true },
    });
    const dynamicShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Viewer state only",
        visibility: "shared",
        scope: "books",
        membershipExpression: {
          type: "rule",
          field: "favorite",
          operator: "eq",
          value: true,
        },
      },
    });
    expect(dynamicShelf.statusCode).toBe(200);

    const shelfId = dynamicShelf.json().data.id as string;
    const viewerResult = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(viewerResult.statusCode).toBe(200);
    expect(
      viewerResult
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === id,
        ),
    ).toBe(false);

    await app.inject({
      method: "PUT",
      url: `/api/v1/books/${slug}/favorite`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { favorite: true },
    });
    const viewerFavoriteResult = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${shelfId}`,
      headers: { cookie: otherCookie },
    });
    expect(
      viewerFavoriteResult
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === id,
        ),
    ).toBe(true);
  });

  it("creates and updates shelf descriptions through the public contract", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Described shelf", description: "First description" },
    });
    expect(created.statusCode).toBe(200);
    const id = created.json().data.id as string;
    const updated = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${id}`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { description: "Updated description" },
    });
    expect(updated.statusCode).toBe(200);
    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.json().data.shelf.description).toBe("Updated description");
  });

  it("collaborative editor can edit", async () => {
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${collaborativeShelfId}`,
      headers: { cookie: editorCookie },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.canEdit).toBe(true);
    expect(res.json().data.shelf.isOwner).toBe(false);
  });

  it("non-editor cannot edit collaborative shelf", async () => {
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${collaborativeShelfId}`,
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { name: "Blocked" },
    });
    expect(res.statusCode).toBe(403);
  });

  it("owner manages editors", async () => {
    const put = await app.inject({
      method: "PUT",
      url: `/api/v1/shelves/${collaborativeShelfId}/grants`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { userIds: [editorId] },
    });
    expect(put.statusCode).toBe(200);

    const nonOwner = await app.inject({
      method: "PUT",
      url: `/api/v1/shelves/${collaborativeShelfId}/grants`,
      headers: {
        cookie: editorCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { userIds: [otherId] },
    });
    expect(nonOwner.statusCode).toBe(403);
  });

  it("scope change rejects incompatible items without confirm", async () => {
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${shelfId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "movie", subjectId: movieId },
    });

    const patch = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelfId}`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { scope: "books" },
    });
    expect(patch.statusCode).toBe(422);
  });

  it("rule-derived membership with nested expression", async () => {
    const ruleShelf = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Favorite Books",
        scope: "books",
        visibility: "private",
        membershipExpression: {
          type: "group",
          operator: "and",
          children: [
            {
              type: "rule",
              field: "title",
              operator: "contains",
              value: "Shelf Test",
            },
          ],
        },
      },
    });
    const id = ruleShelf.json().data.id;

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.statusCode).toBe(200);
    const items = detail.json().data.items;
    expect(
      items.some(
        (i: { subjectId: string; membershipSources: string[] }) =>
          i.subjectId === bookId && i.membershipSources.includes("rule"),
      ),
    ).toBe(true);
  });

  it("combined manual and rule membership sources", async () => {
    const id = (
      await app.inject({
        method: "POST",
        url: "/api/v1/shelves",
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          name: "Combined",
          scope: "books",
          visibility: "private",
          membershipExpression: {
            type: "rule",
            field: "title",
            operator: "contains",
            value: "Shelf Test",
          },
        },
      })
    ).json().data.id;

    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    const item = detail
      .json()
      .data.items.find((i: { subjectId: string }) => i.subjectId === bookId);
    expect(item.membershipSources).toContain("manual");
    expect(item.membershipSources).toContain("rule");
  });

  it("applies a local exclusion to matching dynamic and manual membership", async () => {
    const id = (
      await app.inject({
        method: "POST",
        url: "/api/v1/shelves",
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          name: "Excluded item semantics",
          scope: "books",
          membershipExpression: {
            type: "rule",
            field: "title",
            operator: "contains",
            value: "Shelf Test Book",
          },
        },
      })
    ).json().data.id as string;
    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });

    const removed = await app.inject({
      method: "DELETE",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    expect(removed.statusCode).toBe(200);

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.statusCode).toBe(200);
    expect(
      detail
        .json()
        .data.items.some(
          (item: { subjectId: string }) => item.subjectId === bookId,
        ),
    ).toBe(false);

    const readded = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${id}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: bookId },
    });
    expect(readded.statusCode).toBe(201);
    const afterReadd = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(afterReadd.json().data.items[0].membershipSources).toEqual(
      expect.arrayContaining(["manual", "rule"]),
    );
    const exclusion = await pool.query(
      "SELECT 1 FROM shelf_excluded_items WHERE shelf_id = $1 AND subject_type = 'book' AND subject_id = $2",
      [id, bookId],
    );
    expect(exclusion.rowCount).toBe(0);
  });

  it("multi-level sort levels persist", async () => {
    const id = (
      await app.inject({
        method: "POST",
        url: "/api/v1/shelves",
        headers: {
          cookie: ownerCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: {
          name: "Sorted",
          scope: "books",
          visibility: "private",
          sortLevels: [
            { field: "title", order: "asc" },
            { field: "addedAt", order: "desc" },
          ],
        },
      })
    ).json().data.id;

    const detail = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${id}`,
      headers: { cookie: ownerCookie },
    });
    expect(detail.json().data.shelf.sortLevels).toHaveLength(2);
  });

  it("member cannot publish shared shelf", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: otherCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Blocked Shared",
        scope: "global",
        visibility: "shared",
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it("reorders items and enforces edit permission", async () => {
    const book2 = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Second Book" },
    });
    const book2Id = book2.json().data.id;

    await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${shelfId}/items`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: book2Id },
    });

    const reorder = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${shelfId}/items/order`,
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        items: [
          { subjectType: "book", subjectId: book2Id, sortOrder: 0 },
          { subjectType: "book", subjectId: bookId, sortOrder: 1 },
        ],
      },
    });
    expect(reorder.statusCode).toBe(200);
  });

  it("converts a shelf both ways without changing its rules or access", async () => {
    const membershipExpression = {
      type: "group",
      operator: "and",
      children: [
        {
          type: "rule",
          field: "title",
          operator: "contains",
          value: "Shelf Test",
        },
      ],
    };
    const sortLevels = [
      { field: "title", order: "asc" },
      { field: "addedAt", order: "desc" },
    ];
    const create = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Convertible Collaborative Shelf",
        scope: "books",
        visibility: "collaborative",
        editors: [editorId],
        confirmEmptyEditors: false,
        membershipExpression,
        sortLevels,
      },
    });
    expect(create.statusCode).toBe(200);
    const conversionShelfId = create.json().data.id;
    const adminBook = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { title: "Shelf Test Admin Book", authors: ["Test Author"] },
    });
    const conversionBookId = adminBook.json().data.id;

    const addManualItem = await app.inject({
      method: "POST",
      url: `/api/v1/shelves/${conversionShelfId}/items`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { subjectType: "book", subjectId: conversionBookId },
    });
    expect(addManualItem.statusCode).toBe(201);

    const before = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: adminCookie },
    });
    expect(before.statusCode).toBe(200);
    const beforeData = before.json().data;
    const beforeItem = beforeData.items.find(
      (item: { subjectId: string }) => item.subjectId === conversionBookId,
    );
    expect(beforeItem.membershipSources).toEqual(
      expect.arrayContaining(["manual", "rule"]),
    );

    const toUniverse = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { kind: "universe" },
    });
    expect(toUniverse.statusCode).toBe(200);

    const universe = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: adminCookie },
    });
    const universeData = universe.json().data;
    expect(universe.statusCode).toBe(200);
    expect(universeData.shelf.kind).toBe("universe");
    expect(universeData.shelf.ownerUserId).toBe(beforeData.shelf.ownerUserId);
    expect(universeData.shelf.membershipExpression).toEqual(
      beforeData.shelf.membershipExpression,
    );
    expect(universeData.shelf.sortLevels).toEqual(beforeData.shelf.sortLevels);
    expect(
      universeData.editors.map((editor: { userId: string }) => editor.userId),
    ).toEqual(
      beforeData.editors.map((editor: { userId: string }) => editor.userId),
    );
    expect(
      universeData.items.find(
        (item: { subjectId: string }) => item.subjectId === conversionBookId,
      ).membershipSources,
    ).toEqual(beforeItem.membershipSources);

    const editorAccess = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: editorCookie },
    });
    expect(editorAccess.json().data.canEdit).toBe(true);

    const universes = await app.inject({
      method: "GET",
      url: "/api/v1/shelves?kind=universe",
      headers: { cookie: adminCookie },
    });
    expect(universes.statusCode).toBe(200);
    expect(
      universes
        .json()
        .data.some((shelf: { id: string }) => shelf.id === conversionShelfId),
    ).toBe(true);

    const toShelf = await app.inject({
      method: "PATCH",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { kind: "basic" },
    });
    expect(toShelf.statusCode).toBe(200);

    const after = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: adminCookie },
    });
    const afterData = after.json().data;
    expect(afterData.shelf.kind).toBe("basic");
    expect(afterData.shelf.ownerUserId).toBe(beforeData.shelf.ownerUserId);
    expect(afterData.shelf.membershipExpression).toEqual(
      beforeData.shelf.membershipExpression,
    );
    expect(afterData.shelf.sortLevels).toEqual(beforeData.shelf.sortLevels);
    expect(
      afterData.editors.map((editor: { userId: string }) => editor.userId),
    ).toEqual(
      beforeData.editors.map((editor: { userId: string }) => editor.userId),
    );
    expect(
      afterData.items.find(
        (item: { subjectId: string }) => item.subjectId === conversionBookId,
      ).membershipSources,
    ).toEqual(beforeItem.membershipSources);
    const editorAccessAfter = await app.inject({
      method: "GET",
      url: `/api/v1/shelves/${conversionShelfId}`,
      headers: { cookie: editorCookie },
    });
    expect(editorAccessAfter.json().data.canEdit).toBe(true);

    const invalidKind = await app.inject({
      method: "GET",
      url: "/api/v1/shelves?kind=unknown",
      headers: { cookie: adminCookie },
    });
    expect(invalidKind.statusCode).toBe(422);
  });

  it("rejects invalid shelf icon ids", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/shelves",
      headers: {
        cookie: ownerCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        name: "Bad Icon Shelf",
        icon: "not-a-valid-icon",
        scope: "global",
        visibility: "private",
      },
    });
    expect(res.statusCode).toBe(400);
  });
});
