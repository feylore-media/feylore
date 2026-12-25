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

it("reclaims stale intake staging files without touching registered library files", async () => {
  const keepFile = path.join(test.libraryRoot, "keep-registered.bin");
  await fs.writeFile(keepFile, "registered");
  const stagingDir = path.join(test.libraryRoot, ".feylore-tmp");
  await fs.mkdir(stagingDir, { recursive: true });
  const stalePath = path.join(stagingDir, `stale-${randomUUID()}.tmp`);
  await fs.writeFile(stalePath, "abandoned temp");
  const oldTime = new Date(Date.now() - 48 * 3600 * 1000);
  await fs.utimes(stalePath, oldTime, oldTime);

  const removed = await test.ctx.intake.cleanupStaleTemp();
  expect(removed).toBeGreaterThanOrEqual(1);
  await expect(fs.stat(stalePath)).rejects.toThrow();
  expect(await fs.readFile(keepFile, "utf8")).toBe("registered");
});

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
