import { it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  generate,
  manifest,
  cleanup,
  defaults,
  presets,
} from "../scripts/ingestion/workload.js";
import { inspectArchive } from "../src/server/modules/ingest/archive.js";
import { loadConfig } from "../src/server/config.js";
import { createPool, createDb } from "../src/server/db/client.js";
import { JobService } from "../src/server/modules/jobs/service.js";
import { IngestionStateService } from "../src/server/modules/ingest/state-service.js";
import { reconcileIngestionControls } from "../src/server/modules/jobs/ingestion-dispatch.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";

const url = process.env.FEYLORE_EXECUTION_TEST_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("Explicit isolated PostgreSQL required");
const admin = createPool(url),
  database = "feylore_test_dispatch_" + randomUUID().replaceAll("-", "");
const isolated = new URL(url);
isolated.pathname = "/" + database;
const pool = createPool(isolated.toString()),
  db = createDb(pool),
  state = new IngestionStateService(db),
  jobs = new JobService(db, isolated.toString(), undefined, 30, 3);
const source = randomUUID(),
  batch = randomUUID(),
  items: string[] = [];
beforeAll(async () => {
  await admin.query("CREATE DATABASE " + database);
  await applyStartupMigrations(pool);
  await jobs.start();
  await pool.query(
    "INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Bounded workload fixture','unused')",
    [source],
  );
  await pool.query(
    "INSERT INTO ingestion_batches(id,discovery_closed) VALUES($1,true)",
    [batch],
  );
  for (let i = 0; i < 125; i++) {
    const id = randomUUID();
    items.push(id);
    await pool.query(
      "INSERT INTO ingest_items(id,batch_id,status,source_kind,source_identity,source_path,source_storage_location_id,original_filename,policy_snapshot) VALUES($1::uuid,$2,'queued','upload',$1::text,'fixture.epub',$3,'fixture.epub','{}')",
      [id, batch, source],
    );
  }
});
afterAll(async () => {
  await jobs.stop();
  await pool.query("DELETE FROM ingest_items WHERE batch_id=$1", [batch]);
  await pool.query("DELETE FROM ingestion_batches WHERE id=$1", [batch]);
  await pool.query("DELETE FROM storage_locations WHERE id=$1", [source]);
  await pool.end();
  await admin.query("DROP DATABASE " + database);
  await admin.end();
});

it("retains referenced stage history and idempotency after queue history is removed", async () => {
  const protectedRun = randomUUID(),
    ordinaryRun = randomUUID(),
    protectedAttempt = randomUUID(),
    ordinaryAttempt = randomUUID();
  for (const id of [protectedRun, ordinaryRun])
    await pool.query(
      "INSERT INTO job_runs(id,type,task_key,status) VALUES($1::uuid,'search.index',$1::text,'completed')",
      [id],
    );
  for (const [id, run] of [
    [protectedAttempt, protectedRun],
    [ordinaryAttempt, ordinaryRun],
  ])
    await pool.query(
      "INSERT INTO job_execution_attempts(id,run_id,worker_id,outcome,finished_at) VALUES($1,$2,$3,'success',now()-interval '40 days')",
      [id, run, randomUUID()],
    );
  await pool.query(
    "INSERT INTO ingestion_stage_attempts(id,item_id,stage,operation_key,implementation,implementation_version,contract_version,configuration_version,run_id,execution_id,outcome) VALUES($1,$2,'extraction','history','fixture','1','1','1',$3,$4,'completed')",
    [randomUUID(), items[0], protectedRun, protectedAttempt],
  );
  await jobs.execution.register("search.index", async () => {});
  await jobs.execution.reconcile();
  expect(
    (
      await pool.query("SELECT id FROM job_execution_attempts WHERE id=$1", [
        protectedAttempt,
      ])
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query("SELECT id FROM job_execution_attempts WHERE id=$1", [
        ordinaryAttempt,
      ])
    ).rowCount,
  ).toBe(0);
  const key = randomUUID(),
    run = await jobs.enqueue("search.index", {}, { operationKey: key });
  for (
    let i = 0;
    i < 100 && (await jobs.getJob(run))?.status !== "completed";
    i++
  )
    await new Promise((r) => setTimeout(r, 50));
  const done = (await jobs.getJob(run))!;
  expect(done.status).toBe("completed");
  await jobs.getBoss().deleteJob("search.index", done.bossJobId!);
  expect(await jobs.enqueue("search.index", {}, { operationKey: key })).toBe(
    run,
  );
});

it("generates reproducible valid EPUBs, exact duplicates, editions and deliberate failures with owned cleanup", async () => {
  const prefix = path.join(os.tmpdir(), "feylore-generator-" + randomUUID());
  const a = prefix + "-a",
    b = prefix + "-b";
  await generate({ ...defaults, root: a });
  await generate({ ...defaults, root: b });
  try {
    const left = [];
    for await (const entry of manifest(a)) left.push(entry);
    const right = [];
    for await (const entry of manifest(b)) right.push(entry);
    expect(left).toEqual(right);
    expect(left).toHaveLength(10);
    expect(left[3]!.sha256).toBe(left[0]!.sha256);
    expect(left[8]!.sha256).not.toBe(left[0]!.sha256);
    expect(left[2]!.editionOf).toBe(0);
    expect(presets).toEqual([10, 100, 1000, 10000, 50000, 100000]);
    for (const entry of left) {
      if (entry.expected === "unsupported")
        await expect(
          inspectArchive(path.join(a, entry.path), loadConfig()),
        ).rejects.toThrow();
      else
        expect(
          (await inspectArchive(path.join(a, entry.path), loadConfig())).find(
            (e) => e.name === "mimetype",
          )?.method,
        ).toBe(0);
    }
    const full = path.join(a, left[0]!.path),
      original = await fs.readFile(full);
    await fs.writeFile(full, "changed");
    await expect(cleanup(a)).rejects.toThrow("changed");
    await fs.writeFile(full, original);
  } finally {
    await cleanup(a);
    await cleanup(b);
  }
  await expect(fs.stat(a)).rejects.toMatchObject({ code: "ENOENT" });
});

it("generates unique workloads without mixed-outcome duplicates or intentional failures", async () => {
  const root = path.join(
    os.tmpdir(),
    "feylore-generator-unique-" + randomUUID(),
  );
  await generate({ ...defaults, root, mix: "unique" });
  try {
    const entries = [];
    for await (const entry of manifest(root)) entries.push(entry);
    expect(entries).toHaveLength(10);
    expect(new Set(entries.map((entry) => entry.identity)).size).toBe(10);
    expect(new Set(entries.map((entry) => entry.sha256)).size).toBe(10);
    expect(
      entries.every(
        (entry) =>
          entry.expected === "published" &&
          entry.kind === "work" &&
          entry.duplicateOf === undefined,
      ),
    ).toBe(true);
    for (const entry of entries)
      await inspectArchive(path.join(root, entry.path), loadConfig());
  } finally {
    await cleanup(root);
  }
});

it("caps concurrent durable dispatch, pauses globally and per batch, and replenishes incrementally", async () => {
  await Promise.all(
    Array.from({ length: 8 }, () => jobs.execution.replenishIngestion()),
  );
  const active = async () =>
    Number(
      (
        await pool.query(
          "SELECT count(*) n FROM job_runs WHERE correlation_id=ANY($1) AND status IN ('queued','running')",
          [items],
        )
      ).rows[0].n,
    );
  expect(await active()).toBe(3);
  const page = await state.readBatch(batch);
  expect(page.items).toHaveLength(100);
  expect((await state.readBatch(batch, page.nextCursor)).items).toHaveLength(
    25,
  );
  await state.controlBatch(batch, "paused");
  await jobs.execution.replenishIngestion();
  expect(await active()).toBe(3);
  await state.pauseIngestion(true);
  await state.controlBatch(batch, "active");
  await pool.query(
    "UPDATE job_runs SET status='completed' WHERE correlation_id=ANY($1)",
    [items],
  );
  await jobs.execution.replenishIngestion();
  expect(await active()).toBe(0);
  await state.pauseIngestion(false);
  await jobs.execution.replenishIngestion();
  expect(await active()).toBe(3);
});

it("cancels the undispatched backlog in bounded chunks while preserving completed publication", async () => {
  await pool.query(
    "UPDATE ingest_items SET publication_state='published',execution_state='settled',status='completed' WHERE id=$1",
    [items[0]],
  );
  await state.controlBatch(batch, "cancelled");
  await state.controlBatch(batch, "cancelled");
  await expect(state.controlBatch(batch, "active")).rejects.toThrow();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await reconcileIngestionControls(client, jobs.getBoss());
    await client.query("COMMIT");
  } finally {
    client.release();
  }
  const first = await state.readBatch(batch);
  expect(first.progress.settled).toBeLessThan(125);
  const next = await pool.connect();
  try {
    await next.query("BEGIN");
    await reconcileIngestionControls(next, jobs.getBoss());
    await next.query("COMMIT");
  } finally {
    next.release();
  }
  const done = await state.readBatch(batch);
  expect(done.progress.total).toBe(125);
  expect(done.progress.settled).toBe(125);
  expect(done.progress.published).toBe(1);
  expect(done.complete).toBe(true);
});
