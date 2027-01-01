import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { hash } from "@node-rs/argon2";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import JSZip from "jszip";
import { buildApp } from "../src/server/http/app.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES } from "../src/shared/permissions.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";

const DATABASE_URL = testDatabaseUrl();

describe("Books Editions, Custom Metadata, Representation Lifecycle, Series & Pagination", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let storageRoot = "";
  let readonlyRoot = "";

  let adminCookie = "";
  let memberACookie = "";
  let kidCookie = "";

  let adminId = "";
  let memberAId = "";
  let memberBId = "";
  let kidId = "";
  let managedStorageId = "";
  let readonlyStorageId = "";

  let bookId = "";
  let bookSlug = "";
  let editionId = "";
  let epubRepId = "";
  let epubFileId = "";
  let pdfRepId = "";
  let readonlyRepId = "";
  let readonlyFileId = "";
  let seriesId = "";
  let personSlug = "";

  async function createUser(email: string, username: string, roleName: string) {
    const db = createDb(pool);
    const id = generateId();
    await db.insert(schema.users).values({
      id,
      email,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "7003",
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
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-books-ed-"));
    readonlyRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-books-ro-"),
    );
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

    const sfx = generateId().slice(0, 8);
    const admin = await createUser(
      `ed-admin-${sfx}@test.local`,
      `edadmin${sfx}`,
      ROLE_NAMES.ADMIN,
    );
    const memberA = await createUser(
      `ed-a-${sfx}@test.local`,
      `eda${sfx}`,
      ROLE_NAMES.MEMBER,
    );
    const memberB = await createUser(
      `ed-b-${sfx}@test.local`,
      `edb${sfx}`,
      ROLE_NAMES.MEMBER,
    );
    const kid = await createUser(
      `ed-kid-${sfx}@test.local`,
      `edkid${sfx}`,
      ROLE_NAMES.KID,
    );
    adminId = admin.id;
    adminCookie = admin.cookie;
    memberAId = memberA.id;
    memberACookie = memberA.cookie;
    memberBId = memberB.id;
    kidId = kid.id;
    kidCookie = kid.cookie;

    const appDb = createDb(pool);
    managedStorageId = generateId();
    readonlyStorageId = generateId();
    await appDb.insert(schema.storageLocations).values([
      {
        id: managedStorageId,
        name: "Managed Test Volume",
        kind: "managed",
        rootPath: storageRoot,
        operations: { write: true, move: true, delete: true, hardlink: false },
      },
      {
        id: readonlyStorageId,
        name: "ReadOnly Archive Volume",
        kind: "read_only",
        rootPath: readonlyRoot,
        processingEnabled: false,
        operations: {
          write: false,
          move: false,
          delete: false,
          hardlink: false,
        },
      },
    ]);
    await ctx.files.loadStorageLocations();

    // Custom fields across global/item, books/item, books/edition, books/file
    await appDb
      .insert(schema.metadataCustomFields)
      .values([
        {
          id: generateId(),
          mediaModule: "global",
          entityType: "item",
          fieldKey: `global_note_${sfx.slice(0, 4)}`,
          displayName: "Global Note",
          fieldType: "text",
          sortOrder: 0,
        },
        {
          id: generateId(),
          mediaModule: "books",
          entityType: "edition",
          fieldKey: `edition_binding_${sfx.slice(0, 4)}`,
          displayName: "Edition Binding",
          fieldType: "text",
          sortOrder: 0,
        },
      ])
      .onConflictDoNothing();

    // Author person
    const personId = `p${sfx.slice(0, 5)}`.toLowerCase();
    personSlug = `author-${sfx}`;
    await appDb.insert(schema.people).values({
      id: personId,
      slug: personSlug,
      entityType: "person",
      name: "Vance, Clara",
      sortName: "Vance, Clara",
    });

    // Primary book with EPUB + PDF + ReadOnly CBZ
    bookId = `b${sfx.slice(0, 5)}`.toLowerCase();
    bookSlug = `lantern-test-${bookId}`;
    await appDb.insert(schema.books).values({
      id: bookId,
      slug: bookSlug,
      slugStatus: "canonical",
      title: "Lantern Test Book",
      subtitle: "Work Level Subtitle",
      description: "Work description",
    });
    await appDb.insert(schema.bookAuthors).values({
      id: generateId(),
      bookId,
      name: "Clara Vance",
      peopleId: personId,
      sortOrder: 0,
    });
    await appDb.insert(schema.bookGenres).values([
      { id: generateId(), bookId, name: "Fantasy" },
      { id: generateId(), bookId, name: "Mystery" },
    ]);

    const exprId = generateId();
    editionId = generateId();
    await appDb.insert(schema.creativeWorkExpressions).values({
      id: exprId,
      workType: "book",
      workId: bookId,
      label: "English text",
    });
    await appDb.insert(schema.creativeWorkManifestations).values({
      id: editionId,
      expressionId: exprId,
      label: "First Digital Edition",
      externalIdType: "isbn13",
      externalId: "9781954001015",
    });

    const epubBytes = await buildMinimalEpub({
      title: "Lantern Test Book",
      authors: ["Clara Vance"],
    });
    await fs.writeFile(path.join(storageRoot, "lantern.epub"), epubBytes);
    epubFileId = generateId();
    await appDb.insert(schema.files).values({
      id: epubFileId,
      storageLocationId: managedStorageId,
      relativePath: "lantern.epub",
      size: epubBytes.length,
      mediaType: "application/epub+zip",
      checksum: "sha-epub-1",
    });
    epubRepId = generateId();
    await appDb.insert(schema.representations).values({
      id: epubRepId,
      manifestationId: editionId,
      format: "epub",
      domainModule: "books",
      status: "active",
    });
    await appDb.insert(schema.representationFiles).values({
      representationId: epubRepId,
      fileId: epubFileId,
      role: "content",
      sortOrder: 0,
    });

    // Second format (PDF) on the SAME manifestation
    const pdfBytes = Buffer.from(
      "%PDF-1.7\n1 0 obj << /Type /Pages /Count 42 >> endobj\n%%EOF\n",
      "utf8",
    );
    await fs.writeFile(path.join(storageRoot, "lantern.pdf"), pdfBytes);
    const pdfFileId = generateId();
    await appDb.insert(schema.files).values({
      id: pdfFileId,
      storageLocationId: managedStorageId,
      relativePath: "lantern.pdf",
      size: pdfBytes.length,
      mediaType: "application/pdf",
      checksum: "sha-pdf-1",
    });
    pdfRepId = generateId();
    await appDb.insert(schema.representations).values({
      id: pdfRepId,
      manifestationId: editionId,
      format: "pdf",
      domainModule: "books",
      status: "active",
    });
    await appDb.insert(schema.representationFiles).values({
      representationId: pdfRepId,
      fileId: pdfFileId,
      role: "content",
      sortOrder: 0,
    });

    // Third format (CBZ) on read-only storage
    const cbzZip = new JSZip();
    cbzZip.file("01.png", Buffer.from("png"));
    cbzZip.file("02.png", Buffer.from("png"));
    cbzZip.file("ComicInfo.xml", "<ComicInfo/>");
    const cbzBytes = await cbzZip.generateAsync({ type: "nodebuffer" });
    await fs.writeFile(path.join(readonlyRoot, "archive.cbz"), cbzBytes);
    readonlyFileId = generateId();
    await appDb.insert(schema.files).values({
      id: readonlyFileId,
      storageLocationId: readonlyStorageId,
      relativePath: "archive.cbz",
      size: cbzBytes.length,
      mediaType: "application/vnd.comicbook+zip",
      checksum: "sha-cbz-1",
    });
    readonlyRepId = generateId();
    await appDb.insert(schema.representations).values({
      id: readonlyRepId,
      manifestationId: editionId,
      format: "cbz",
      domainModule: "books",
      status: "active",
    });
    await appDb.insert(schema.representationFiles).values({
      representationId: readonlyRepId,
      fileId: readonlyFileId,
      role: "content",
      sortOrder: 0,
    });

    // Give admin, memberA, memberB, and read-only kid library access to bookId
    await appDb.insert(schema.libraryMemberships).values([
      { userId: adminId, targetType: "book", targetId: bookId },
      { userId: memberAId, targetType: "book", targetId: bookId },
      { userId: memberBId, targetType: "book", targetId: bookId },
      { userId: kidId, targetType: "book", targetId: bookId },
    ]);

    // Physical holding for memberA
    const holdingId = generateId();
    await appDb.insert(schema.physicalHoldings).values({
      id: holdingId,
      userId: memberAId,
      workType: "book",
      workId: bookId,
      manifestationId: editionId,
    });
    await appDb.insert(schema.physicalCopies).values({
      id: generateId(),
      holdingId,
      format: "hardcover",
      edition: "Signed Hardcover",
      isSigned: true,
    });

    // Series with bookId + a second book owned only physically by memberA
    seriesId = generateId();
    const book2Id = `c${sfx.slice(0, 5)}`.toLowerCase();
    await appDb.insert(schema.books).values({
      id: book2Id,
      slug: `lantern-two-${book2Id}`,
      slugStatus: "canonical",
      title: "Lantern Two (Physical)",
    });
    await appDb.insert(schema.bookAuthors).values({
      id: generateId(),
      bookId: book2Id,
      name: "Aaron Author",
      sortOrder: 0,
    });
    const h2 = generateId();
    await appDb.insert(schema.physicalHoldings).values({
      id: h2,
      userId: memberAId,
      workType: "book",
      workId: book2Id,
    });
    await appDb.insert(schema.bookSeries).values({
      id: seriesId,
      name: `Lantern Series ${sfx}`,
      description: "Test series",
    });
    await appDb.insert(schema.bookSeriesMembers).values([
      { id: generateId(), seriesId, bookId, position: 1 },
      { id: generateId(), seriesId, bookId: book2Id, position: 2 },
    ]);

    // Reading progress, session, bookmark, annotation for BOTH memberA and memberB on epubRepId
    await appDb.insert(schema.representationProgress).values([
      {
        id: generateId(),
        userId: memberAId,
        representationId: epubRepId,
        workType: "book",
        workId: bookId,
        locatorJson: {
          type: "epub",
          href: "ch1.xhtml",
          cfi: "epubcfi(/6/2!/4/2)",
          progression: 0.45,
        },
      },
      {
        id: generateId(),
        userId: memberBId,
        representationId: epubRepId,
        workType: "book",
        workId: bookId,
        locatorJson: { type: "epub", href: "ch2.xhtml", progression: 0.8 },
      },
    ]);
    await appDb.insert(schema.consumptionSessions).values([
      {
        id: generateId(),
        userId: memberAId,
        mediaType: "books",
        workType: "book",
        workId: bookId,
        representationId: epubRepId,
        startedAt: new Date(),
        activeDurationSeconds: 900,
        status: "ended",
      },
      {
        id: generateId(),
        userId: memberBId,
        mediaType: "books",
        workType: "book",
        workId: bookId,
        representationId: epubRepId,
        startedAt: new Date(),
        activeDurationSeconds: 1200,
        status: "ended",
      },
    ]);
    await appDb.insert(schema.userBookmarks).values([
      {
        id: generateId(),
        userId: memberAId,
        subjectType: "book",
        subjectId: bookId,
        representationId: epubRepId,
        label: "Member A bookmark",
        locatorJson: { type: "epub", href: "ch1.xhtml", progression: 0.25 },
      },
      {
        id: generateId(),
        userId: memberBId,
        subjectType: "book",
        subjectId: bookId,
        representationId: epubRepId,
        label: "Member B private bookmark",
        locatorJson: { type: "epub", href: "ch2.xhtml", progression: 0.7 },
      },
    ]);
  });

  afterAll(async () => {
    if (app) await app.close();
    if (storageRoot) await fs.rm(storageRoot, { recursive: true, force: true });
    if (readonlyRoot)
      await fs.rm(readonlyRoot, { recursive: true, force: true });
  });

  it("resolves field-specific edition metadata without fabricating edition IDs, caches EPUB/PDF/CBZ technical facts, and redacts paths for members", async () => {
    // Update edition bibliographic fields via shared endpoint
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/books/${bookSlug}/editions/${editionId}`,
      headers: {
        cookie: memberACookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: {
        publisher: "Northstar Press",
        publicationDate: "2024-05-01",
        pageCount: 412,
        identifiers: [
          { type: "isbn13", value: "9781954001015" },
          { type: "asin", value: "B0TEST1234" },
        ],
      },
    });
    expect(patchRes.statusCode).toBe(200);

    // Fetch as Member A (no STORAGE_READ)
    const detailRes = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}`,
      headers: { cookie: memberACookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const data = detailRes.json().data;

    // Edition bibliographic inheritance vs explicit values
    const ed = data.manifestations.find(
      (m: { id: string }) => m.id === editionId,
    );
    expect(ed.bibliographic.title).toEqual({
      value: "Lantern Test Book",
      source: "inherited",
      inheritedFrom: "work",
    });
    expect(ed.bibliographic.publisher).toEqual({
      value: "Northstar Press",
      source: "explicit",
    });
    expect(ed.bibliographic.pageCount).toEqual({
      value: 412,
      source: "explicit",
    });
    expect(ed.identifiers.map((i: { type: string }) => i.type).sort()).toEqual([
      "asin",
      "isbn13",
    ]);

    // Create a second blank edition and verify edition IDs/publisher are NEVER inherited from Work
    const createEd = await app.inject({
      method: "POST",
      url: `/api/v1/books/${bookSlug}/editions`,
      headers: {
        cookie: memberACookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { label: "Unattributed Edition" },
    });
    expect(createEd.statusCode).toBe(201);
    const blankEdId = createEd.json().data.id;

    const detail2 = (
      await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}`,
        headers: { cookie: memberACookie },
      })
    ).json().data;
    const blankEd = detail2.manifestations.find(
      (m: { id: string }) => m.id === blankEdId,
    );
    expect(blankEd.bibliographic.title.source).toBe("inherited");
    expect(blankEd.bibliographic.publisher).toEqual({
      value: null,
      source: "missing",
    });
    expect(blankEd.identifiers).toEqual([]);

    // Technical facts for ALL 3 formats (EPUB, PDF, CBZ) + no path leak for member
    const epubRep = data.representations.find(
      (r: { id: string }) => r.id === epubRepId,
    );
    const pdfRep = data.representations.find(
      (r: { id: string }) => r.id === pdfRepId,
    );
    const cbzRep = data.representations.find(
      (r: { id: string }) => r.id === readonlyRepId,
    );
    expect(epubRep.technical.inAppReaderSupported).toBe(true);
    expect(epubRep.files[0].relativePath).toBeUndefined();
    expect(epubRep.files[0].checksum).toBeUndefined();
    expect(epubRep.technical.checksum).toBeUndefined();
    expect(pdfRep.technical.pdfVersion).toBe("1.7");
    expect(pdfRep.technical.pageCount).toBe(42);
    expect(pdfRep.technical.inAppReaderSupported).toBe(true);
    expect(cbzRep.technical.imageCount).toBe(2);
    expect(cbzRep.technical.inAppReaderSupported).toBe(false);

    // Read-only user (BOOKS_READ without BOOKS_WRITE or STORAGE_READ) receives
    // complete bibliographic and format info in read-only mode, without storage paths/checksums
    const kidDetailRes = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}`,
      headers: { cookie: kidCookie },
    });
    expect(kidDetailRes.statusCode).toBe(200);
    const kidDetail = kidDetailRes.json().data;
    const kidEpub = kidDetail.representations.find(
      (r: { id: string }) => r.id === epubRepId,
    );
    expect(kidDetail.manifestations.length).toBeGreaterThanOrEqual(1);
    expect(kidEpub.technical.inAppReaderSupported).toBe(true);
    expect(kidEpub.files[0].relativePath).toBeUndefined();
    expect(kidEpub.files[0].storageLocationName).toBeUndefined();
    expect(kidEpub.files[0].checksum).toBeUndefined();
    expect(kidEpub.technical.checksum).toBeUndefined();

    // Read-only user is blocked (403) from representation impact preview and edition/representation mutations
    const kidImpact = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/representations/${epubRepId}/impact`,
      headers: { cookie: kidCookie },
    });
    expect(kidImpact.statusCode).toBe(403);

    const kidEditEdition = await app.inject({
      method: "PATCH",
      url: `/api/v1/books/${bookSlug}/editions/${editionId}`,
      headers: {
        cookie: kidCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { publisher: "Unauthorized Press" },
    });
    expect(kidEditEdition.statusCode).toBe(403);

    const kidRemoveRep = await app.inject({
      method: "DELETE",
      url: `/api/v1/books/${bookSlug}/representations/${epubRepId}`,
      headers: {
        cookie: kidCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { deleteUnderlyingFiles: false },
    });
    expect(kidRemoveRep.statusCode).toBe(403);

    // Admin with STORAGE_READ gets storage location metadata and checksum
    const adminDetail = (
      await app.inject({
        method: "GET",
        url: `/api/v1/books/${bookSlug}`,
        headers: { cookie: adminCookie },
      })
    ).json().data;
    const adminEpub = adminDetail.representations.find(
      (r: { id: string }) => r.id === epubRepId,
    );
    expect(adminEpub.files[0].relativePath).toBe("lantern.epub");
    expect(adminEpub.files[0].storageLocationName).toBe("Managed Test Volume");
    expect(adminEpub.files[0].checksum).toBe("sha-epub-1");

    // Verify EPUB technical metadata is cached in DB so repeat GET does not unzip
    const db = createDb(pool);
    const cachedRow = await db.query.fileTechnicalMetadata.findFirst({
      where: eq(schema.fileTechnicalMetadata.fileId, epubFileId),
    });
    expect(cachedRow?.payload?.epubVersion).toBeTruthy();
    expect(typeof cachedRow?.payload?.mediaOverlays).toBe("boolean");

    // Reading analytics computed from real sessions
    expect(data.readingAnalytics.qualifiedSessionsCount).toBe(1);
    expect(data.readingAnalytics.totalActiveSeconds).toBe(900);
  });

  it("supports privacy-safe impact preview, safe representation replacement without locator migration, and read-only safe removal", async () => {
    // 1. Member A impact preview shows ONLY Member A's own counts (not Member B's!)
    const impactA = await app.inject({
      method: "GET",
      url: `/api/v1/books/${bookSlug}/representations/${epubRepId}/impact`,
      headers: { cookie: memberACookie },
    });
    expect(impactA.statusCode).toBe(200);
    const imp = impactA.json().data;
    expect(imp.ownImpact.hasReadingProgress).toBe(true);
    expect(imp.ownImpact.readingSessionsCount).toBe(1);
    expect(imp.ownImpact.bookmarksCount).toBe(1);
    expect(imp.otherUsersHaveActivity).toBeUndefined(); // non-storage-write never sees other users flag
    expect(imp.preservation.parentWorkPreserved).toBe(true);
    expect(imp.preservation.ownPhysicalCopiesCount).toBe(1);

    // 2. Replace EPUB representation with a new EPUB via existing unassociated file ID
    const newEpubBytes = await buildMinimalEpub({
      title: "Lantern Revised",
      authors: ["Clara Vance"],
    });
    await fs.writeFile(path.join(storageRoot, "lantern-v2.epub"), newEpubBytes);
    const newFileId = generateId();
    const db = createDb(pool);
    await db.insert(schema.files).values({
      id: newFileId,
      storageLocationId: managedStorageId,
      relativePath: "lantern-v2.epub",
      size: newEpubBytes.length,
      mediaType: "application/epub+zip",
      checksum: "sha-epub-2",
    });

    const replaceRes = await app.inject({
      method: "POST",
      url: `/api/v1/books/${bookSlug}/representations/${epubRepId}/replace`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { fileId: newFileId, deletePreviousFiles: false },
    });
    expect(replaceRes.statusCode).toBe(200);
    const repResult = replaceRes.json().data;
    expect(repResult.previousRepresentationId).toBe(epubRepId);
    expect(repResult.newRepresentationId).not.toBe(epubRepId);
    expect(repResult.sameFormat).toBe(true);
    expect(repResult.locatorMigrationSkipped).toBe(true);

    // Verify historical reading progress, sessions, and bookmarks remain intact on old repId (NEVER migrated, NEVER wiped!)
    const oldProgress = await db
      .select()
      .from(schema.representationProgress)
      .where(eq(schema.representationProgress.representationId, epubRepId));
    expect(oldProgress.length).toBe(2);
    const newProgress = await db
      .select()
      .from(schema.representationProgress)
      .where(
        eq(
          schema.representationProgress.representationId,
          repResult.newRepresentationId,
        ),
      );
    expect(newProgress.length).toBe(0); // Never silently migrated!

    // Old file still exists on disk because deletePreviousFiles was false
    await expect(
      fs.stat(path.join(storageRoot, "lantern.epub")),
    ).resolves.toBeTruthy();

    // 3. Member cannot delete underlying file (no STORAGE_WRITE)
    const memberDeleteFile = await app.inject({
      method: "DELETE",
      url: `/api/v1/books/${bookSlug}/representations/${pdfRepId}`,
      headers: {
        cookie: memberACookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { deleteUnderlyingFiles: true },
    });
    expect(memberDeleteFile.statusCode).toBe(403);

    // 4. Kid cannot remove representation at all
    const kidRemove = await app.inject({
      method: "DELETE",
      url: `/api/v1/books/${bookSlug}/representations/${pdfRepId}`,
      headers: {
        cookie: kidCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { deleteUnderlyingFiles: false },
    });
    expect(kidRemove.statusCode).toBe(403);

    // 5. Removing read-only representation with deleteUnderlyingFiles=true skips disk deletion safely
    const roRemove = await app.inject({
      method: "DELETE",
      url: `/api/v1/books/${bookSlug}/representations/${readonlyRepId}`,
      headers: {
        cookie: adminCookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { deleteUnderlyingFiles: true },
    });
    expect(roRemove.statusCode).toBe(200);
    expect(roRemove.json().data.deletedFileIds).toEqual([]);
    expect(roRemove.json().data.skippedFileDeletions[0].reason).toContain(
      "read-only",
    );
    await expect(
      fs.stat(path.join(readonlyRoot, "archive.cbz")),
    ).resolves.toBeTruthy();
  });

  it("supports SQL-backed pagination, sort=author, user-scoped Series & Genres, and independent favorites vs release tracking", async () => {
    // Reject malformed cursor with 400
    const badCursor = await app.inject({
      method: "GET",
      url: "/api/v1/books?cursor=not-a-number",
      headers: { cookie: memberACookie },
    });
    expect(badCursor.statusCode).toBe(400);

    // Sort by author with availability=all returns Aaron Author before Clara Vance
    const sorted = await app.inject({
      method: "GET",
      url: "/api/v1/books?availability=all&sort=author&order=asc&page=1&limit=10",
      headers: { cookie: memberACookie },
    });
    expect(sorted.statusCode).toBe(200);
    const body = sorted.json();
    expect(body.page.page).toBe(1);
    expect(body.page.total).toBeGreaterThanOrEqual(2);
    const titles = body.data.map((b: { title: string }) => b.title);
    expect(titles.indexOf("Lantern Two (Physical)")).toBeLessThan(
      titles.indexOf("Lantern Test Book"),
    );

    // Series favorite vs release tracking are completely independent
    const favSeries = await app.inject({
      method: "PUT",
      url: `/api/v1/books/series/${seriesId}/favorite`,
      headers: {
        cookie: memberACookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { favorite: true },
    });
    expect(favSeries.statusCode).toBe(200);

    const seriesDetail = (
      await app.inject({
        method: "GET",
        url: `/api/v1/books/series/${seriesId}`,
        headers: { cookie: memberACookie },
      })
    ).json().data;
    expect(seriesDetail.favorite).toBe(true);
    expect(seriesDetail.tracked).toBe(false); // Favoriting must NOT auto-track!
    expect(seriesDetail.accessibleBooksCount).toBe(2); // Includes physical-only book 2!

    const trackSeries = await app.inject({
      method: "PUT",
      url: `/api/v1/books/series/${seriesId}/track`,
      headers: {
        cookie: memberACookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { tracked: true },
    });
    expect(trackSeries.statusCode).toBe(200);

    // Canonical People release tracking independent of favorite
    const trackAuthor = await app.inject({
      method: "PUT",
      url: `/api/v1/people/${personSlug}/track`,
      headers: {
        cookie: memberACookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { tracked: true },
    });
    expect(trackAuthor.statusCode).toBe(200);

    const authorProfile = (
      await app.inject({
        method: "GET",
        url: `/api/v1/people/${personSlug}`,
        headers: { cookie: memberACookie },
      })
    ).json().data;
    expect(authorProfile.tracked).toBe(true);
    expect(authorProfile.favorite).toBe(false);

    // Paginated user-scoped Genres endpoint
    const genresRes = await app.inject({
      method: "GET",
      url: "/api/v1/books/genres?page=1&limit=10",
      headers: { cookie: memberACookie },
    });
    expect(genresRes.statusCode).toBe(200);
    expect(
      genresRes.json().data.some((g: { name: string }) => g.name === "Fantasy"),
    ).toBe(true);
  });

  it("allows ordinary BOOKS_READ-only users (even without FILES_READ) to manage personal state while blocking shared edits and other users' records", async () => {
    const sfx = generateId().slice(0, 8);
    const readerRoleId = generateId();
    await ctx.db.insert(schema.roles).values({
      id: readerRoleId,
      name: `reader_only_${sfx}`,
      description: "Test BOOKS_READ-only role",
    });
    const [booksReadPerm] = await ctx.db
      .select({ id: schema.permissions.id })
      .from(schema.permissions)
      .where(eq(schema.permissions.key, "books.read"));
    expect(booksReadPerm).toBeTruthy();
    await ctx.db.insert(schema.rolePermissions).values({
      roleId: readerRoleId,
      permissionId: booksReadPerm.id,
    });

    const readerUser = await createUser(
      `reader-only-${sfx}@test.local`,
      `readeronly${sfx}`,
      `reader_only_${sfx}`,
    );
    await ctx.db
      .insert(schema.libraryMemberships)
      .values({
        userId: readerUser.id,
        targetType: "book",
        targetId: bookId,
      })
      .onConflictDoNothing();

    const headers = {
      cookie: readerUser.cookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    // 1. Personal favorite, rating, review, status, position, journal, bookmark, annotation, tags, tracking all succeed
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/books/${bookSlug}/favorite`,
          headers,
          payload: { favorite: true },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/books/${bookSlug}/rating`,
          headers,
          payload: { rating: 4 },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/books/${bookSlug}/review`,
          headers,
          payload: { summary: "Draft review by ordinary reader" },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/books/${bookSlug}/review/finalize`,
          headers,
          payload: {
            finalRating: 4.5,
            review: "Final review by ordinary reader",
          },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/v1/books/${bookSlug}/review`,
          headers: {
            cookie: readerUser.cookie,
            origin: "http://localhost:5173",
          },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/books/${bookSlug}/reading-status`,
          headers,
          payload: { status: "reading" },
        })
      ).statusCode,
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/books/${bookSlug}/reading-positions`,
          headers,
          payload: { position: { kind: "percentage", value: 35 } },
        })
      ).statusCode,
    ).toBe(200);

    const journalCreate = await app.inject({
      method: "POST",
      url: `/api/v1/books/${bookSlug}/journal-entries`,
      headers,
      payload: { kind: "note", content: "Personal thought" },
    });
    expect(journalCreate.statusCode).toBe(201);
    const entryId = journalCreate.json().data.id as string;

    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/api/v1/books/${bookSlug}/journal-entries/${entryId}`,
          headers,
          payload: { content: "Updated thought" },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/v1/books/${bookSlug}/journal-entries/${entryId}`,
          headers: {
            cookie: readerUser.cookie,
            origin: "http://localhost:5173",
          },
        })
      ).statusCode,
    ).toBe(200);

    const bookmarkCreate = await app.inject({
      method: "POST",
      url: `/api/v1/books/${bookSlug}/bookmarks`,
      headers,
      payload: { label: "Ch 1", locator: { href: "ch1.xhtml" } },
    });
    expect(bookmarkCreate.statusCode).toBe(201);

    const annotationCreate = await app.inject({
      method: "POST",
      url: `/api/v1/books/${bookSlug}/annotations`,
      headers,
      payload: {
        locator: { href: "ch1.xhtml" },
        highlightText: "Quote",
        note: "My note",
      },
    });
    expect(annotationCreate.statusCode).toBe(201);

    // Personal tags work without FILES_READ
    await ctx.search.upsert({
      entityType: "book",
      entityId: bookId,
      title: "Lantern Test Book",
    });
    const tagsPut = await app.inject({
      method: "PUT",
      url: "/api/v1/search/tags",
      headers,
      payload: { type: "book", id: bookId, tags: ["weekend-read"] },
    });
    expect(tagsPut.statusCode).toBe(200);
    expect(tagsPut.json().data.tags).toEqual(["weekend-read"]);

    const tagsGet = await app.inject({
      method: "GET",
      url: `/api/v1/search/tags?type=book&id=${bookId}`,
      headers: { cookie: readerUser.cookie },
    });
    expect(tagsGet.statusCode).toBe(200);
    expect(tagsGet.json().data.personalTags).toEqual(["weekend-read"]);

    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/books/series/${seriesId}/track`,
          headers,
          payload: { tracked: true },
        })
      ).statusCode,
    ).toBe(200);

    // 2. Shared metadata/edition edits remain forbidden (403)
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: `/api/v1/books/${bookSlug}`,
          headers,
          payload: { title: "Unauthorized Rename" },
        })
      ).statusCode,
    ).toBe(403);

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/books/${bookSlug}/editions`,
          headers,
          payload: { editionTitle: "Unauthorized Edition" },
        })
      ).statusCode,
    ).toBe(403);

    // 3. Cannot mutate another user's personal records
    const memberAJournal = await app.inject({
      method: "POST",
      url: `/api/v1/books/${bookSlug}/journal-entries`,
      headers: {
        cookie: memberACookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { kind: "note", content: "Member A private note" },
    });
    expect(memberAJournal.statusCode).toBe(201);
    const memberAEntryId = memberAJournal.json().data.id as string;

    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `/api/v1/books/${bookSlug}/journal-entries/${memberAEntryId}`,
          headers: {
            cookie: readerUser.cookie,
            origin: "http://localhost:5173",
          },
        })
      ).statusCode,
    ).toBe(404);
  });

  it("excludes finished and abandoned works from Continue Reading while keeping active rereads", async () => {
    const headers = {
      cookie: memberACookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    // Start reading & record progress -> appears in view=continue
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/books/${bookSlug}/reading-status`,
          headers,
          payload: { status: "reading" },
        })
      ).statusCode,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/books/${bookSlug}/reading-positions`,
          headers,
          payload: { position: { kind: "percentage", value: 42 } },
        })
      ).statusCode,
    ).toBe(200);

    const listActive = (
      await app.inject({
        method: "GET",
        url: "/api/v1/books?view=continue&availability=all&limit=50",
        headers: { cookie: memberACookie },
      })
    ).json();
    expect(listActive.data.some((b: { id: string }) => b.id === bookId)).toBe(
      true,
    );

    // Mark finished -> must NOT appear in view=continue even though progress exists
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/books/${bookSlug}/reading-status`,
          headers,
          payload: { status: "finished" },
        })
      ).statusCode,
    ).toBe(200);

    const listFinished = (
      await app.inject({
        method: "GET",
        url: "/api/v1/books?view=continue&availability=all&limit=50",
        headers: { cookie: memberACookie },
      })
    ).json();
    expect(listFinished.data.some((b: { id: string }) => b.id === bookId)).toBe(
      false,
    );

    // Start an active reread -> MUST appear in view=continue again
    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/books/${bookSlug}/reading-history/occurrences`,
          headers,
          payload: { status: "reading" },
        })
      ).statusCode,
    ).toBe(201);

    const listReread = (
      await app.inject({
        method: "GET",
        url: "/api/v1/books?view=continue&availability=all&limit=50",
        headers: { cookie: memberACookie },
      })
    ).json();
    expect(listReread.data.some((b: { id: string }) => b.id === bookId)).toBe(
      true,
    );

    // Mark abandoned -> must NOT appear in view=continue
    expect(
      (
        await app.inject({
          method: "PUT",
          url: `/api/v1/books/${bookSlug}/reading-status`,
          headers,
          payload: { status: "abandoned" },
        })
      ).statusCode,
    ).toBe(200);

    const listAbandoned = (
      await app.inject({
        method: "GET",
        url: "/api/v1/books?view=continue&availability=all&limit=50",
        headers: { cookie: memberACookie },
      })
    ).json();
    expect(
      listAbandoned.data.some((b: { id: string }) => b.id === bookId),
    ).toBe(false);
  });
});
