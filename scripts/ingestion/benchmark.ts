import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { manifest, assertRoot } from "./workload.js";
import { createPool, createDb } from "../../src/server/db/client.js";
import { loadConfig } from "../../src/server/config.js";
import { createContext } from "../../src/server/context.js";
import { applyStartupMigrations } from "../../src/server/db/startup-migrations.js";
import { createDefaultPolicy } from "../../src/shared/processing-policy.js";
import { IngestionStateService } from "../../src/server/modules/ingest/state-service.js";

const { values } = parseArgs({
  options: {
    root: { type: "string" },
    output: { type: "string" },
    workers: { type: "string", default: "2" },
    terminate: { type: "boolean" },
    timeout: { type: "string", default: "3600" },
    "allow-large": { type: "boolean" },
    prerequisite: { type: "string" },
    "runtime-root": { type: "string" },
  },
});
if (!values.root) throw new Error("--root required");
const root = await fs.realpath(values.root),
  marker = JSON.parse(
    await fs.readFile(path.join(root, ".synthetic-epub-workload.json"), "utf8"),
  );
if (marker.kind !== "feylore-synthetic-epub" || marker.root !== root)
  throw new Error("Synthetic workload required");
const url = process.env.DATABASE_URL;
if (!url || !/^\/feylore_(?:test|bench)_/.test(new URL(url).pathname))
  throw new Error("Isolated DATABASE_URL required");
const count = Number(marker.options.count),
  workersCount = Number(values.workers);
if (!Number.isInteger(workersCount) || workersCount < 1 || workersCount > 4)
  throw new Error("Use 1..4 workers");
if (count > 1000) {
  if (!values["allow-large"] || !values.prerequisite)
    throw new Error(
      "Large runs require --allow-large and a verified predecessor --prerequisite report",
    );
  const previous = JSON.parse(await fs.readFile(values.prerequisite, "utf8"));
  if (
    ![
      previous.itemsPerSecond,
      previous.maxTotalWorkerRss,
      previous.maxParentRss,
    ].every((n) => typeof n === "number" && Number.isFinite(n) && n > 0)
  )
    throw new Error("Predecessor report has invalid measurements");
  if (
    previous.verified !== (count === 10000 ? 1000 : 10000) ||
    previous.workload.count !== previous.verified
  )
    throw new Error("Smaller workload must pass first");
  if (count / previous.itemsPerSecond > Number(values.timeout))
    throw new Error(
      "Measured runtime estimate exceeds declared execution budget",
    );
  if (os.freemem() < 2 * (previous.maxTotalWorkerRss + previous.maxParentRss))
    throw new Error("Insufficient available memory for large workload");
}
const runtimeBase = assertRoot(values["runtime-root"] ?? os.tmpdir());
await fs.mkdir(runtimeBase, { recursive: true });
const runRoot = await fs.mkdtemp(
  path.join(runtimeBase, "feylore-ingestion-bench-"),
);
const freeDisk = await fs.statfs(runRoot);
if (freeDisk.bavail * freeDisk.bsize < marker.estimate.planningBudget)
  throw new Error("Insufficient free disk for conservative benchmark estimate");
await fs.writeFile(
  path.join(runRoot, ".feylore-benchmark-owner.json"),
  JSON.stringify({
    kind: "feylore-synthetic-benchmark",
    root: runRoot,
    database: new URL(url).pathname.slice(1),
  }),
);
process.env.NODE_ENV = "test";
process.env.STORAGE_ROOT = path.join(runRoot, "application");
process.env.LIBRARY_BOOKS_ROOT = path.join(runRoot, "managed");
const config = loadConfig(),
  pool = createPool(url),
  db = createDb(pool),
  ctx = createContext(config, db),
  state = new IngestionStateService(db);
const workers: ChildProcess[] = [],
  ready = new Set<ChildProcess>(),
  byWorker = new Map<string, ChildProcess>(),
  memory = new Map<ChildProcess, number>();
let rss = 0,
  heap = 0,
  totalWorkerRss = 0;
async function start() {
  const child = fork(
    fileURLToPath(new URL("./worker.ts", import.meta.url)),
    [],
    {
      execArgv: ["--import", "tsx"],
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: { ...process.env },
    },
  );
  workers.push(child);
  child.on(
    "message",
    (m: { event: string; rss: number; heapUsed: number; workerId: string }) => {
      if (m.event === "ready") {
        ready.add(child);
        byWorker.set(m.workerId, child);
      }
      if (m.event === "memory") {
        rss = Math.max(rss, m.rss);
        heap = Math.max(heap, m.heapUsed);
        memory.set(child, m.rss);
        totalWorkerRss = Math.max(
          totalWorkerRss,
          [...memory.values()].reduce((a, b) => a + b, 0),
        );
      }
    },
  );
  child.on("exit", () => memory.delete(child));
  const deadline = Date.now() + 30000;
  while (!ready.has(child)) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error("Benchmark worker failed during startup");
    if (Date.now() > deadline) throw new Error("Worker startup timeout");
    await delay(50);
  }
  return child;
}
async function stop(child: ChildProcess, kill = false) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (kill) child.kill();
  else child.send("stop");
  while (child.exitCode === null && child.signalCode === null) await delay(50);
}
const owner = randomUUID(),
  source = randomUUID(),
  destination = randomUUID(),
  library = randomUUID(),
  batch = randomUUID(),
  role = randomUUID(),
  permission = randomUUID();
const runtimeStart = Date.now();
let registered = 0;
try {
  await applyStartupMigrations(pool);
  if (
    Number(
      (
        await pool.query(
          "SELECT (SELECT count(*) FROM ingest_items)+(SELECT count(*) FROM users)+(SELECT count(*) FROM books)+(SELECT count(*) FROM job_runs)+(SELECT count(*) FROM storage_locations) n",
        )
      ).rows[0].n,
    ) !== 0
  )
    throw new Error("Benchmark requires a fresh isolated database");
  await fs.mkdir(config.LIBRARY_BOOKS_ROOT, { recursive: true });
  await fs.mkdir(config.STORAGE_ROOT, { recursive: true });
  await pool.query(
    "INSERT INTO users(id,email,username,display_name,password_hash) VALUES($1,$2,$3,'Synthetic benchmark','not-a-password')",
    [owner, owner + "@test.local", "bench-" + owner],
  );
  await pool.query("INSERT INTO roles(id,name) VALUES($1,$2)", [
    role,
    "benchmark-" + role,
  ]);
  await pool.query(
    "INSERT INTO permissions(id,key) VALUES($1,'ingest.write') ON CONFLICT(key) DO NOTHING",
    [permission],
  );
  await pool.query(
    "INSERT INTO role_permissions(role_id,permission_id) SELECT $1,id FROM permissions WHERE key='ingest.write'",
    [role],
  );
  await pool.query("INSERT INTO user_roles(user_id,role_id) VALUES($1,$2)", [
    owner,
    role,
  ]);
  await pool.query(
    "INSERT INTO storage_locations(id,name,kind,root_path) VALUES($1,'Synthetic input','managed',$2),($3,'Synthetic destination','managed',$4)",
    [source, root, destination, config.LIBRARY_BOOKS_ROOT],
  );
  await pool.query(
    "INSERT INTO libraries(id,name,content_type,storage_location_id) VALUES($1,'Synthetic books','book',$2)",
    [library, destination],
  );
  await pool.query(
    "INSERT INTO ingestion_batches(id,owner_id,discovery_closed,control_state) VALUES($1,$2,true,'paused')",
    [batch, owner],
  );
  const policy = {
    version: 1,
    metadata: "embedded-only",
    conversion: false,
    enhancement: false,
    retainOriginal: true,
    retirement: "preserve",
    destinationLibraryId: library,
    processing: createDefaultPolicy("books"),
    authorization: { ownerId: owner, libraryId: library, rootId: null },
  };
  for await (const entry of manifest(root)) {
    const actual = path.resolve(root, entry.path);
    if (!actual.startsWith(root + path.sep))
      throw new Error("Unsafe manifest path");
    if (
      !(await fs.realpath(actual)).startsWith(root + path.sep) ||
      (await fs.stat(actual)).size > 16 * 1024 * 1024
    )
      throw new Error("Unsafe or oversized synthetic input");
    const bytes = await fs.readFile(actual);
    if (
      bytes.length !== entry.size ||
      createHash("sha256").update(bytes).digest("hex") !== entry.sha256
    )
      throw new Error("Workload does not match manifest");
    await pool.query(
      `INSERT INTO ingest_items(id,batch_id,status,source_kind,source_identity,source_path,source_storage_location_id,original_filename,source_checksum,source_size,submitted_by_user_id,target_library_id,policy_snapshot,created_at)
    VALUES($1,$2,'queued','upload',$3,$4,$5,$6,$7,$8,$9,$10,$11,now()+make_interval(secs=>$12))`,
      [
        randomUUID(),
        batch,
        "synthetic:" + entry.index,
        entry.path,
        source,
        path.basename(entry.path),
        entry.sha256,
        entry.size,
        owner,
        library,
        policy,
        entry.index / 1000000,
      ],
    );
    registered++;
  }
  if (registered !== count) throw new Error("Manifest count mismatch");
  const dbBefore = Number(
    (await pool.query("SELECT pg_database_size(current_database()) n")).rows[0]
      .n,
  );
  for (let i = 0; i < workersCount; i++) await start();
  while (ready.size < workersCount) await delay(50);
  const started = Date.now();
  await state.controlBatch(batch, "active");
  let firstPublication: number | undefined,
    killed = false,
    killAt: number | undefined,
    recoveredAt: number | undefined,
    paused = false,
    resumed = false,
    pauseAt = 0,
    pausedPublished = 0,
    interactive: string | undefined,
    interactiveObservedMs: number | undefined;
  let maxQueue = 0,
    maxPhysicalQueue = 0,
    maxTemporaryFiles = 0,
    lastTemporarySample = 0,
    maxWindow = 0,
    maxTemporary = 0,
    maxDb = dbBefore,
    parentRss = 0;
  const samples: Record<string, unknown>[] = [];
  while (true) {
    const progress = (await state.readBatch(batch)).progress;
    const metrics = (
      await pool.query(`SELECT (SELECT count(*) FROM job_runs WHERE boss_job_id IS NOT NULL AND status IN ('queued','running'))::int active,
    (SELECT count(*) FROM job_runs WHERE type='ingest.process' AND status IN ('queued','running'))::int reserved,
    (SELECT coalesce(sum(size),0) FROM ingestion_artifacts WHERE owner='temporary' AND lifecycle<>'retired')::bigint temporary,
    (SELECT count(*) FROM pgboss.job WHERE state IN ('created','retry','active'))::int physical,
    pg_database_size(current_database()) bytes`)
    ).rows[0];
    maxQueue = Math.max(maxQueue, metrics.active);
    maxPhysicalQueue = Math.max(maxPhysicalQueue, metrics.physical);
    if (Date.now() - lastTemporarySample > 2000) {
      let bytes = 0;
      const walk = async (dir: string) => {
        let entries;
        try {
          entries = await fs.readdir(dir, { withFileTypes: true });
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
          throw e;
        }
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          try {
            if (entry.isDirectory()) await walk(full);
            else if (entry.isFile()) bytes += (await fs.stat(full)).size;
          } catch (e) {
            if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
          }
        }
      };
      for (const name of [".ingest", ".ingest-extract", ".ingest-retired"])
        await walk(path.join(config.LIBRARY_BOOKS_ROOT, name));
      maxTemporaryFiles = Math.max(maxTemporaryFiles, bytes);
      lastTemporarySample = Date.now();
    }
    maxWindow = Math.max(maxWindow, metrics.reserved);
    maxTemporary = Math.max(maxTemporary, Number(metrics.temporary));
    maxDb = Math.max(maxDb, Number(metrics.bytes));
    parentRss = Math.max(parentRss, process.memoryUsage().rss);
    if (
      maxQueue > 4 ||
      maxPhysicalQueue > 4 ||
      maxWindow > config.INGEST_DISPATCH_WINDOW
    )
      throw new Error("Dispatch window exceeded");
    if (progress.published && !firstPublication)
      firstPublication = Date.now() - started;
    if (progress.published && !paused) {
      await state.controlBatch(batch, "paused");
      paused = true;
      pauseAt = Date.now();
    }
    if (paused && !resumed && Date.now() - pauseAt > 1500) {
      const active = Number(
        (
          await pool.query(
            "SELECT count(*) n FROM job_runs WHERE type='ingest.process' AND status='running'",
          )
        ).rows[0].n,
      );
      if (!active) {
        if (!pausedPublished) {
          pausedPublished = progress.published;
          pauseAt = Date.now();
        } else if (Date.now() - pauseAt > 1000) {
          if (progress.published !== pausedPublished)
            throw new Error("Pause allowed new work");
          await state.controlBatch(batch, "active");
          resumed = true;
          interactive = await ctx.jobs.enqueue(
            "search.index",
            {},
            { priority: "interactive" },
          );
        }
      }
    }
    if (interactive && interactiveObservedMs === undefined) {
      const job = await ctx.jobs.getJob(interactive);
      if (job?.status === "completed")
        interactiveObservedMs = Date.now() - new Date(job.createdAt).getTime();
    }
    if (
      values.terminate &&
      resumed &&
      !killed &&
      progress.settled < Math.max(1, count - 1)
    ) {
      const running = await pool.query(
        "SELECT e.worker_id,j.id FROM job_runs j JOIN job_execution_attempts e ON e.id=j.execution_id WHERE j.type='ingest.process' AND j.status='running' LIMIT 1",
      );
      if (running.rowCount) {
        const target = byWorker.get(running.rows[0].worker_id);
        if (target) {
          killAt = Date.now();
          await stop(target, true);
          await start();
          killed = true;
        }
      }
    }
    if (
      killed &&
      !recoveredAt &&
      (
        await pool.query(
          "SELECT 1 FROM job_execution_attempts WHERE reason='lease_expired' LIMIT 1",
        )
      ).rowCount
    )
      recoveredAt = Date.now();
    if (samples.length < 3600)
      samples.push({
        elapsedMs: Date.now() - started,
        ...progress,
        ...metrics,
      });
    if (progress.settled === count) break;
    if (Date.now() - started > Number(values.timeout) * 1000)
      throw new Error("Benchmark timeout");
    await delay(250);
  }
  // Wait for the independently dispatched cleanup and interactive request too.
  while (
    Number(
      (
        await pool.query(
          "SELECT count(*) n FROM job_runs WHERE status IN ('queued','running')",
        )
      ).rows[0].n,
    )
  ) {
    if (Date.now() - started > Number(values.timeout) * 1000)
      throw new Error("Cleanup timeout");
    await delay(250);
  }
  const summary = await state.readBatch(batch);
  if (values.terminate && (!killed || !recoveredAt))
    throw new Error(
      "Requested termination and lease recovery were not observed",
    );
  const identities = new Map<string, string>(),
    ambiguous = new Map<string, { published: number; review: number }>();
  let verified = 0;
  for await (const entry of manifest(root)) {
    const item = (
      await pool.query("SELECT * FROM ingest_items WHERE source_identity=$1", [
        "synthetic:" + entry.index,
      ])
    ).rows[0];
    if (!item) throw new Error("Missing durable item");
    if (
      entry.expected === "unsupported" &&
      item.terminal_state !== "unsupported"
    )
      throw new Error("Expected rejected fixture " + entry.index);
    if (
      entry.expected === "published" &&
      item.publication_state !== "published"
    )
      throw new Error(
        "Expected publication " + entry.index + ": " + item.error,
      );
    if (entry.expected === "ambiguous") {
      const group = ambiguous.get(entry.identity) ?? {
        published: 0,
        review: 0,
      };
      if (item.publication_state === "published") group.published++;
      else if (item.terminal_state === "needs_attention") group.review++;
      else throw new Error("Unexpected ambiguous outcome");
      ambiguous.set(entry.identity, group);
    }
    if (item.work_id) {
      const stages = Number(
        (
          await pool.query(
            "SELECT count(DISTINCT stage) n FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
            [item.id],
          )
        ).rows[0].n,
      );
      if (stages !== 10)
        throw new Error("Published item lacks ten durable stage outcomes");
      const prior = identities.get(entry.identity);
      if (prior && prior !== item.work_id)
        throw new Error("Duplicate canonical identity");
      identities.set(entry.identity, item.work_id);
      const file = (
        await pool.query(
          "SELECT f.*,s.root_path FROM files f JOIN storage_locations s ON s.id=f.storage_location_id WHERE f.id=$1",
          [item.file_id],
        )
      ).rows[0];
      const content = await fs.readFile(
        path.join(file.root_path, file.relative_path),
      );
      if (createHash("sha256").update(content).digest("hex") !== entry.sha256)
        throw new Error("Destination bytes differ");
    }
    if (
      createHash("sha256")
        .update(await fs.readFile(path.join(root, entry.path)))
        .digest("hex") !== entry.sha256
    )
      throw new Error("Original modified");
    verified++;
  }
  for (const group of ambiguous.values())
    if (group.published !== 1 || group.review !== 1)
      throw new Error("Ambiguous group merged incorrectly");
  const canonical = Number(
      (await pool.query("SELECT count(*) n FROM books")).rows[0].n,
    ),
    membership = Number(
      (
        await pool.query(
          "SELECT count(*) n FROM library_memberships WHERE user_id=$1",
          [owner],
        )
      ).rows[0].n,
    );
  if (canonical !== identities.size || membership !== identities.size)
    throw new Error("Canonical/membership count mismatch");
  const stages = (
    await pool.query(`SELECT stage,count(*)::int attempts,round(avg(extract(epoch FROM finished_at-started_at)*1000)::numeric,2) mean_ms,
 round(percentile_cont(0.95) WITHIN GROUP(ORDER BY extract(epoch FROM finished_at-started_at)*1000)::numeric,2) p95_ms FROM ingestion_stage_attempts WHERE finished_at IS NOT NULL GROUP BY stage`)
  ).rows;
  // The observer can be busy restarting a worker. Measure persisted timestamps
  // separately so startup time isn't mistaken for queue or indexing time.
  const timing = interactive
    ? (
        await pool.query(
          `SELECT round(extract(epoch FROM (j.completed_at-j.created_at))*1000)::int total,
      round(extract(epoch FROM (min(a.started_at)-j.created_at))*1000)::int waiting,
      round(extract(epoch FROM (j.completed_at-min(a.started_at)))*1000)::int execution
    FROM job_runs j LEFT JOIN job_execution_attempts a ON a.run_id=j.id
    WHERE j.id=$1 AND j.status='completed' GROUP BY j.id`,
          [interactive],
        )
      ).rows[0]
    : undefined;
  if (interactive && timing?.total == null)
    throw Error("Interactive indexing did not complete");
  const elapsed = Date.now() - started;
  const report = {
    version: 1,
    workload: marker.options,
    environment: {
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      postgres: (await pool.query("SHOW server_version")).rows[0]
        .server_version,
      cpus: os.cpus().length,
      totalMemory: os.totalmem(),
      freeMemory: os.freemem(),
      workers: workersCount,
      cpuModels: [...new Set(os.cpus().map((cpu) => cpu.model))],
      deployment: process.env.FEYLORE_BENCH_DEPLOYMENT ?? "unspecified",
      resourceLimits:
        process.env.FEYLORE_BENCH_RESOURCE_LIMITS ??
        "unspecified; record host/container limits separately",
      initialDatabase: "fresh-empty; migrated by harness",
      sourceFilesystem: await fs.statfs(root),
      destinationFilesystem: await fs.statfs(runRoot),
    },
    effectivePolicy: policy,
    // Selected profile label from CI/dispatch; policy remains embedded-only.
    presetLabel: process.env.FEYLORE_BENCH_PRESET || null,
    registrationMs: started - runtimeStart,
    elapsedMs: elapsed,
    itemsPerSecond: count / (elapsed / 1000),
    publishedPerSecond: summary.progress.published / (elapsed / 1000),
    firstPublicationMs: firstPublication,
    maxWorkerRss: rss,
    maxWorkerHeap: heap,
    maxTotalWorkerRss: totalWorkerRss,
    maxParentRss: parentRss,
    maxActiveQueue: maxQueue,
    maxPhysicalQueue,
    maxTemporaryFileBytes: maxTemporaryFiles,
    maxIngestionWindow: maxWindow,
    maxTemporaryReservedBytes: maxTemporary,
    databaseGrowthBytes: maxDb - dbBefore,
    summary: summary.progress,
    canonical,
    membership,
    cleanup: (
      await pool.query(
        "SELECT (SELECT count(*) FROM job_runs WHERE type='ingest.cleanup' AND status='completed')::int completed,(SELECT count(*) FROM job_runs WHERE type='ingest.cleanup' AND status='failed')::int failed,(SELECT count(*) FROM ingestion_artifacts WHERE owner='temporary' AND lifecycle='retained')::int retained_artifacts",
      )
    ).rows[0],
    verified,
    paused,
    resumed,
    interactiveMs: timing?.total,
    interactiveWaitMs: timing?.waiting,
    interactiveExecutionMs: timing?.execution,
    interactiveObservedMs,
    terminationRequested: !!values.terminate,
    workerKilled: killed,
    recoveryMs: killAt && recoveredAt ? recoveredAt - killAt : null,
    stages,
    samples,
    runRoot,
  };
  const output = values.output ?? path.join(runRoot, "benchmark-results.json");
  await fs.writeFile(output, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, samples: undefined }, null, 2));
} finally {
  for (const child of workers) await stop(child);
  await ctx.jobs.stop();
  await pool.end();
}
