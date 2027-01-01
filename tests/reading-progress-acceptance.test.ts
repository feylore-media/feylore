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
import {
  epubCfiFromFragment,
  normalizeUriFragment,
  serializeEpubCfiFragment,
} from "../src/shared/reading-position.js";

const DATABASE_URL = testDatabaseUrl();

describe("Shared reading and listening progress acceptance", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let userACookie = "";
  let userBCookie = "";
  let userAId = "";
  let userBId = "";

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    process.env.STORAGE_ROOT = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-progress-accept-"),
    );

    pool = createPool(DATABASE_URL);
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    const built = await buildApp();
    app = built.app;
    ctx = built.ctx;
    pool = built.pool;

    userAId = generateId();
    userBId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "prog-a@test.local"));
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "prog-b@test.local"));

    await db.insert(schema.users).values([
      {
        id: userAId,
        email: "prog-a@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2084",
        profileHandle: "proga",
        displayName: "Progress User A",
        passwordHash: await hash("password123"),
      },
      {
        id: userBId,
        email: "prog-b@test.local",
        displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
        discriminator: "2085",
        profileHandle: "progb",
        displayName: "Progress User B",
        passwordHash: await hash("password123"),
      },
    ]);
    await db
      .insert(schema.userPreferences)
      .values([{ userId: userAId }, { userId: userBId }]);

    const adminRole = await db.query.roles.findFirst({
      where: eq(schema.roles.name, ROLE_NAMES.ADMIN),
    });
    if (adminRole) {
      await db.insert(schema.userRoles).values([
        { userId: userAId, roleId: adminRole.id },
        { userId: userBId, roleId: adminRole.id },
      ]);
    }

    const loginA = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "prog-a@test.local", password: "password123" },
    });
    userACookie = loginA.headers["set-cookie"]?.toString() ?? "";

    const loginB = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "prog-b@test.local", password: "password123" },
    });
    userBCookie = loginB.headers["set-cookie"]?.toString() ?? "";
  }, 60000);

  afterAll(async () => {
    if (pool) await pool.end();
  });

  it("verifies URI fragments, backward vs stale concurrency, representation switching, rereads, activity dedupe, and user isolation", async () => {
    const db = createDb(pool);
    const headersA = {
      cookie: userACookie,
      origin: "http://localhost:5173",
      "content-type": "application/json",
    };

    // Storyteller URI fragment & Readium CFI roundtrip
    const cfiFrag = serializeEpubCfiFragment("epubcfi(/6/4!/4/2/1:0)");
    expect(cfiFrag).toBe("epubcfi(/6/4!/4/2/1:0)");
    expect(epubCfiFromFragment(cfiFrag!)).toBe("epubcfi(/6/4!/4/2/1:0)");
    expect(normalizeUriFragment("#t=120")).toBe("t=120");

    // Create Book with two representations (EPUB + PDF)
    const bookRes = await app.inject({
      method: "POST",
      url: "/api/v1/books",
      headers: headersA,
      payload: { title: "Progress Acceptance Book" },
    });
    const book = bookRes.json().data;
    const expression = await db.query.creativeWorkExpressions.findFirst({
      where: eq(schema.creativeWorkExpressions.workId, book.id),
    });
    const manifestation = await db.query.creativeWorkManifestations.findFirst({
      where: eq(schema.creativeWorkManifestations.expressionId, expression!.id),
    });
    const epubRepId = generateId();
    const pdfRepId = generateId();
    await db.insert(schema.representations).values([
      {
        id: epubRepId,
        manifestationId: manifestation!.id,
        format: "epub",
        domainModule: "books",
      },
      {
        id: pdfRepId,
        manifestationId: manifestation!.id,
        format: "pdf",
        domainModule: "books",
      },
    ]);

    // 1. Record native EPUB progress at 65%
    const t1 = "2026-12-29T10:00:00.000Z";
    const p1 = await app.inject({
      method: "PUT",
      url: `/api/v1/books/${book.slug}/progress`,
      headers: headersA,
      payload: {
        representationId: epubRepId,
        clientUpdatedAt: t1,
        idempotencyKey: "k1",
        locator: {
          type: "epub-cfi",
          href: "chapter5.xhtml",
          cfi: "epubcfi(/6/10!/4/2)",
          totalProgression: 0.65,
        },
      },
    });
    expect(p1.statusCode).toBe(200);
    const epubAfterP1 = await ctx.readingProgress.getProgress(
      userAId,
      epubRepId,
    );
    expect(epubAfterP1?.totalProgression).toBe(0.65);

    // 2. Stale concurrent update (earlier timestamp) is rejected
    const t0 = "2026-12-29T09:55:00.000Z";
    const staleRes = await app.inject({
      method: "PUT",
      url: `/api/v1/books/${book.slug}/progress`,
      headers: headersA,
      payload: {
        representationId: epubRepId,
        clientUpdatedAt: t0,
        locator: {
          type: "epub-cfi",
          href: "chapter6.xhtml",
          totalProgression: 0.8,
        },
      },
    });
    expect(staleRes.statusCode).toBe(409);

    // 3. Intentional backward navigation with newer timestamp is accepted
    const t2 = "2026-12-29T10:05:00.000Z";
    const backRes = await app.inject({
      method: "PUT",
      url: `/api/v1/books/${book.slug}/progress`,
      headers: headersA,
      payload: {
        representationId: epubRepId,
        clientUpdatedAt: t2,
        locator: {
          type: "epub-cfi",
          href: "chapter2.xhtml",
          cfi: "epubcfi(/6/4!/2/1)",
          totalProgression: 0.25,
        },
      },
    });
    expect(backRes.statusCode).toBe(200);
    const epubAfterBack = await ctx.readingProgress.getProgress(
      userAId,
      epubRepId,
    );
    expect(epubAfterBack?.totalProgression).toBe(0.25);

    // 4. Switching to PDF representation does NOT silently convert or overwrite PDF position
    const pdfProgressBefore = await ctx.readingProgress.getProgress(
      userAId,
      pdfRepId,
    );
    expect(pdfProgressBefore).toBeNull();

    const pdfPut = await app.inject({
      method: "PUT",
      url: `/api/v1/books/${book.slug}/progress`,
      headers: headersA,
      payload: {
        representationId: pdfRepId,
        clientUpdatedAt: "2026-12-29T10:10:00.000Z",
        locator: {
          type: "pdf-page",
          pageIndex: 11,
          displayPage: 12,
          displayTotalPages: 120,
          viewportOffsetY: 0.4,
          totalProgression: 0.1,
        },
      },
    });
    expect(pdfPut.statusCode).toBe(200);
    // EPUB position remains untouched at 0.25
    const epubAfterPdf = await ctx.readingProgress.getProgress(
      userAId,
      epubRepId,
    );
    expect(epubAfterPdf?.totalProgression).toBe(0.25);

    // 5. Manual physical position coexists in same occurrence without overwriting native EPUB/PDF
    const manualPos = await app.inject({
      method: "POST",
      url: `/api/v1/books/${book.slug}/reading-positions`,
      headers: headersA,
      payload: {
        sourceType: "manual-physical",
        sourceKey: "physical-hardcover",
        mappingQuality: "independent",
        position: { kind: "page", page: 142, totalPages: 320 },
      },
    });
    expect([200, 201]).toContain(manualPos.statusCode);

    const history1 = await ctx.readingHistory.getHistory(
      userAId,
      "book",
      book.id,
    );
    expect(
      history1.record?.currentOccurrence?.positions.length,
    ).toBeGreaterThanOrEqual(3);

    // 6. Complete occurrence 1 and start a reread occurrence 2
    await app.inject({
      method: "PUT",
      url: `/api/v1/books/${book.slug}/reading-status`,
      headers: headersA,
      payload: { status: "finished" },
    });
    const rereadRes = await app.inject({
      method: "POST",
      url: `/api/v1/books/${book.slug}/reading-history/occurrences`,
      headers: headersA,
      payload: { status: "reading" },
    });
    expect([200, 201]).toContain(rereadRes.statusCode);

    const history2 = await ctx.readingHistory.getHistory(
      userAId,
      "book",
      book.id,
    );
    expect(history2.occurrences.length).toBeGreaterThanOrEqual(2);
    // New occurrence starts with empty positions (does not inherit historical positions from occurrence 1)
    expect(history2.record?.currentOccurrence?.positions).toHaveLength(0);

    // 7. Activity deduplication via idempotencyKey and rejection of hidden visibility
    const act1 = await ctx.readingActivity.recordActivity(userAId, epubRepId, {
      locator: { type: "epub-cfi", totalProgression: 0.3 },
      duration: 45,
      idempotencyKey: "act-dedupe-1",
      visibility: "active",
    });
    const act2 = await ctx.readingActivity.recordActivity(userAId, epubRepId, {
      locator: { type: "epub-cfi", totalProgression: 0.3 },
      duration: 45,
      idempotencyKey: "act-dedupe-1",
      visibility: "active",
    });
    expect(act2.activityId).toBe(act1.activityId);
    expect(act2.sessionActiveDuration).toBe(act1.sessionActiveDuration);

    const hiddenAct = await ctx.readingActivity.recordActivity(
      userAId,
      epubRepId,
      {
        locator: { type: "epub-cfi", totalProgression: 0.3 },
        duration: 30,
        visibility: "hidden",
      },
    );
    expect(hiddenAct.sessionActiveDuration).toBe(act1.sessionActiveDuration);

    // 8. User B isolation
    const userBProgress = await app.inject({
      method: "GET",
      url: `/api/v1/books/${book.slug}/progress`,
      headers: { cookie: userBCookie },
    });
    expect([403, 404]).toContain(userBProgress.statusCode);
  });
});
