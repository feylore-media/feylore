import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import * as schema from "../src/server/db/schema.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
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
