import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { createPool, createDb } from "../src/server/db/client.js";
import { JobService } from "../src/server/modules/jobs/service.js";
import { registry, task } from "./helpers/execution-worker.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { createDefaultPolicy } from "../src/shared/processing-policy.js";

const url = process.env.FEYLORE_EXECUTION_TEST_URL;
describe("shared execution with independent pg-boss workers", () => {
  const pool = createPool(url!);
  const jobs = new JobService(createDb(pool), url!, registry());
  const workers: ChildProcess[] = [];
  const rejected = new Set<string>();
  const starts = new Map<string, ChildProcess>();
  const checkpoints = new Set<string>();
  async function until(check: () => Promise<boolean> | boolean) {
    for (let i = 0; i < 200; i++) {
      if (await check()) return;
      await delay(100);
    }
    throw new Error("Timed out waiting for execution state");
  }
  async function start(crash = false) {
    const child = fork(
      fileURLToPath(new URL("./helpers/execution-worker.ts", import.meta.url)),
      [],
      {
        execArgv: ["--import", "tsx"],
        stdio: ["ignore", "ignore", "inherit", "ipc"],
        env: {
          ...process.env,
          FEYLORE_EXECUTION_CHILD: "1",
          FEYLORE_CRASH_WORKER: String(crash),
        },
      },
    );
    workers.push(child);
    let ready = false;
    child.on("message", (msg: { event: string; id: string }) => {
      if (msg.event === "write-rejected") rejected.add(msg.id);
      if (msg.event === "ready") ready = true;
      if (msg.event === "started") starts.set(msg.id, child);
      if (msg.event === "checkpoint") checkpoints.add(msg.id);
    });
    await until(() => ready);
    return child;
  }
  async function status(id: string, expected: string) {
    await until(async () => (await jobs.getJob(id))?.status === expected);
  }

  beforeAll(async () => {
    if (!new URL(url!).pathname.includes("test"))
      throw new Error("An isolated test database is required");
    await jobs.start();
  });
  afterAll(async () => {
    for (const worker of workers) if (worker.connected) worker.send("stop");
    await until(() =>
      workers.every(
        (worker) => worker.exitCode !== null || worker.signalCode !== null,
      ),
    );
    await jobs.stop();
    await pool.end();
  });

  it.each([false, true])(
    "resumes the pipeline and reconciles changed inputs (%s)",
    async (changeInput) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-resume-"));
      const source = randomUUID(),
        destination = randomUUID(),
        library = randomUUID(),
        itemId = randomUUID();
      await fs.mkdir(path.join(root, "source"));
      await fs.mkdir(path.join(root, "destination"));
      let bytes = await buildMinimalEpub({ title: "Resumed EPUB" });
      await fs.writeFile(path.join(root, "source", "input.epub"), bytes);
      await pool.query(
        "INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Source',$2),($3,'Destination',$4)",
        [
          source,
          path.join(root, "source"),
          destination,
          path.join(root, "destination"),
        ],
      );
      await pool.query(
        "INSERT INTO libraries(id,name,content_type,storage_location_id) VALUES($1,'Books','book',$2)",
        [library, destination],
      );
      await pool.query(
        `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,
      original_filename,target_library_id,policy_snapshot) VALUES($1::uuid,'upload',$1::text,'input.epub',$2,'input.epub',$3,$4)`,
        [
          itemId,
          source,
          library,
          {
            metadata: "embedded-only",
            retainOriginal: true,
            processing: createDefaultPolicy("books"),
          },
        ],
      );
      const id = await jobs.enqueue(task, { mode: "pipeline", itemId });
      const child = await start(true);
      await until(() => checkpoints.has(id));
      expect(
        (
          await pool.query("SELECT work_id FROM ingest_items WHERE id=$1", [
            itemId,
          ])
        ).rows[0].work_id,
      ).toBeNull();
      child.kill();
      await until(() => child.exitCode !== null || child.signalCode !== null);
      if (changeInput) {
        bytes = await buildMinimalEpub({ title: "Changed EPUB" });
        await fs.writeFile(path.join(root, "source", "input.epub"), bytes);
      }
      await pool.query(
        "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
        [id],
      );
      const replacement = await start();
      await status(id, "completed");
      const attempts = await pool.query(
        "SELECT stage,outcome FROM ingestion_stage_attempts WHERE item_id=$1",
        [itemId],
      );
      expect(
        attempts.rows.filter((row) => row.stage === "extraction"),
      ).toHaveLength(changeInput ? 2 : 1);
      expect(
        attempts.rows.filter(
          (row) => row.outcome === "completed" || row.outcome === "skipped",
        ),
      ).toHaveLength(10);
      expect(
        await fs.readFile(path.join(root, "source", "input.epub")),
      ).toEqual(bytes);
      replacement.send("stop");
      await until(() => replacement.exitCode !== null);
      await pool.query(
        "UPDATE job_runs SET status='cancelled',cancel_requested_at=now() WHERE type='ingest.cleanup' AND correlation_id=$1 AND status='queued'",
        [itemId],
      );
      const work = (
        await pool.query("SELECT work_id FROM ingest_items WHERE id=$1", [
          itemId,
        ])
      ).rows[0].work_id;
      await pool.query("DELETE FROM ingest_items WHERE id=$1", [itemId]);
      await pool.query(
        "DELETE FROM creative_work_expressions WHERE work_type='book' AND work_id=$1",
        [work],
      );
      await pool.query(
        "DELETE FROM search_documents WHERE entity_type='book' AND entity_id=$1",
        [work],
      );
      await pool.query("DELETE FROM books WHERE id=$1", [work]);
      await pool.query("DELETE FROM files WHERE storage_location_id=ANY($1)", [
        [source, destination],
      ]);
      await pool.query("DELETE FROM libraries WHERE id=$1", [library]);
      await pool.query("DELETE FROM storage_locations WHERE id=ANY($1)", [
        [source, destination],
      ]);
      await fs.rm(root, { recursive: true, force: true });
    },
  );

  it("recovers committed intent and a terminated worker without duplicating the protected write", async () => {
    const storage = randomUUID(),
      itemId = randomUUID();
    await pool.query(
      "INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Recovery fixture','unused')",
      [storage],
    );
    await pool.query(
      `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename)
      VALUES($1::uuid,'upload',$1::text,'source.epub',$2,'source.epub')`,
      [itemId, storage],
    );
    const key = randomUUID();
    const [a, b] = await Promise.all(
      [1, 2].map(() =>
        jobs.enqueue(task, { mode: "crash", itemId }, { operationKey: key }),
      ),
    );
    expect(a).toBe(b);
    expect((await jobs.getJob(a))?.bossJobId).toBeNull();
    const first = await start(true);
    await until(() => checkpoints.has(a));
    first.kill();
    await until(() => first.exitCode !== null || first.signalCode !== null);
    // Advance the abandoned lease in the test DB instead of sleeping through it.
    await pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
      [a],
    );
    await start();
    await status(a, "completed");
    expect((await jobs.getJob(a))?.attemptCount).toBe(2);
    expect(
      (
        await pool.query(
          "SELECT reason FROM job_execution_attempts WHERE run_id=$1 ORDER BY started_at",
          [a],
        )
      ).rows,
    ).toEqual([{ reason: "lease_expired" }, { reason: "handler_completed" }]);
    expect(
      (await pool.query("SELECT key FROM system_settings WHERE key=$1", [a]))
        .rowCount,
    ).toBe(1);
    const stages = await pool.query(
      "SELECT checkpoint,outcome FROM ingestion_stage_attempts WHERE item_id=$1",
      [itemId],
    );
    expect(stages.rows).toEqual([
      { checkpoint: { title: "Survives termination" }, outcome: "completed" },
    ]);
  });

  it("preserves accepted ingestion cancellation through expired-lease recovery", async () => {
    const itemId = randomUUID(),
      storageId = randomUUID();
    await pool.query(
      "INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Cancellation recovery fixture','unused')",
      [storageId],
    );
    await pool.query(
      `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename)
       VALUES($1::uuid,'upload',$1::text,'cancelled-source.epub',$2,'cancelled-source.epub')`,
      [itemId, storageId],
    );
    const item = (
      await pool.query("SELECT dispatch_key FROM ingest_items WHERE id=$1", [
        itemId,
      ])
    ).rows[0];
    const runId = randomUUID();
    const executionId = randomUUID();
    await pool.query(
      `INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,status,execution_id,attempt_count,lease_until,cancel_requested_at)
       VALUES($1,'ingest.process','ingest.process',$2,$3,'ingest','interactive','running',$4,1,now()-interval '1 second',now())`,
      [runId, String(item.dispatch_key), itemId, executionId],
    );
    await pool.query(
      `INSERT INTO job_execution_attempts(id,run_id,worker_id)
       VALUES($1,$2,$3)`,
      [executionId, runId, randomUUID()],
    );

    await jobs.execution.register("ingest.process", async () => {});
    await jobs.execution.reconcile();

    expect((await jobs.getJob(runId))?.status).toBe("cancelled");
    expect(
      (
        await pool.query(
          "SELECT outcome,reason FROM job_execution_attempts WHERE id=$1",
          [executionId],
        )
      ).rows[0],
    ).toEqual({ outcome: "cancelled", reason: "cancel_requested" });
    expect(
      (
        await pool.query("SELECT status,error FROM ingest_items WHERE id=$1", [
          itemId,
        ])
      ).rows[0],
    ).toEqual({ status: "completed", error: "cancel_requested" });
    await pool.query("DELETE FROM ingest_items WHERE id=$1", [itemId]);
    await pool.query("DELETE FROM storage_locations WHERE id=$1", [storageId]);
  });

  it("bounds admission across processes, rejects duplicate deliveries and fences cancelled writes", async () => {
    await start();
    const a = await jobs.enqueue(task, { mode: "hold" });
    await until(() => starts.has(a));
    const b = await jobs.enqueue(task, { mode: "hold" });
    await jobs.getBoss().send(task, { runId: a });
    await delay(2000);
    expect((await jobs.getJob(b))?.bossJobId).toBeNull();
    expect((await jobs.getJob(a))?.attemptCount).toBe(1);
    expect(await jobs.cancel(a)).toBe(true);
    await status(a, "cancelled");
    expect(
      (await pool.query("SELECT key FROM system_settings WHERE key=$1", [a]))
        .rowCount,
    ).toBe(0);
    await until(() => starts.has(b));
    starts.get(b)!.send("release");
    await status(b, "completed");
  });
  it("fences a live stale worker after another process acquires the expired operation", async () => {
    const id = await jobs.enqueue(task, { mode: "stale" });
    await until(() => starts.has(id));
    const staleWorker = starts.get(id)!;
    const first = await jobs.getJob(id);
    await pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
      [id],
    );
    await status(id, "completed");
    staleWorker.send("release");
    await until(() => rejected.has(id));
    const stored = await pool.query(
      "SELECT value FROM system_settings WHERE key=$1",
      [id],
    );
    expect(stored.rowCount).toBe(1);
    expect(stored.rows[0].value.attempt).not.toBe(first?.executionId);
    expect((await jobs.getJob(id))?.attemptCount).toBe(2);
  });

  it("repairs a missing delivery and atomically rejects competing claims for its replacement", async () => {
    const id = await jobs.enqueue(task, { mode: "hold" });
    await pool.query(
      "UPDATE job_runs SET boss_job_id=$2,updated_at=now()-interval '1 minute' WHERE id=$1 AND status='queued'",
      [id, randomUUID()],
    );
    await until(() => starts.has(id));
    const delivery = (await jobs.getJob(id))!.bossJobId;
    for (const worker of workers.filter((w) => w.connected))
      worker.send({ runId: id, delivery });
    await delay(200);
    starts.get(id)!.send("release");
    await status(id, "completed");
    expect((await jobs.getJob(id))?.attemptCount).toBe(1);
  });

  it("admits aged bulk work before new interactive work and retains its idempotency after success", async () => {
    const hold = await jobs.enqueue(task, { mode: "hold" });
    await until(() => starts.has(hold));
    const normal = await jobs.enqueue(task, { mode: "finish" });
    const interactive = await jobs.enqueue(
      task,
      { mode: "finish" },
      { priority: "interactive" },
    );
    const operationKey = randomUUID();
    const aged = await jobs.enqueue(task, { mode: "finish" }, { operationKey });
    await pool.query(
      "UPDATE job_runs SET created_at=now()-interval '1 minute' WHERE id=$1",
      [aged],
    );
    starts.get(hold)!.send("release");
    await status(normal, "completed");
    const order = await pool.query(
      "SELECT run_id FROM job_execution_attempts WHERE run_id=ANY($1) ORDER BY started_at",
      [[normal, interactive, aged]],
    );
    expect(order.rows.map((row) => row.run_id)).toEqual([
      aged,
      interactive,
      normal,
    ]);
    expect(await jobs.enqueue(task, { mode: "finish" }, { operationKey })).toBe(
      aged,
    );
  });

  it("elects one owner when two processes claim the same queued delivery", async () => {
    const id = randomUUID(),
      delivery = randomUUID();
    await pool.query(
      `INSERT INTO job_runs(id,type,task_key,resource,payload,boss_job_id)
      VALUES ($1,$2,$3,'test-worker',$4,$5)`,
      [id, task, id, { mode: "hold" }, delivery],
    );
    const live = workers.filter((worker) => worker.connected);
    expect(live.length).toBe(2);
    for (const worker of live) worker.send({ runId: id, delivery });
    await until(() => starts.has(id));
    starts.get(id)!.send("release");
    await status(id, "completed");
    expect(await jobs.recentAttempts(id)).toHaveLength(1);
  });
});
