import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { beforeAll, afterAll, it, expect } from "vitest";
import { z } from "zod";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import {
  registerMaintenanceHandlers,
  MaintenanceService,
} from "../src/server/modules/jobs/maintenance.js";
import { MaintenanceReporting } from "../src/server/modules/jobs/maintenance-reporting.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
let test: IngestTestContext;
const children: ChildProcess[] = [];
async function until(check: () => Promise<boolean> | boolean) {
  for (let n = 0; n < 280; n++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Maintenance worker recovery timed out");
}
beforeAll(async () => {
  test = await createIngestTestContext(
    `maintenance-recovery-${randomUUID()}@test.local`,
    false,
  );
  await registerMaintenanceHandlers(test.ctx, { installSchedules: false });
});
afterAll(async () => {
  for (const child of children)
    if (child.connected) {
      child.send("stop");
      await until(() => child.exitCode !== null || child.signalCode !== null);
    }
  await destroyIngestTestContext(test);
  await fs.rm(test.ingestRoot, { recursive: true, force: true });
  await fs.rm(test.libraryRoot, { recursive: true, force: true });
});
async function worker(script: string, env: Record<string, string> = {}) {
  const reached = new Set<string>();
  let ready = false;
  const child = fork(fileURLToPath(new URL(script, import.meta.url)), [], {
    execArgv: ["--import", "tsx"],
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    env: { ...process.env, ...env },
  });
  children.push(child);
  child.on("message", (message: { event: string; id: string }) => {
    if (message.event === "ready") ready = true;
    if (["boundary", "checkpoint"].includes(message.event))
      reached.add(message.id);
  });
  await until(() => ready);
  return { child, reached };
}
it.each(["during-extraction", "after-extraction-create"])(
  "reclaims only confirmed archive creations after actual owner termination at %s",
  async (boundary) => {
    const { child, reached } = await worker("./helpers/execution-worker.ts", {
      FEYLORE_EXECUTION_CHILD: "1",
      FEYLORE_TEST_INGEST_BUILTIN: "true",
      FEYLORE_TEST_BOUNDARY: boundary,
    });
    const filename = `archive-${randomUUID()}.epub`,
      bytes = await buildMinimalEpub({ title: "Archive reclamation fixture" });
    await fs.writeFile(path.join(test.ingestRoot, filename), bytes);
    const { item } = await test.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: test.ingestRootId,
      storageLocationId: test.ingestStorageId,
      relativePath: filename,
      originalFilename: filename,
      size: bytes.length,
    });
    let runId = "";
    await until(async () => {
      const row = (
        await test.pool.query(
          "SELECT id FROM job_runs WHERE correlation_id=$1 AND type='ingest.process'",
          [item.id],
        )
      ).rows[0];
      runId = row?.id ?? "";
      return reached.has(runId);
    });
    const artifacts = (
      await test.pool.query(
        "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%'",
        [item.id],
      )
    ).rows;
    expect(artifacts.length).toBeGreaterThan(0);
    const activeCleanup = await test.ctx.jobs.enqueue(
      "maintenance.cleanup",
      {},
    );
    await until(
      async () =>
        (await test.ctx.jobs.getJob(activeCleanup))?.status === "completed",
    );
    for (const artifact of artifacts)
      expect(
        await fs.stat(path.join(test.libraryRoot, artifact.relative_path)),
      ).toBeDefined();
    child.kill();
    await until(() => child.exitCode !== null || child.signalCode !== null);
    await test.ctx.jobs.cancel(runId);
    await test.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
      [runId],
    );
    await test.ctx.jobs.execution.reconcile();
    await until(
      async () =>
        (await test.ctx.ingest.items.getById(item.id))?.executionState ===
        "settled",
    );
    const cleanup = await test.ctx.jobs.enqueue("maintenance.cleanup", {});
    await until(
      async () => (await test.ctx.jobs.getJob(cleanup))?.status === "completed",
    );
    const remaining = (
      await test.pool.query(
        "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%' AND lifecycle<>'retired'",
        [item.id],
      )
    ).rows;
    if (boundary === "during-extraction") expect(remaining).toHaveLength(0);
    else {
      expect(remaining.length).toBeGreaterThan(0);
      expect(
        (
          await new MaintenanceReporting(test.ctx.db).read(cleanup)
        ).reasons.some((r) => r.reason === "archive_ownership_review"),
      ).toBe(true);
      for (const artifact of remaining)
        expect(
          await fs.stat(path.join(test.libraryRoot, artifact.relative_path)),
        ).toBeDefined();
    }
    expect(await fs.readFile(path.join(test.ingestRoot, filename))).toEqual(
      bytes,
    );
  },
  60000,
);

it("resumes a durable maintenance cursor after actual worker termination without losing report evidence", async () => {
  const key = "test.maintenance-recovery";
  test.ctx.jobs.execution.registry.register({
    key,
    owner: "test",
    version: 1,
    queue: key,
    input: z.object({ storageId: z.uuid(), full: z.boolean().default(false) }),
    resource: "maintenance",
    concurrency: 2,
    priority: "maintenance",
    cancellation: "cooperative",
    maxAttempts: 2,
  });
  for (let n = 0; n < 3; n++) {
    const name = `registered-${n}.bin`;
    await fs.writeFile(path.join(test.libraryRoot, name), "media");
    await test.pool.query(
      "INSERT INTO files(id,storage_location_id,relative_path,size) VALUES(gen_random_uuid(),$1,$2,5)",
      [test.libraryStorageId, name],
    );
  }
  const { child, reached } = await worker("./helpers/maintenance-worker.ts");
  const id = await test.ctx.jobs.enqueue(key, {
    storageId: test.libraryStorageId,
  });
  await until(() => reached.has(id));
  const before = await new MaintenanceReporting(test.ctx.db).read(id);
  expect(before.examined).toBeGreaterThan(0);
  child.kill();
  await until(() => child.exitCode !== null || child.signalCode !== null);
  await test.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [id],
  );
  await test.ctx.jobs.execution.register(key, (payload, signal) =>
    new MaintenanceService(test.ctx).run(
      "maintenance.filesystem",
      { storageId: String(payload.storageId), full: false },
      signal,
    ),
  );
  await until(
    async () => (await test.ctx.jobs.getJob(id))?.status === "completed",
  );
  const after = await new MaintenanceReporting(test.ctx.db).read(id);
  expect(after.examined).toBeGreaterThan(before.examined);
  expect((await test.ctx.jobs.getJob(id))?.attemptCount).toBe(2);
  expect(
    (await test.ctx.jobs.recentAttempts(id)).map((a) => a.reason).sort(),
  ).toEqual(["handler_completed", "lease_expired"].sort());
}, 60000);
