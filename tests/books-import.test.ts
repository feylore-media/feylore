import { configureIndexedImport } from "./helpers/indexed-import.js";
import { testDatabaseUrl } from "./helpers/test-database.js";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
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
import { runLibraryAssociate } from "../src/server/modules/jobs/service.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { BOOK_IMPORT_FILE_LIMIT } from "../src/shared/books.js";

const DATABASE_URL = testDatabaseUrl();

describe("Books import", () => {
  let app: Awaited<ReturnType<typeof buildApp>>["app"];
  let pool: Awaited<ReturnType<typeof buildApp>>["pool"];
  let ctx: Awaited<ReturnType<typeof buildApp>>["ctx"];
  let cookie = "";
  let userId = "";
  let storageRoot = "";
  let storageId = "";
  let epubFileId = "";
  let txtFileId = "";
  let intake: Awaited<ReturnType<typeof configureIndexedImport>>;
  let setupPool: ReturnType<typeof createPool>;

  beforeAll(async () => {
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.NODE_ENV = "test";
    process.env.SESSION_SECRET = "test-session-secret-min-16-chars";
    storageRoot = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-import-"));
    process.env.STORAGE_ROOT = storageRoot;

    pool = createPool(DATABASE_URL);
    setupPool = pool;
    const db = createDb(pool);
    await migrate(db, { migrationsFolder: "./drizzle" });
    await seed(db);

    storageId = generateId();
    await db.insert(schema.storageLocations).values({
      id: storageId,
      name: "Import Test",
      kind: "managed",
      rootPath: storageRoot,
    });

    const built = await buildApp();
    app = built.app;
    pool = built.pool;
    ctx = built.ctx;
    await ctx.files.loadStorageLocations();
    await ctx.jobs.start();

    userId = generateId();
    await db
      .delete(schema.users)
      .where(eq(schema.users.email, "import@test.local"));
    await db.insert(schema.users).values({
      id: userId,
      email: "import@test.local",
      displayNameNormalized: `test-${Math.random().toString(36).slice(2, 10)}`,
      discriminator: "2017",
      profileHandle: "importuser",
      displayName: "Import User",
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

    intake = await configureIndexedImport(ctx, userId, storageId, "books");
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: {
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { email: "import@test.local", password: "password123" },
    });
    cookie = login.headers["set-cookie"]?.toString() ?? "";

    const epubBuffer = await buildMinimalEpub({ title: "Import Test EPUB" });
    const epubPath = "import-test.epub";
    await fs.writeFile(path.join(storageRoot, epubPath), epubBuffer);
    epubFileId = generateId();
    await db.insert(schema.files).values({
      id: epubFileId,
      storageLocationId: storageId,
      relativePath: epubPath,
      size: epubBuffer.length,
      mediaType: "application/epub+zip",
    });

    const txtPath = "notes.txt";
    await fs.writeFile(path.join(storageRoot, txtPath), "not a book");
    txtFileId = generateId();
    await db.insert(schema.files).values({
      id: txtFileId,
      storageLocationId: storageId,
      relativePath: txtPath,
      size: 8,
      mediaType: "text/plain",
    });
  }, 60000);

  afterAll(async () => {
    if (intake)
      await pool.query("DELETE FROM library_watch_roots WHERE id=$1", [
        intake.rootId,
      ]);
    await app?.close();
    await setupPool?.end();
    if (intake)
      await fs.rm(intake.destinationRoot, { recursive: true, force: true });
    await fs.rm(storageRoot, { recursive: true, force: true });
  });

  it("lists unassociated files", async () => {
    for (const fileId of [epubFileId, txtFileId]) {
      const linked = await ctx.db.query.representationFiles.findFirst({
        where: eq(schema.representationFiles.fileId, fileId),
      });
      expect(linked).toBeUndefined();

      const res = await app.inject({
        method: "GET",
        url: `/api/v1/files/${fileId}`,
        headers: { cookie },
      });
      expect(res.statusCode).toBe(200);
    }
  });

  it("POST /books/import registers indexed book files", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/books/import",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { fileIds: [epubFileId], targetLibraryId: intake.libraryId },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.items?.length).toBeGreaterThan(0);
  });

  it("rejects empty fileIds", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/books/import",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { fileIds: [] },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects more than import limit", async () => {
    const tooMany = Array.from({ length: BOOK_IMPORT_FILE_LIMIT + 1 }, () =>
      generateId(),
    );
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/books/import",
      headers: {
        cookie,
        origin: "http://localhost:5173",
        "content-type": "application/json",
      },
      payload: { fileIds: tooMany },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rolls back a movie link when the second follow-up job fails", async () => {
    const fileId = generateId();
    await createDb(pool).insert(schema.files).values({
      id: fileId,
      storageLocationId: storageId,
      relativePath: "Interrupted.mp4",
      mediaType: "video/mp4",
    });
    const original = ctx.jobs.enqueue.bind(ctx.jobs);
    const enqueue = vi
      .spyOn(ctx.jobs, "enqueue")
      .mockImplementation((type, ...args) => {
        if (type === "media.process") throw new Error("interrupted");
        return original(type, ...args);
      });
    try {
      await expect(ctx.movies.associateFile(fileId, userId)).rejects.toThrow(
        "interrupted",
      );
    } finally {
      enqueue.mockRestore();
    }
    expect(await ctx.representations.findByFileId(fileId)).toHaveLength(0);
    const followups = async () =>
      (
        await pool.query(
          "SELECT type FROM job_runs WHERE payload->>'fileId'=$1 ORDER BY type",
          [fileId],
        )
      ).rows;
    expect(await followups()).toEqual([]);
    expect((await ctx.movies.associateFile(fileId, userId)).skipped).toBe(
      false,
    );
    expect((await ctx.movies.associateFile(fileId, userId)).skipped).toBe(true);
    expect(await followups()).toEqual([
      { type: "media.process" },
      { type: "metadata.ingest" },
    ]);
  });

  it("partitions 66 movie files into retry-safe jobs before association", async () => {
    const db = createDb(pool);
    const fileIds = Array.from({ length: 66 }, () => generateId());
    const id = generateId();
    await db.insert(schema.jobRuns).values({
      id,
      type: "library.associate",
      taskKey: id,
      status: "queued",
      payload: { fileIds, userId },
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      await runLibraryAssociate(
        ctx.jobs,
        ctx.books,
        ctx.audiobooks,
        ctx.movies,
        ctx.music,
        db,
        { fileIds, userId, feyloreJobId: id },
      );
      expect((await ctx.jobs.getJob(id))?.status).toBe("completed");
      const jobs = await db
        .select()
        .from(schema.jobRuns)
        .where(eq(schema.jobRuns.parentRunId, id));
      expect(jobs).toHaveLength(2);
      const batches = jobs.map(
        (j) => j.payload as { fileIds: string[]; userId: string },
      );
      expect(
        batches.every((b) => b.fileIds.length <= 64 && b.userId === userId),
      ).toBe(true);
      expect(batches.flatMap((b) => b.fileIds).sort()).toEqual(
        [...fileIds].sort(),
      );
    }
    const url = "/api/v1/jobs/" + id;
    const headers = { cookie, origin: "http://localhost:5173" };
    const read = async () =>
      (await app.inject({ method: "GET", url, headers })).json().data;
    expect((await read()).batchesPending).toBe(true);
    const cancel = await app.inject({
      method: "POST",
      url: url + "/cancel",
      headers,
    });
    expect(cancel.json().data.cancelled).toBe(true);
    expect((await read()).batchesPending).toBeUndefined();
    const children = await db
      .select()
      .from(schema.jobRuns)
      .where(eq(schema.jobRuns.parentRunId, id));
    expect(children.map((c) => c.status)).toEqual(["cancelled", "cancelled"]);
    expect((await ctx.jobs.getJob(id))?.controlState).toBe("stopped");
    expect((await read()).status).toBe("cancelled");
    await expect(
      ctx.jobs.enqueue(
        "library.associate",
        { fileIds: [fileIds[0]], userId },
        { parentRunId: id, operationKey: "late-" + id },
      ),
    ).rejects.toThrow("Association cancelled");
  });

  it("keeps storage batch membership stable on retry and reports a failed child", async () => {
    const db = createDb(pool);
    const id = generateId();
    const payload = { storageLocationId: storageId, userId };
    await db.insert(schema.jobRuns).values({
      id,
      type: "library.associate",
      taskKey: id,
      status: "queued",
      payload,
    });
    const files = Array.from({ length: 60 }, (_, i) => ({
      id: generateId(),
      storageLocationId: storageId,
      relativePath: `snapshot-${id}-${i}.mp4`,
    }));
    await db.insert(schema.files).values(files);
    const associate = () =>
      runLibraryAssociate(
        ctx.jobs,
        ctx.books,
        ctx.audiobooks,
        ctx.movies,
        ctx.music,
        db,
        { ...payload, feyloreJobId: id },
      );
    await associate();
    const original = (await ctx.jobs.getJob(id))?.payload?.fileIds as string[];
    expect(original.length).toBeGreaterThanOrEqual(60);
    expect(original).toEqual(
      expect.arrayContaining(files.map((file) => file.id)),
    );
    const children = await db
      .select()
      .from(schema.jobRuns)
      .where(eq(schema.jobRuns.parentRunId, id));
    expect(children).toHaveLength(2);
    // Keep only the first batch to simulate interruption between commits.
    const last = children.find((c) => c.operationKey?.endsWith(":48"))!;
    await db.delete(schema.jobRuns).where(eq(schema.jobRuns.id, last.id));
    await db.delete(schema.files).where(
      eq(
        schema.files.id,
        original.find((i) => files.some((f) => f.id === i))!,
      ),
    );
    await associate();
    const retried = await db
      .select()
      .from(schema.jobRuns)
      .where(eq(schema.jobRuns.parentRunId, id));
    expect(
      retried.flatMap((c) => c.payload?.fileIds as string[]).sort(),
    ).toEqual(original);
    for (const [i, child] of retried.entries())
      await db
        .update(schema.jobRuns)
        .set({ status: i === 0 ? "failed" : "completed" })
        .where(eq(schema.jobRuns.id, child.id));
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/jobs/" + id,
      headers: { cookie },
    });
    expect(res.json().data).toMatchObject({
      status: "failed",
      dispatchStatus: "completed",
      error: "association_batch_failed",
    });
    await pool.query(
      "DELETE FROM files WHERE storage_location_id=$1 AND starts_with(relative_path,$2)",
      [storageId, "snapshot-" + id],
    );
  });

  it("library.associate creates book with membership and enqueues metadata", async () => {
    const freshEpub = await buildMinimalEpub({ title: "Associate Flow Book" });
    const freshPath = "associate-flow.epub";
    await fs.writeFile(path.join(storageRoot, freshPath), freshEpub);
    const freshFileId = generateId();
    await createDb(pool).insert(schema.files).values({
      id: freshFileId,
      storageLocationId: storageId,
      relativePath: freshPath,
      size: freshEpub.length,
      mediaType: "application/epub+zip",
    });

    const jobId = generateId();
    await createDb(pool)
      .insert(schema.jobRuns)
      .values({
        id: jobId,
        type: "library.associate",
        taskKey: jobId,
        status: "queued",
        payload: { fileIds: [freshFileId], userId },
      });

    await runLibraryAssociate(
      ctx.jobs,
      ctx.books,
      ctx.audiobooks,
      ctx.movies,
      ctx.music,
      createDb(pool),
      {
        fileIds: [freshFileId],
        userId,
        feyloreJobId: jobId,
      },
    );

    const job = await ctx.jobs.getJob(jobId);
    expect(job?.status).toBe("completed");

    const reps = await ctx.representations.findByFileId(freshFileId);
    expect(reps.length).toBe(1);

    const manifestation = await createDb(
      pool,
    ).query.creativeWorkManifestations.findFirst({
      where: eq(
        schema.creativeWorkManifestations.id,
        reps[0]!.manifestationId!,
      ),
    });
    const expression = manifestation
      ? await createDb(pool).query.creativeWorkExpressions.findFirst({
          where: eq(
            schema.creativeWorkExpressions.id,
            manifestation.expressionId,
          ),
        })
      : undefined;
    const book = expression
      ? await createDb(pool).query.books.findFirst({
          where: eq(schema.books.id, expression.workId),
        })
      : undefined;
    expect(book?.slugStatus).toBe("pending");
    expect(book?.slug).toBe(book?.id);
    expect(book?.id).toMatch(/^[a-z0-9]{6}$/);

    const membership = await createDb(pool)
      .select()
      .from(schema.libraryMemberships)
      .where(eq(schema.libraryMemberships.userId, userId));
    expect(membership.length).toBeGreaterThan(0);

    const metadataJobs = await createDb(pool)
      .select()
      .from(schema.jobRuns)
      .where(eq(schema.jobRuns.type, "metadata.ingest"));
    expect(metadataJobs.length).toBeGreaterThan(0);
  });

  it("skips non-book format and already-associated file", async () => {
    const firstJobId = generateId();
    await createDb(pool)
      .insert(schema.jobRuns)
      .values({
        id: firstJobId,
        type: "library.associate",
        taskKey: firstJobId,
        status: "queued",
        payload: { fileIds: [epubFileId], userId },
      });
    await runLibraryAssociate(
      ctx.jobs,
      ctx.books,
      ctx.audiobooks,
      ctx.movies,
      ctx.music,
      createDb(pool),
      {
        fileIds: [epubFileId],
        userId,
        feyloreJobId: firstJobId,
      },
    );

    const skipJobId = generateId();
    await createDb(pool)
      .insert(schema.jobRuns)
      .values({
        id: skipJobId,
        type: "library.associate",
        taskKey: skipJobId,
        status: "queued",
        payload: { fileIds: [txtFileId, epubFileId], userId },
      });

    await runLibraryAssociate(
      ctx.jobs,
      ctx.books,
      ctx.audiobooks,
      ctx.movies,
      ctx.music,
      createDb(pool),
      {
        fileIds: [txtFileId, epubFileId],
        userId,
        feyloreJobId: skipJobId,
      },
    );

    const job = await ctx.jobs.getJob(skipJobId);
    expect(job?.status).toBe("completed");
    expect(job?.logExcerpt).toMatch(/skipped 2/);
  });
});
