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
import { PERMISSIONS, ROLE_NAMES } from "../src/shared/permissions.js";

const DATABASE_URL = testDatabaseUrl();

describe("Cross-domain related media", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let adminCookie = "";
  let restrictedCookie = "";
  let adminId = "";
  let restrictedId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-cross-rel-"),
    );

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;
    pool = built.pool;

    adminId = generateId();
    restrictedId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "cross-rel-admin@test.local"));
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "cross-rel-user@test.local"));

    await db.insert(schema.users).values([
      {
        id: adminId,
        email: "cross-rel-admin@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2026",
        profileHandle: "crossreladmin",
        displayName: "Cross Rel Admin",
        passwordHash: await hash("password123"),
      },
      {
        id: restrictedId,
        email: "cross-rel-user@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2027",
        profileHandle: "crossreluser",
        displayName: "Cross Rel User",
        passwordHash: await hash("password123"),
      },
    ]);
    await db
      .insert(schema.userPreferences)
      .values([{ userId: adminId }, { userId: restrictedId }]);

    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    if (adminRole) {
      await db
        .insert(schema.userRoles)
        .values({ userId: adminId, roleId: adminRole.id });
    }

    // Create a role for restrictedId with BOOKS_READ and COMICS_READ only (no MOVIES_READ / TV_READ / AUDIOBOOKS_READ)
    const limitedRoleId = generateId();
    await db.insert(schema.roles).values({
      id: limitedRoleId,
      name: `limited-rel-${limitedRoleId.slice(0, 8)}`,
      description: "Limited reader for cross-domain relationship isolation",
    });
    const perms = await db.select().from(schema.permissions);
    for (const key of [PERMISSIONS.BOOKS_READ, PERMISSIONS.COMICS_READ]) {
      const p = perms.find((row) => row.key === key);
      if (p) {
        await db
          .insert(schema.rolePermissions)
          .values({ roleId: limitedRoleId, permissionId: p.id });
      }
    }
    await db
      .insert(schema.userRoles)
      .values({ userId: restrictedId, roleId: limitedRoleId });

    const loginAdmin = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        email: "cross-rel-admin@test.local",
        password: "password123",
      },
    });
    adminCookie = loginAdmin.headers["set-cookie"]?.toString() ?? "";

    const loginUser = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        email: "cross-rel-user@test.local",
        password: "password123",
      },
    });
    restrictedCookie = loginUser.headers["set-cookie"]?.toString() ?? "";
  }, 60000);

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("supports 5-domain bidirectional relationships, bounded common-source discovery, deduplication, edit/delete, and strict privacy", async () => {
    const db = createDb(pool);
    const headers = {
      cookie: adminCookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    const bookRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers,
      payload: { title: "The Starlight Chronicle" },
    });
    const book = bookRes.json().data;

    const audioRes = await app.inject({
      method: "POST",
      url: "/api/v1/audiobooks",
      headers,
      payload: { title: "The Starlight Chronicle (Unabridged)" },
    });
    const audio = audioRes.json().data;

    const comicId = generateId().slice(0, 6);
    const comicSlug = `starlight-comic-${comicId}`;
    await db.insert(schema.comics).values({
      id: comicId,
      slug: comicSlug,
      title: "Starlight Graphic Novel",
      sortTitle: "Starlight Graphic Novel",
    });
    await db.insert(schema.libraryMemberships).values({
      userId: adminId,
      targetType: "comic",
      targetId: comicId,
    });

    const movieRes = await app.inject({
      method: "POST",
      url: "/api/v1/movies",
      headers,
      payload: { title: "Starlight: The Movie" },
    });
    const movie = movieRes.json().data;

    const tvRes = await app.inject({
      method: "POST",
      url: "/api/v1/tv/shows",
      headers,
      payload: { title: "Starlight: The Series" },
    });
    const tv = tvRes.json().data;

    // Validate incompatible endpoint rejection
    const badEndpoint = await app.inject({
      method: "POST",
      url: `/api/v1/movies/${movie.slug}/relationships`,
      headers,
      payload: {
        targetType: "book",
        targetId: book.id,
        relationshipType: "audio_narration_of",
      },
    });
    expect(badEndpoint.statusCode).toBe(422);

    // Create Book -> Audiobook (has_audio_narration)
    const r1 = await app.inject({
      method: "POST",
      url: `/api/v1/books/${book.slug}/relationships`,
      headers,
      payload: {
        targetType: "audiobook",
        targetId: audio.id,
        relationshipType: "has_audio_narration",
      },
    });
    expect(r1.statusCode).toBe(201);
    const relAudioId = r1.json().data.id;

    // Inverse deduplication: creating Audiobook -> audio_narration_of -> Book returns same id
    const r1Dup = await app.inject({
      method: "POST",
      url: `/api/v1/audiobooks/${audio.slug}/relationships`,
      headers,
      payload: {
        targetType: "book",
        targetId: book.id,
        relationshipType: "audio_narration_of",
      },
    });
    expect(r1Dup.statusCode).toBe(201);
    expect(r1Dup.json().data.id).toBe(relAudioId);

    // Link Comic, Movie, and TV as adaptations of Book
    const rComic = await app.inject({
      method: "POST",
      url: `/api/v1/books/${book.slug}/relationships`,
      headers,
      payload: {
        targetType: "comic",
        targetId: comicId,
        relationshipType: "adapted_as",
      },
    });
    expect(rComic.statusCode).toBe(201);

    const rMovie = await app.inject({
      method: "POST",
      url: `/api/v1/movies/${movie.slug}/relationships`,
      headers,
      payload: {
        targetType: "book",
        targetId: book.id,
        relationshipType: "adapted_from",
      },
    });
    expect(rMovie.statusCode).toBe(201);

    const rTv = await app.inject({
      method: "POST",
      url: `/api/v1/tv/shows/${tv.slug}/relationships`,
      headers,
      payload: {
        targetType: "book",
        targetId: book.id,
        relationshipType: "adapted_from",
      },
    });
    expect(rTv.statusCode).toBe(201);

    // Check Book detail exposes all 4 direct relationships
    const bookRelated = await app.inject({
      method: "GET",
      url: `/api/v1/books/${book.slug}/related?groups=semantic`,
      headers: { cookie: adminCookie },
    });
    expect(bookRelated.statusCode).toBe(200);
    expect(bookRelated.json().data.semantic.count).toBe(4);
    expect(bookRelated.json().data.semantic.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "audiobook",
          relationshipType: "has_audio_narration",
          connectionKind: "direct",
        }),
        expect.objectContaining({
          type: "comic",
          relationshipType: "adapted_as",
          connectionKind: "direct",
        }),
        expect.objectContaining({
          type: "movie",
          relationshipType: "adapted_as",
          connectionKind: "direct",
        }),
        expect.objectContaining({
          type: "tv",
          relationshipType: "adapted_as",
          connectionKind: "direct",
        }),
      ]),
    );

    // Check Movie detail exposes direct adapted_from Book AND derived_via_source siblings (Audiobook, Comic, TV)
    const movieRelated = await app.inject({
      method: "GET",
      url: `/api/v1/movies/${movie.slug}/related?groups=semantic`,
      headers: { cookie: adminCookie },
    });
    expect(movieRelated.statusCode).toBe(200);
    const movieItems = movieRelated.json().data.semantic.items;
    expect(movieItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "book",
          id: book.id,
          relationshipType: "adapted_from",
          connectionKind: "direct",
        }),
        expect.objectContaining({
          type: "audiobook",
          id: audio.id,
          relationshipType: "has_audio_narration",
          connectionKind: "derived_via_source",
          viaWork: expect.objectContaining({ type: "book", id: book.id }),
        }),
        expect.objectContaining({
          type: "comic",
          id: comicId,
          relationshipType: "adapted_as",
          connectionKind: "derived_via_source",
          viaWork: expect.objectContaining({ type: "book", id: book.id }),
        }),
        expect.objectContaining({
          type: "tv",
          id: tv.slug ? tv.id : tv.id,
          relationshipType: "adapted_as",
          connectionKind: "derived_via_source",
          viaWork: expect.objectContaining({ type: "book", id: book.id }),
        }),
      ]),
    );

    // Check search endpoint returns all 5 domains for admin
    const adminSearch = await app.inject({
      method: "GET",
      url: `/api/v1/relationships/search?q=Starlight`,
      headers: { cookie: adminCookie },
    });
    expect(adminSearch.statusCode).toBe(200);
    expect(adminSearch.json().data.length).toBe(5);

    // Grant restricted user membership ONLY to Book and Comic (not Audiobook, Movie, TV)
    await db.insert(schema.libraryMemberships).values([
      { userId: restrictedId, targetType: "book", targetId: book.id },
      { userId: restrictedId, targetType: "comic", targetId: comicId },
      // Even if movie membership existed, user lacks MOVIES_READ permission
      { userId: restrictedId, targetType: "movie", targetId: movie.id },
    ]);

    const restrictedBookRelated = await app.inject({
      method: "GET",
      url: `/api/v1/books/${book.slug}/related?groups=semantic`,
      headers: { cookie: restrictedCookie },
    });
    expect(restrictedBookRelated.statusCode).toBe(200);
    expect(restrictedBookRelated.json().data.semantic.count).toBe(1);
    expect(restrictedBookRelated.json().data.semantic.items).toEqual([
      expect.objectContaining({ type: "comic", id: comicId }),
    ]);

    const restrictedSearch = await app.inject({
      method: "GET",
      url: `/api/v1/relationships/search?q=Starlight`,
      headers: { cookie: restrictedCookie },
    });
    expect(restrictedSearch.statusCode).toBe(200);
    expect(restrictedSearch.json().data).toHaveLength(2);

    // Patch relationship from Comic side (Comic -> based_on -> Book)
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/comics/${comicSlug}/relationships/${rComic.json().data.id}`,
      headers,
      payload: { relationshipType: "based_on" },
    });
    expect(patchRes.statusCode).toBe(200);

    const comicRelatedAfterPatch = await app.inject({
      method: "GET",
      url: `/api/v1/comics/${comicSlug}/related?groups=semantic`,
      headers: { cookie: adminCookie },
    });
    expect(comicRelatedAfterPatch.json().data.semantic.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "book",
          id: book.id,
          relationshipType: "based_on",
          connectionKind: "direct",
        }),
      ]),
    );

    // Delete relationship from TV side
    const delTv = await app.inject({
      method: "DELETE",
      url: `/api/v1/tv/shows/${tv.slug}/relationships/${rTv.json().data.id}`,
      headers: { cookie: adminCookie, origin: "http://localhost:5173" },
    });
    expect(delTv.statusCode).toBe(200);
  });
});
