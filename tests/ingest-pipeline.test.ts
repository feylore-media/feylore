import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import * as schema from "../src/server/db/schema.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataProvider,
} from "../src/shared/metadata-contract/index.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  ingestDbAvailable,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";

describe.skipIf(!ingestDbAvailable)("Ingest pipeline", () => {
  let testCtx: IngestTestContext;

  beforeAll(async () => {
    testCtx = await createIngestTestContext(
      `ingest-pipeline-${randomUUID()}@test.local`,
      true,
    );
  });

  afterAll(async () => {
    await destroyIngestTestContext(testCtx);
  });

  it("dispatches authorized bulk refresh through ordinary metadata workers and registered plugins", async () => {
    const provider: MetadataProvider = {
      key: "fixture-bulk",
      contractVersion: METADATA_PROVIDER_CONTRACT,
      plugin: {
        version: "1.0.0",
        upstreamId: "fixture-bulk",
        lookupMethods: ["search"],
      },
      descriptor: {
        id: "fixture-bulk",
        name: "Bulk fixture",
        sourceType: "local",
        sourceCategory: "provider",
        mediaModules: ["books"],
        fields: ["title"],
      },
      async fetch(context) {
        return { payload: { title: `${context.hints?.title} Refreshed` } };
      },
    };
    testCtx.ctx.metadataRegistry.register({
      key: provider.key,
      contractVersion: provider.contractVersion,
      provider,
    });
    // The common ingestion fixture disables providers; this case exercises real selection.
    vi.mocked(
      testCtx.ctx.metadata.getEnabledProviderKeysForModule,
    ).mockRestore();
    const fetch = vi.spyOn(provider, "fetch");
    await testCtx.ctx.metadata.upsertProvider({
      key: provider.key,
      contractVersion: provider.contractVersion,
      enabled: true,
    });
    try {
      const ids: string[] = [];
      for (const title of ["Batch Alpha", "Batch Beta"]) {
        const filename = `${title}.epub`,
          bytes = await buildMinimalEpub({ title });
        await fs.writeFile(path.join(testCtx.ingestRoot, filename), bytes);
        const { item } = await testCtx.ctx.ingest.reconcileFilesystemFile({
          ingestRootId: testCtx.ingestRootId,
          storageLocationId: testCtx.ingestStorageId,
          relativePath: filename,
          originalFilename: filename,
          size: bytes.length,
        });
        let current = await testCtx.ctx.ingest.items.getById(item.id);
        for (
          let attempt = 0;
          attempt < 200 && current?.status !== "completed";
          attempt++
        ) {
          await delay(100);
          current = await testCtx.ctx.ingest.items.getById(item.id);
        }
        expect(current?.status).toBe("completed");
        ids.push(current!.workId!);
        await waitForCleanup(testCtx, item.id);
      }
      expect(fetch).not.toHaveBeenCalled();
      await testCtx.ctx.metadataPolicy.setFieldPriorities("books", [
        { fieldId: "title", providerSourceOrder: [provider.key] },
      ]);
      const response = await testCtx.app.inject({
        method: "POST",
        url: "/api/v1/books/metadata/fetch",
        headers: { cookie: testCtx.cookie, origin: "http://localhost:5173" },
        payload: { bookRefs: [...ids, ids[0]] },
      });
      expect(response.statusCode).toBe(202);
      const results = response.json().data.results as Array<{
        bookId: string;
        jobId: string;
      }>;
      expect(results).toHaveLength(2);
      for (const result of results) {
        let job = await testCtx.ctx.jobs.getJob(result.jobId);
        for (
          let attempt = 0;
          attempt < 200 &&
          job?.status !== "completed" &&
          job?.status !== "failed";
          attempt++
        ) {
          await delay(100);
          job = await testCtx.ctx.jobs.getJob(result.jobId);
        }
        expect(job).toMatchObject({ status: "completed", priority: "bulk" });
        expect((await testCtx.ctx.books.getBook(result.bookId)).title).toMatch(
          /Refreshed$/,
        );
      }
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally {
      vi.spyOn(
        testCtx.ctx.metadata,
        "getEnabledProviderKeysForModule",
      ).mockResolvedValue([]);
      await testCtx.ctx.metadata.upsertProvider({
        key: provider.key,
        contractVersion: provider.contractVersion,
        enabled: false,
      });
    }
  });

  it("library scan does not create ingest items", async () => {
    const countBefore = (
      await testCtx.ctx.db
        .select({ id: schema.ingestItems.id })
        .from(schema.ingestItems)
        .where(eq(schema.ingestItems.targetLibraryId, testCtx.libraryId))
    ).length;

    const scan = await testCtx.app.inject({
      method: "POST",
      url: "/api/v1/libraries/" + testCtx.libraryId + "/scan",
      headers: { cookie: testCtx.cookie },
    });
    expect(scan.statusCode).toBe(202);

    const countAfter = (
      await testCtx.ctx.db
        .select({ id: schema.ingestItems.id })
        .from(schema.ingestItems)
        .where(eq(schema.ingestItems.targetLibraryId, testCtx.libraryId))
    ).length;

    expect(countAfter).toBe(countBefore);
  });

  it("filesystem ingest creates ingest item and processes epub", async () => {
    const ingestLoc = await testCtx.ctx.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.id, testCtx.ingestStorageId),
    });
    const epubPath = path.join(
      ingestLoc!.rootPath,
      "fiction",
      "test-book.epub",
    );
    await fs.mkdir(path.dirname(epubPath), { recursive: true });
    await fs.writeFile(
      epubPath,
      await buildMinimalEpub({ title: "Ingest Test Book" }),
    );

    const result = await testCtx.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: testCtx.ingestRootId,
      storageLocationId: testCtx.ingestStorageId,
      relativePath: "fiction/test-book.epub",
      originalFilename: "test-book.epub",
      size: (await fs.stat(epubPath)).size,
    });

    let item = await testCtx.ctx.ingest.items.getById(result.item.id);
    for (let attempt = 0; attempt < 200; attempt++) {
      if (item?.status === "completed" || item?.terminalState) break;
      await delay(100);
      item = await testCtx.ctx.ingest.items.getById(result.item.id);
    }
    expect(item?.status).toBe("completed");
    expect(item?.terminalState).toBeNull();
    expect(item?.workType).toBe("book");
    const outcomes = await testCtx.pool.query(
      "SELECT checkpoint FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='metadata' AND outcome='completed'",
      [result.item.id],
    );
    expect(outcomes.rows[0]?.checkpoint.result.reconciliation).toMatchObject({
      version: 1,
      fields: {
        title: { strategy: "consensus", sources: ["embedded.media"], score: 1 },
      },
    });
    await waitForCleanup(testCtx, result.item.id);
  });
});

async function waitForCleanup(
  testCtx: IngestTestContext,
  itemId: string,
): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const result = await testCtx.pool.query(
      "SELECT status FROM job_runs WHERE type='ingest.cleanup' AND operation_key=$1",
      [`cleanup:${itemId}`],
    );
    if (result.rows[0]?.status === "completed") return;
    if (result.rows[0]?.status === "failed")
      throw new Error(`Ingest cleanup failed for ${itemId}`);
    await delay(100);
  }
  throw new Error(`Ingest cleanup did not complete for ${itemId}`);
}
