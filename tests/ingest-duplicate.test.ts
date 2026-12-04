import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import * as schema from "../src/server/db/schema.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  ingestDbAvailable,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";

describe.skipIf(!ingestDbAvailable)("Ingest duplicate handling", () => {
  let testCtx: IngestTestContext;

  beforeAll(async () => {
    testCtx = await createIngestTestContext(
      `ingest-dup-${randomUUID()}@test.local`,
      true,
    );
  });

  afterAll(async () => {
    await destroyIngestTestContext(testCtx);
  });

  it("marks duplicate terminal state and preserves ingest source file", async () => {
    const epubBuffer = await buildMinimalEpub({ title: "Duplicate Test Book" });
    const checksum = createHash("sha256").update(epubBuffer).digest("hex");

    const ingestLoc = await testCtx.ctx.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.id, testCtx.ingestStorageId),
    });

    const firstPath = path.join(ingestLoc!.rootPath, "original.epub");
    await fs.writeFile(firstPath, epubBuffer);

    const first = await testCtx.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: testCtx.ingestRootId,
      storageLocationId: testCtx.ingestStorageId,
      relativePath: "original.epub",
      originalFilename: "original.epub",
      size: epubBuffer.length,
      checksum,
    });
    let completed = await testCtx.ctx.ingest.items.getById(first.item.id);
    for (let attempt = 0; attempt < 200; attempt++) {
      if (completed?.status === "completed" || completed?.terminalState) break;
      await delay(100);
      completed = await testCtx.ctx.ingest.items.getById(first.item.id);
    }
    expect(completed?.status).toBe("completed");
    const existingWorkId = completed!.workId!;
    await waitForCleanup(testCtx, first.item.id);

    const secondPath = path.join(ingestLoc!.rootPath, "copy.epub");
    await fs.writeFile(secondPath, epubBuffer);

    const second = await testCtx.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: testCtx.ingestRootId,
      storageLocationId: testCtx.ingestStorageId,
      relativePath: "copy.epub",
      originalFilename: "copy.epub",
      size: epubBuffer.length,
      checksum,
    });
    let duplicate = await testCtx.ctx.ingest.items.getById(second.item.id);
    for (let attempt = 0; attempt < 200; attempt++) {
      if (duplicate?.status === "completed" || duplicate?.terminalState) break;
      await delay(100);
      duplicate = await testCtx.ctx.ingest.items.getById(second.item.id);
    }
    expect(duplicate?.terminalState).toBe("duplicate");
    expect(duplicate?.duplicateOfWorkId).toBe(existingWorkId);
    expect(duplicate?.workId).toBe(existingWorkId);
    expect(await fs.stat(secondPath)).toBeTruthy();
    await waitForCleanup(testCtx, second.item.id);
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
