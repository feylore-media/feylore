import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { hash } from "@node-rs/argon2";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createDb, createPool } from "../src/server/db/client.js";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import * as schema from "../src/server/db/schema.js";
import { seed } from "../src/server/db/seed.js";
import { createContext } from "../src/server/context.js";
import { loadConfig } from "../src/server/config.js";
import { generateId } from "../src/server/security/crypto.js";
import { ROLE_NAMES, PERMISSIONS } from "../src/shared/permissions.js";
import {
  goodreadsImportOptionsSchema,
  goodreadsImportRecordSchema,
} from "../src/shared/goodreads-import.js";
import { runGoodreadsImport } from "../src/server/modules/imports/goodreads-import.js";
import { testDatabaseUrl } from "./helpers/test-database.js";

const DATABASE_URL = testDatabaseUrl();
const defaultOptions = goodreadsImportOptionsSchema.parse({});

describe("Goodreads import service", () => {
  let pool: ReturnType<typeof createPool>;
  let db: ReturnType<typeof createDb>;
  let ctx: ReturnType<typeof createContext>;
  let storageRoot = "";
  let adminId = "";
  let limitedUserId = "";
  let limitedRoleId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "goodreads-test-secret-16-characters";
    storageRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-goodreads-"),
    );
    process.env.STORAGE_ROOT = storageRoot;

    pool = createPool(DATABASE_URL);
    db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);
    ctx = createContext(loadConfig(), db);

    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    if (!adminRole) throw new Error("Admin role seed is missing");
    adminId = await createUser("goodreads-admin", adminRole.id);

    limitedRoleId = generateId();
    await db.insert(schema.roles).values({
      id: limitedRoleId,
      name: `goodreads-limited-${limitedRoleId.slice(0, 8)}`,
      description: "Goodreads import permission fixture",
    });
    const permissionRows = await db
      .select()
      .from(schema.permissions)
      .where(
        and(eq(schema.permissions.key, PERMISSIONS.MEDIA_IMPORT_COLLECTION)),
      );
    const referencePermission = await db.query.permissions.findFirst({
      where: eq(schema.permissions.key, PERMISSIONS.MEDIA_REFERENCE_CREATE),
    });
    await db
      .insert(schema.rolePermissions)
      .values(
        [permissionRows[0]?.id, referencePermission?.id]
          .filter((id): id is string => Boolean(id))
          .map((permissionId) => ({ roleId: limitedRoleId, permissionId })),
      );
    limitedUserId = await createUser("goodreads-limited", limitedRoleId);
  }, 60_000);

  async function createUser(username: string, roleId: string): Promise<string> {
    const userId = generateId();
    await db.insert(schema.users).values({
      id: userId,
      email: `${username}@test.local`,
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "7016",
      profileHandle: username,
      displayName: username,
      passwordHash: await hash("password123"),
    });
    await db.insert(schema.userRoles).values({ userId, roleId });
    await db.insert(schema.userPreferences).values({ userId });
    return userId;
  }

  afterAll(async () => {
    await pool?.end();
    if (storageRoot) await fs.rm(storageRoot, { recursive: true, force: true });
  });

  it("imports personal data and is idempotent on repeated CSV records", async () => {
    const workId = await ctx.books.createBook({
      title: "Original Local Title",
      authors: ["Original Author"],
    });
    const manifestation = await db.query.creativeWorkManifestations.findFirst({
      where: eq(
        schema.creativeWorkManifestations.expressionId,
        (await db.query.creativeWorkExpressions.findFirst({
          where: and(
            eq(schema.creativeWorkExpressions.workType, "book"),
            eq(schema.creativeWorkExpressions.workId, workId),
          ),
        }))!.id,
      ),
    });
    if (!manifestation) throw new Error("Book manifestation was not created");
    await db
      .update(schema.creativeWorkManifestations)
      .set({ externalIdType: "isbn13", externalId: "9780306406157" })
      .where(eq(schema.creativeWorkManifestations.id, manifestation.id));

    const record = goodreadsImportRecordSchema.parse({
      rowNumber: 2,
      goodreadsId: "goodreads-101",
      title: "Imported Book Title",
      authors: ["Imported Author"],
      isbn10: null,
      isbn13: "9780306406157",
      publisher: "Fixture Press",
      binding: "Hardcover",
      pages: 321,
      publicationYear: 2020,
      originalPublicationYear: 1998,
      rating: 4,
      review: "A private imported review",
      privateNotes: "A private Goodreads note",
      dateRead: "2025-03-04",
      dateAdded: "2024-01-02",
      exclusiveShelf: "read",
      customShelves: ["favorites"],
      readCount: 2,
      ownedCopies: 2,
    });
    const input = {
      jobId: generateId(),
      userId: adminId,
      records: [record],
      options: { ...defaultOptions, physicalOwnership: true },
      signal: new AbortController().signal,
    };

    expect(await runGoodreadsImport(ctx, input)).toMatchObject({
      processed: 1,
      matched: 1,
      created: 0,
      skipped: 0,
      failed: 0,
    });
    expect(await runGoodreadsImport(ctx, input)).toMatchObject({
      processed: 1,
      matched: 1,
      created: 0,
      skipped: 0,
      failed: 0,
    });

    expect((await ctx.books.getBook(workId)).title).toBe("Imported Book Title");
    expect(await ctx.userState.getRating(adminId, "book", workId)).toBe(4);
    expect((await ctx.reviews.getReview(adminId, workId))?.review).toBe(
      "A private imported review",
    );
    const history = await ctx.readingHistory.getHistory(
      adminId,
      "book",
      workId,
    );
    expect(history.occurrences).toHaveLength(2);
    expect(history.record?.completedReadCount).toBe(2);
    expect(history.occurrences.some((item) => item.completedAt !== null)).toBe(
      true,
    );

    const importedIdentity = await db.query.metadataRecords.findFirst({
      where: and(
        eq(schema.metadataRecords.providerKey, "goodreads.import"),
        eq(schema.metadataRecords.subjectId, workId),
      ),
    });
    expect(importedIdentity?.payload.goodreadsBookIds).toEqual([
      "goodreads-101",
    ]);

    const shelf = await db.query.shelves.findFirst({
      where: and(
        eq(schema.shelves.ownerUserId, adminId),
        eq(schema.shelves.name, "favorites"),
      ),
    });
    expect(shelf).toBeDefined();
    const shelfMemberships = await db
      .select()
      .from(schema.shelfItems)
      .where(
        and(
          eq(schema.shelfItems.shelfId, shelf!.id),
          eq(schema.shelfItems.subjectId, workId),
        ),
      );
    expect(shelfMemberships).toHaveLength(1);

    const notes = await db
      .select()
      .from(schema.journalEntries)
      .where(
        and(
          eq(schema.journalEntries.userId, adminId),
          eq(schema.journalEntries.subjectId, workId),
          eq(schema.journalEntries.sourceType, "goodreads"),
        ),
      );
    expect(notes).toHaveLength(1);
    expect(notes[0]?.content).toBe("A private Goodreads note");

    const copies = await db.$client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM physical_copies pc
       JOIN physical_holdings ph ON ph.id = pc.holding_id
       WHERE ph.user_id = $1 AND ph.work_id = $2`,
      [adminId, workId],
    );
    expect(Number(copies.rows[0]?.count)).toBe(2);
  });

  it("keeps reading status and physical ownership options distinct", async () => {
    const currentRecord = goodreadsImportRecordSchema.parse({
      rowNumber: 3,
      goodreadsId: "goodreads-102",
      title: "Currently Reading Work",
      authors: [],
      isbn10: null,
      isbn13: null,
      publisher: null,
      binding: null,
      pages: null,
      publicationYear: null,
      originalPublicationYear: null,
      rating: null,
      review: null,
      privateNotes: null,
      dateRead: null,
      dateAdded: null,
      exclusiveShelf: "currently-reading",
      customShelves: [],
      readCount: null,
      ownedCopies: 3,
    });
    const currentResult = await runGoodreadsImport(ctx, {
      jobId: generateId(),
      userId: adminId,
      records: [currentRecord],
      options: {
        ...defaultOptions,
        metadata: false,
        ratingsReviews: false,
        shelves: false,
        journalNotes: false,
        physicalOwnership: false,
      },
      signal: new AbortController().signal,
    });
    expect(currentResult.created).toBe(1);

    const currentWork = await db.query.metadataRecords.findFirst({
      where: and(
        eq(schema.metadataRecords.providerKey, "goodreads.import"),
        eq(schema.metadataRecords.externalId, "goodreads-102"),
      ),
    });
    const history = await ctx.readingHistory.getHistory(
      adminId,
      "book",
      currentWork!.subjectId!,
    );
    expect(history.record?.status).toBe("reading");
    expect(history.record?.currentOccurrence?.startedAt).toBeNull();
    expect(history.record?.currentOccurrence?.positions).toEqual([]);
    const copies = await db.$client.query<{ count: string }>(
      `SELECT count(*)::text AS count
       FROM physical_copies pc
       JOIN physical_holdings ph ON ph.id = pc.holding_id
       WHERE ph.user_id = $1 AND ph.work_id = $2`,
      [adminId, currentWork!.subjectId],
    );
    expect(Number(copies.rows[0]?.count)).toBe(0);

    const limitedRecord = goodreadsImportRecordSchema.parse({
      ...currentRecord,
      rowNumber: 4,
      goodreadsId: "goodreads-103",
      title: "Reference Without Upload Permission",
      exclusiveShelf: null,
      ownedCopies: 0,
    });
    const limitedResult = await runGoodreadsImport(ctx, {
      jobId: generateId(),
      userId: limitedUserId,
      records: [limitedRecord],
      options: {
        ...defaultOptions,
        metadata: false,
        ratingsReviews: false,
        readingHistory: false,
        shelves: false,
        journalNotes: false,
        unmatchedHandling: "reference",
      },
      signal: new AbortController().signal,
    });
    expect(limitedResult.created).toBe(1);
  });

  it("requires physical-management permission before processing an ownership import", async () => {
    const record = goodreadsImportRecordSchema.parse({
      rowNumber: 5,
      goodreadsId: "goodreads-104",
      title: "Physical Permission Check",
      authors: [],
      isbn10: null,
      isbn13: null,
      publisher: null,
      binding: null,
      pages: null,
      publicationYear: null,
      originalPublicationYear: null,
      rating: null,
      review: null,
      privateNotes: null,
      dateRead: null,
      dateAdded: null,
      exclusiveShelf: null,
      customShelves: [],
      readCount: null,
      ownedCopies: 1,
    });
    await expect(
      runGoodreadsImport(ctx, {
        jobId: generateId(),
        userId: limitedUserId,
        records: [record],
        options: { ...defaultOptions, physicalOwnership: true },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("Physical management permission was revoked");
  });
});
