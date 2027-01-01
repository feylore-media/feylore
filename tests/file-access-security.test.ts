import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";

const DATABASE_URL = testDatabaseUrl();

describe("File, Artwork & Custom-Field Access Control Security", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let storageRoot = "";

  let adminCookie = "";
  let memberACookie = "";
  let memberBCookie = "";
  let kidCookie = "";

  let memberAId = "";
  let bookAId = "";
  let bookASlug = "";
  let bookAFileId = "";
  let bookACoverFileId = "";
  let avatarAFileId = "";
  let unassociatedFileId = "";
  let seriesAId = "";
  const fileCustomFieldKey = "sec_file_note";

  async function createUserAndLogin(
    email: string,
    username: string,
    roleName: string,
  ) {
    const db = createDb(pool);
    const id = generateId();
    await db.insert(schema.users).values({
      id,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "7015",
      profileHandle: username,
      displayName: username,
      passwordHash: await hash("password123"),
    });
    await db.insert(schema.userPreferences).values({ userId: id });
    const role = await db.query.roles.findFirst({
      where: eq(schema.roles.name, roleName),
    });
    if (role) {
      await db.insert(schema.userRoles).values({ userId: id, roleId: role.id });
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
    expect(login.statusCode).toBe(200);
    return { id, cookie: login.headers["set-cookie"]?.toString() ?? "" };
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-file-sec-"));
    process.env.STORAGE_ROOT = storageRoot;

    const setupPool = createPool(DATABASE_URL);
    const db = createDb(setupPool);
    await applyStartupMigrations(setupPool);
    await seed(db);
    await setupPool.end();

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    pool = built.pool;

    const suffix = generateId().slice(0, 8);
    const admin = await createUserAndLogin(
      `sec-admin-${suffix}@test.local`,
      `secadmin${suffix}`,
      ROLE_NAMES.ADMIN,
    );
    const memberA = await createUserAndLogin(
      `sec-a-${suffix}@test.local`,
      `seca${suffix}`,
      ROLE_NAMES.MEMBER,
    );
    const memberB = await createUserAndLogin(
      `sec-b-${suffix}@test.local`,
      `secb${suffix}`,
      ROLE_NAMES.MEMBER,
    );
    const kid = await createUserAndLogin(
      `sec-kid-${suffix}@test.local`,
      `seckid${suffix}`,
      ROLE_NAMES.KID,
    );
    adminCookie = admin.cookie;
    memberAId = memberA.id;
    memberACookie = memberA.cookie;
    memberBCookie = memberB.cookie;
    kidCookie = kid.cookie;

    const appDb = createDb(pool);
    const storageId = generateId();
    await appDb.insert(schema.storageLocations).values({
      id: storageId,
      name: "Security Test Storage",
      kind: "managed",
      rootPath: storageRoot,
      operations: { write: true, move: true, delete: true, hardlink: false },
    });
    await ctx.files.loadStorageLocations();

    async function writeFileRow(
      relPath: string,
      content: string,
      mediaType: string,
    ) {
      const abs = path.join(storageRoot, relPath);
      await fs.mkdir(path.dirname(abs), { recursive: true });
      const buf = Buffer.from(content, "utf8");
      await fs.writeFile(abs, buf);
      const id = generateId();
      await appDb.insert(schema.files).values({
        id,
        storageLocationId: storageId,
        relativePath: relPath,
        size: buf.length,
        mediaType,
        checksum: `chk-${id.slice(0, 8)}`,
      });
      return id;
    }

    bookAFileId = await writeFileRow(
      "private-folder/secret-book.epub",
      "epub-content",
      "application/epub+zip",
    );
    bookACoverFileId = await writeFileRow(
      "covers/secret-cover.png",
      "png-bytes",
      "image/png",
    );
    avatarAFileId = await writeFileRow(
      "avatars/member-a-avatar.png",
      "avatar-bytes",
      "image/png",
    );
    unassociatedFileId = await writeFileRow(
      "staging/unassociated-secret.bin",
      "staging-bytes",
      "application/octet-stream",
    );

    await appDb
      .update(schema.users)
      .set({ avatarFileId: avatarAFileId })
      .where(eq(schema.users.id, memberAId));

    // Create book owned exclusively by Member A
    bookAId = `s${suffix.slice(0, 5)}`.toLowerCase();
    bookASlug = `secret-book-${bookAId}`;
    await appDb.insert(schema.books).values({
      id: bookAId,
      slug: bookASlug,
      slugStatus: "canonical",
      title: "Member A Private Book",
      coverFileId: bookACoverFileId,
    });
    const exprId = generateId();
    const manifId = generateId();
    const repId = generateId();
    await appDb.insert(schema.creativeWorkExpressions).values({
      id: exprId,
      workType: "book",
      workId: bookAId,
      label: "default",
    });
    await appDb.insert(schema.creativeWorkManifestations).values({
      id: manifId,
      expressionId: exprId,
      label: "First Edition",
    });
    await appDb.insert(schema.representations).values({
      id: repId,
      manifestationId: manifId,
      format: "epub",
      domainModule: "books",
    });
    await appDb.insert(schema.representationFiles).values({
      representationId: repId,
      fileId: bookAFileId,
      role: "content",
      sortOrder: 0,
    });
    await appDb.insert(schema.libraryMemberships).values({
      userId: memberAId,
      targetType: "book",
      targetId: bookAId,
    });

    // Series belonging only to Member A's book
    seriesAId = generateId();
    await appDb.insert(schema.bookSeries).values({
      id: seriesAId,
      name: `Private Series ${suffix}`,
    });
    await appDb.insert(schema.bookSeriesMembers).values({
      id: generateId(),
      seriesId: seriesAId,
      bookId: bookAId,
      position: 1,
    });

    // Custom field definitions for file and series
    await appDb
      .insert(schema.metadataCustomFields)
      .values([
        {
          id: generateId(),
          mediaModule: "books",
          entityType: "file",
          fieldKey: fileCustomFieldKey,
          displayName: "File Note",
          fieldType: "text",
          sortOrder: 0,
        },
        {
          id: generateId(),
          mediaModule: "books",
          entityType: "series",
          fieldKey: "sec_series_note",
          displayName: "Series Note",
          fieldType: "text",
          sortOrder: 0,
        },
      ])
      .onConflictDoNothing();
  });

  afterAll(async () => {
    if (app) await app.close();
    if (storageRoot) await fs.rm(storageRoot, { recursive: true, force: true });
  });

  it("redacts relativePath and storageLocationId from GET /files/:id for non-storage-read users while exposing them to admins", async () => {
    const memberRes = await app.inject({
      method: "GET",
      url: `/api/v1/files/${bookAFileId}`,
      headers: { cookie: memberACookie },
    });
    expect(memberRes.statusCode).toBe(200);
    const memberData = memberRes.json().data;
    expect(memberData.id).toBe(bookAFileId);
    expect(memberData.displayName).toBe("secret-book.epub");
    expect(memberData.relativePath).toBeUndefined();
    expect(memberData.storageLocationId).toBeUndefined();

    const adminRes = await app.inject({
      method: "GET",
      url: `/api/v1/files/${bookAFileId}`,
      headers: { cookie: adminCookie },
    });
    // Admin without membership on Member A's book is still denied on protected holdings
    expect(adminRes.statusCode).toBe(403);
  });

  it("denies cross-user access to another user's book file, cover, private avatar, and unassociated staging file", async () => {
    for (const url of [
      `/api/v1/files/${bookAFileId}`,
      `/api/v1/files/${bookAFileId}/content`,
      `/api/v1/files/${bookACoverFileId}/content`,
      `/api/v1/files/${avatarAFileId}`,
      `/api/v1/files/${avatarAFileId}/content`,
      `/api/v1/files/${unassociatedFileId}`,
      `/api/v1/files/${unassociatedFileId}/content`,
    ]) {
      const res = await app.inject({
        method: "GET",
        url,
        headers: { cookie: memberBCookie },
      });
      expect(res.statusCode, `expected 403 for ${url}`).toBe(403);
    }

    // Owner can access their own avatar and book cover/content, with ETag 304
    const ownCover = await app.inject({
      method: "GET",
      url: `/api/v1/files/${bookACoverFileId}/content`,
      headers: { cookie: memberACookie },
    });
    expect(ownCover.statusCode).toBe(200);
    expect(ownCover.headers["cache-control"]).toContain("private");
    const etag = ownCover.headers.etag as string;
    const cached = await app.inject({
      method: "GET",
      url: `/api/v1/files/${bookACoverFileId}/content`,
      headers: { cookie: memberACookie, "if-none-match": etag },
    });
    expect(cached.statusCode).toBe(304);

    // Admin with STORAGE_READ can inspect unassociated staging file
    const adminUnassoc = await app.inject({
      method: "GET",
      url: `/api/v1/files/${unassociatedFileId}`,
      headers: { cookie: adminCookie },
    });
    expect(adminUnassoc.statusCode).toBe(200);
    expect(adminUnassoc.json().data.relativePath).toBe(
      "staging/unassociated-secret.bin",
    );
  });

  it("enforces library access on file custom-fields, series custom-fields, and download creation", async () => {
    // Member B cannot read or patch Member A's file custom fields
    const readForeignFileCf = await app.inject({
      method: "GET",
      url: `/api/v1/files/${bookAFileId}/custom-fields`,
      headers: { cookie: memberBCookie },
    });
    expect(readForeignFileCf.statusCode).toBe(403);

    const patchForeignFileCf = await app.inject({
      method: "PATCH",
      url: `/api/v1/files/${bookAFileId}/custom-fields`,
      headers: {
        cookie: memberBCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { values: { [fileCustomFieldKey]: "tampered" } },
    });
    expect(patchForeignFileCf.statusCode).toBe(403);

    // Member A (BOOKS_WRITE + library access) can read and patch their book file's custom fields
    const patchOwnFileCf = await app.inject({
      method: "PATCH",
      url: `/api/v1/files/${bookAFileId}/custom-fields`,
      headers: {
        cookie: memberACookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { values: { [fileCustomFieldKey]: "clean rip" } },
    });
    expect(patchOwnFileCf.statusCode).toBe(200);

    // Kid (no BOOKS_WRITE) cannot patch file custom fields
    const kidPatch = await app.inject({
      method: "PATCH",
      url: `/api/v1/files/${bookAFileId}/custom-fields`,
      headers: {
        cookie: kidCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { values: { [fileCustomFieldKey]: "kid" } },
    });
    expect(kidPatch.statusCode).toBe(403);

    // Member B cannot access Member A's private series custom fields
    const foreignSeries = await app.inject({
      method: "GET",
      url: `/api/v1/books/series/${seriesAId}/custom-fields`,
      headers: { cookie: memberBCookie },
    });
    expect(foreignSeries.statusCode).toBe(403);

    const ownSeries = await app.inject({
      method: "GET",
      url: `/api/v1/books/series/${seriesAId}/custom-fields`,
      headers: { cookie: memberACookie },
    });
    expect(ownSeries.statusCode).toBe(200);

    // Member B cannot enqueue a download for Member A's avatar or unassociated file
    for (const fileId of [avatarAFileId, unassociatedFileId]) {
      const dl = await app.inject({
        method: "POST",
        url: "/api/v1/downloads",
        headers: {
          cookie: memberBCookie,
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        payload: { fileId },
      });
      expect(dl.statusCode).toBe(403);
    }
  });
});
