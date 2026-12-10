import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { setTimeout as delay } from "node:timers/promises";
import { TaskFailure } from "../src/server/modules/jobs/execution.js";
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

describe("Ingest failure and retry", () => {
  let testCtx: IngestTestContext;

  beforeAll(async () => {
    testCtx = await createIngestTestContext("ingest-failure@test.local", true);
  });

  afterAll(async () => {
    await destroyIngestTestContext(testCtx);
  });

  it("preserves source on failure and retries the same row", async () => {
    const ingestLoc = await testCtx.ctx.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.id, testCtx.ingestStorageId),
    });
    const epubPath = path.join(ingestLoc!.rootPath, "retry-me.epub");
    const bytes = await buildMinimalEpub({ title: "Retry Success Book" });
    await fs.writeFile(epubPath, bytes);
    const fail = vi
      .spyOn(testCtx.ctx.ingest.capabilities, "execute")
      .mockRejectedValue(new TaskFailure("permanent"));

    const result = await testCtx.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: testCtx.ingestRootId,
      storageLocationId: testCtx.ingestStorageId,
      relativePath: "retry-me.epub",
      originalFilename: "retry-me.epub",
      size: bytes.length,
    });

    const itemId = result.item.id;
    const stageLogBefore = (await testCtx.ctx.ingest.items.getById(itemId))!
      .stageLog!.length;

    await settled(itemId);
    expect(fail).toHaveBeenCalled();
    fail.mockRestore();

    let item = await testCtx.ctx.ingest.items.getById(itemId);
    expect(item?.terminalState).toBe("failed");
    expect(await fs.stat(epubPath)).toBeTruthy();

    expect(await fs.readFile(epubPath)).toEqual(bytes);

    const retried = await testCtx.ctx.ingest.items.retry(itemId);
    expect(retried).not.toBeNull();
    expect(retried!.retryCount).toBe(1);

    await testCtx.ctx.ingest.enqueueProcess(itemId);
    await settled(itemId);

    item = await testCtx.ctx.ingest.items.getById(itemId);
    expect(item?.status).toBe("completed");
    expect(item?.terminalState).toBeNull();
    expect(item!.stageLog!.length).toBeGreaterThan(stageLogBefore);
    expect(item!.stageLog!.some((e) => e.stage === "retry")).toBe(true);
    expect(await fs.readFile(epubPath)).toEqual(bytes);
  });
  async function settled(id: string) {
    for (let i = 0; i < 250; i++) {
      const item = await testCtx.ctx.ingest.items.getById(id);
      const running = await testCtx.pool.query(
        "SELECT 1 FROM job_runs WHERE correlation_id=$1 AND status IN ('queued','running')",
        [id],
      );
      if (item?.executionState === "settled" && !running.rowCount) return;
      await delay(100);
    }
    throw new Error("Fixture worker did not settle");
  }
});
