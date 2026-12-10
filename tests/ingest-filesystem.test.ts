import { vi, describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import * as schema from "../src/server/db/schema.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";

describe("Ingest filesystem", () => {
  let testCtx: IngestTestContext;

  beforeAll(async () => {
    testCtx = await createIngestTestContext("ingest-fs@test.local", true);
  });

  afterAll(async () => {
    await destroyIngestTestContext(testCtx);
  });

  it("discovers nested paths and organizes to library (not mirroring ingest tree)", async () => {
    const providerFetch = vi.spyOn(testCtx.ctx.metadata, "refreshMetadata");
    const ingestLoc = await testCtx.ctx.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.id, testCtx.ingestStorageId),
    });
    const nestedPath = path.join(
      ingestLoc!.rootPath,
      "incoming",
      "2026",
      "nested-book.epub",
    );
    await fs.mkdir(path.dirname(nestedPath), { recursive: true });
    const original = await buildMinimalEpub({ title: "Nested Ingest Book" });
    await fs.writeFile(nestedPath, original);

    const result = await testCtx.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: testCtx.ingestRootId,
      storageLocationId: testCtx.ingestStorageId,
      relativePath: "incoming/2026/nested-book.epub",
      originalFilename: "nested-book.epub",
      size: (await fs.stat(nestedPath)).size,
    });

    await vi.waitFor(
      async () => {
        const row = await testCtx.ctx.ingest.items.getById(result.item.id);
        expect(row?.status).toBe("completed");
      },
      { timeout: 15000 },
    );
    expect(await fs.readFile(nestedPath)).toEqual(original);

    const item = await testCtx.ctx.ingest.items.getById(result.item.id);
    expect(item?.status).toBe("completed");
    expect(item?.terminalState).toBeNull();
    const persisted = await testCtx.pool.query(
      "SELECT stage,outcome FROM ingestion_stage_attempts WHERE item_id=$1 ORDER BY started_at,id",
      [item!.id],
    );
    expect(persisted.rows).toHaveLength(10);
    expect(
      persisted.rows
        .filter((row) => row.outcome === "skipped")
        .map((row) => row.stage),
    ).toEqual(["conversion", "enhancement"]);
    expect(
      persisted.rows.every((row) =>
        ["completed", "skipped"].includes(row.outcome),
      ),
    ).toBe(true);
    expect(providerFetch).not.toHaveBeenCalled();
    providerFetch.mockRestore();
    expect(item?.destinationRelativePath).not.toContain("incoming/2026");

    const file = await testCtx.ctx.files.getFile(item!.fileId!);
    expect(file.storageLocationId).toBe(testCtx.libraryStorageId);
    const adapter = testCtx.ctx.files
      .getStorageService()
      .getAdapter(file.storageLocationId);
    expect(await adapter.exists(file.relativePath)).toBe(true);
    await vi.waitFor(
      async () => {
        const cleanup = await testCtx.pool.query(
          "SELECT status FROM job_runs WHERE type='ingest.cleanup' AND operation_key=$1",
          ["cleanup:" + item!.id],
        );
        expect(cleanup.rows[0]?.status).toBe("completed");
      },
      { timeout: 15000 },
    );
  });

  it("reconciling the same source identity twice creates one item", async () => {
    const ingestLoc = await testCtx.ctx.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.id, testCtx.ingestStorageId),
    });
    const epubPath = path.join(ingestLoc!.rootPath, "dedupe.epub");
    await fs.writeFile(
      epubPath,
      await buildMinimalEpub({ title: "Dedupe Book" }),
    );

    const params = {
      ingestRootId: testCtx.ingestRootId,
      storageLocationId: testCtx.ingestStorageId,
      relativePath: "dedupe.epub",
      originalFilename: "dedupe.epub",
      size: (await fs.stat(epubPath)).size,
    };

    const first = await testCtx.ctx.ingest.reconcileFilesystemFile(params);
    const second = await testCtx.ctx.ingest.reconcileFilesystemFile(params);

    expect(first.item.id).toBe(second.item.id);
    expect(second.created).toBe(false);

    const rows = await testCtx.ctx.db
      .select()
      .from(schema.ingestItems)
      .where(eq(schema.ingestItems.sourceIdentity, first.item.sourceIdentity));
    expect(rows.length).toBe(1);
  });

  it("applies explicit retirement from the persisted import policy", async () => {
    await testCtx.ctx.processing.updatePolicy("books", {
      sourceRetirement: "delete-after-publication",
    });
    try {
      const bytes = await buildMinimalEpub({ title: "Retired upload" });
      const uploadId = crypto.randomUUID();
      const stored = await testCtx.ctx.ingest.storeUploadFile({
        uploadId,
        filename: "retired.epub",
        data: bytes,
        storageLocationId: testCtx.ingestStorageId,
      });
      const intake = await testCtx.ctx.ingest.reconcileUpload({
        uploadId,
        storageLocationId: testCtx.ingestStorageId,
        relativePath: stored.relativePath,
        originalFilename: stored.safeName,
        size: stored.size,
        checksum: stored.checksum,
        userId: testCtx.userId,
      });
      const snapshot = (await testCtx.ctx.ingest.items.getById(intake.item.id))!
        .policySnapshot!;
      expect(snapshot.retainOriginal).toBe(false);
      expect(snapshot.retirement).toBe("delete-after-publication");
      await testCtx.ctx.processing.updatePolicy("books", {
        sourceRetirement: "preserve",
      });
      await vi.waitFor(
        async () => {
          const item = await testCtx.ctx.ingest.items.getById(intake.item.id);
          expect(item?.publicationState).toBe("published");
          expect(item?.fileLifecycle).toBe("source_retired");
        },
        { timeout: 15000 },
      );
      const source = testCtx.ctx.files
        .getStorageService()
        .getAdapter(testCtx.ingestStorageId);
      expect(await source.exists(stored.relativePath)).toBe(false);
      const item = (await testCtx.ctx.ingest.items.getById(intake.item.id))!;
      const destination = await testCtx.ctx.files.getFile(item.fileId!);
      const adapter = testCtx.ctx.files
        .getStorageService()
        .getAdapter(destination.storageLocationId);
      const stream = await adapter.createReadStream(destination.relativePath);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      expect(Buffer.concat(chunks)).toEqual(bytes);
    } finally {
      await testCtx.ctx.processing.updatePolicy("books", {
        sourceRetirement: "preserve",
      });
    }
  });
});
