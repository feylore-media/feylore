import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { manifest, assertRoot, type WorkloadEntry } from "./workload.js";
import { createPool, createDb } from "../../src/server/db/client.js";
import { loadConfig } from "../../src/server/config.js";
import { createContext } from "../../src/server/context.js";
import { applyStartupMigrations } from "../../src/server/db/startup-migrations.js";

const { values } = parseArgs({
  options: {
    root: { type: "string" },
    output: { type: "string" },
    workers: { type: "string", default: "2" },
    "runtime-root": { type: "string" },
    "allow-large": { type: "boolean" },
    prerequisite: { type: "string" },
  },
});

if (!values.root) throw new Error("--root required");
const root = await fs.realpath(values.root);
const marker = JSON.parse(
  await fs.readFile(path.join(root, ".synthetic-epub-workload.json"), "utf8"),
);
if (marker.kind !== "feylore-synthetic-epub" || marker.root !== root) {
  throw new Error("Synthetic workload required");
}

const url = process.env.DATABASE_URL;
if (!url || !/^\/feylore_(?:test|bench)_/.test(new URL(url).pathname)) {
  throw new Error(
    "Isolated DATABASE_URL required (feylore_test_* or feylore_bench_*)",
  );
}

const count = Number(marker.options.count);
const concurrency = Math.max(1, Math.min(8, Number(values.workers) || 2));
const runtimeBase = assertRoot(values["runtime-root"] ?? os.tmpdir());
await fs.mkdir(runtimeBase, { recursive: true });
const runRoot = await fs.mkdtemp(
  path.join(runtimeBase, "feylore-intake-bench-"),
);

process.env.NODE_ENV = "test";
process.env.STORAGE_ROOT = path.join(runRoot, "application");
process.env.LIBRARY_BOOKS_ROOT = path.join(runRoot, "managed");

const config = loadConfig();
const pool = createPool(url);
const db = createDb(pool);
const ctx = createContext(config, db);

const owner = randomUUID();
const source = randomUUID();
const destination = randomUUID();
const library = randomUUID();
const role = randomUUID();
const permission = randomUUID();

try {
  await migrate(db, { migrationsFolder: "./drizzle" });
  await applyStartupMigrations(pool);
  const existingRows = Number(
    (
      await pool.query(
        "SELECT (SELECT count(*) FROM import_activity)+(SELECT count(*) FROM users)+(SELECT count(*) FROM books)+(SELECT count(*) FROM job_runs)+(SELECT count(*) FROM storage_locations) n",
      )
    ).rows[0].n,
  );
  if (existingRows !== 0) {
    throw new Error("Benchmark requires a fresh isolated database");
  }

  await fs.mkdir(config.LIBRARY_BOOKS_ROOT, { recursive: true });
  await fs.mkdir(config.STORAGE_ROOT, { recursive: true });

  await pool.query(
    "INSERT INTO users(id,email,username,display_name,password_hash) VALUES($1,$2,$3,'Synthetic benchmark','not-a-password')",
    [owner, `${owner}@test.local`, `bench-${owner.slice(0, 8)}`],
  );
  await pool.query("INSERT INTO roles(id,name) VALUES($1,$2)", [
    role,
    `benchmark-${role.slice(0, 8)}`,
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
  await ctx.files.loadStorageLocations();

  const entries: WorkloadEntry[] = [];
  let totalInputBytes = 0;
  for await (const entry of manifest(root)) {
    const actual = path.resolve(root, entry.path);
    if (!actual.startsWith(root + path.sep)) {
      throw new Error("Unsafe manifest path");
    }
    const bytes = await fs.readFile(actual);
    if (
      bytes.length !== entry.size ||
      createHash("sha256").update(bytes).digest("hex") !== entry.sha256
    ) {
      throw new Error("Workload does not match manifest");
    }
    totalInputBytes += bytes.length;
    entries.push(entry);
  }
  if (entries.length !== count) throw new Error("Manifest count mismatch");

  // Group into 10-item deterministic blocks so within each block slot 0 runs
  // before slot 2/3/8 and slot 4 runs before slot 5, while blocks run concurrently.
  const blocks: WorkloadEntry[][] = [];
  for (let i = 0; i < entries.length; i += 10) {
    blocks.push(entries.slice(i, i + 10));
  }

  const dbBefore = Number(
    (await pool.query("SELECT pg_database_size(current_database()) n")).rows[0]
      .n,
  );
  const startedAt = performance.now();
  let firstRegisteredMs: number | null = null;
  let peakRss = process.memoryUsage().rss;
  let peakHeap = process.memoryUsage().heapUsed;

  const outcomes = {
    registered: 0,
    duplicate: 0,
    skipped: 0,
    attention: 0,
    failed: 0,
  };
  let totalHashPasses = 0;
  let maxHashPasses = 0;
  let nextBlock = 0;

  const workerLoop = async () => {
    while (nextBlock < blocks.length) {
      const block = blocks[nextBlock++]!;
      for (const entry of block) {
        const res = await ctx.intake.registerFile({
          userId: owner,
          libraryId: library,
          sourceKind: "scan",
          sourceStorageLocationId: source,
          sourceRelativePath: entry.path,
          originalFilename: path.basename(entry.path),
          options: {
            storageMode: "managed",
            duplicateHandling: "skip",
            metadataMode: "embedded-only",
            convertBeforeRegister: false,
            alignAfterRegister: false,
            verifyManagedCopy: false,
          },
        });
        outcomes[res.outcome] += 1;
        totalHashPasses += res.hashPasses;
        if (res.hashPasses > maxHashPasses) maxHashPasses = res.hashPasses;
        if (res.outcome === "registered" && firstRegisteredMs === null) {
          firstRegisteredMs = Math.round(performance.now() - startedAt);
        }
        const mem = process.memoryUsage();
        if (mem.rss > peakRss) peakRss = mem.rss;
        if (mem.heapUsed > peakHeap) peakHeap = mem.heapUsed;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(concurrency, blocks.length) }, () =>
      workerLoop(),
    ),
  );

  const elapsedMs = Math.round(performance.now() - startedAt);
  const dbAfter = Number(
    (await pool.query("SELECT pg_database_size(current_database()) n")).rows[0]
      .n,
  );

  const counts = (
    await pool.query(`SELECT
      (SELECT count(*)::int FROM books) books,
      (SELECT count(*)::int FROM library_memberships WHERE target_type='book') memberships,
      (SELECT count(*)::int FROM representations) representations,
      (SELECT count(*)::int FROM files) files,
      (SELECT count(*)::int FROM import_activity) activity,
      (SELECT count(*)::int FROM job_runs) jobs,
      (SELECT count(*)::int FROM job_runs WHERE type='ingest.cleanup') cleanup_jobs`)
  ).rows[0];

  const elapsedSeconds = Math.max(0.001, elapsedMs / 1000);
  const successfulCount = outcomes.registered + outcomes.duplicate;
  const report = {
    workload: {
      count,
      totalInputBytes,
      concurrency,
    },
    timing: {
      elapsedMs,
      firstRegisteredMs,
      inputItemsPerSecond: Number((count / elapsedSeconds).toFixed(2)),
      registeredItemsPerSecond: Number(
        (outcomes.registered / elapsedSeconds).toFixed(2),
      ),
      successfulItemsPerSecond: Number(
        (successfulCount / elapsedSeconds).toFixed(2),
      ),
    },
    outcomes,
    database: {
      bytesBefore: dbBefore,
      bytesAfter: dbAfter,
      growthBytes: dbAfter - dbBefore,
      growthMiB: Number(((dbAfter - dbBefore) / (1024 * 1024)).toFixed(2)),
      bytesPerItem: Math.round((dbAfter - dbBefore) / count),
      counts,
    },
    hashing: {
      totalHashPasses,
      avgHashPassesPerItem: Number((totalHashPasses / count).toFixed(2)),
      maxHashPassesPerItem: maxHashPasses,
    },
    memory: {
      peakRssBytes: peakRss,
      peakRssMiB: Number((peakRss / (1024 * 1024)).toFixed(1)),
      peakHeapMiB: Number((peakHeap / (1024 * 1024)).toFixed(1)),
    },
  };

  console.log(JSON.stringify(report, null, 2));
  if (values.output) {
    await fs.writeFile(values.output, JSON.stringify(report, null, 2));
  }
} finally {
  await pool.end();
  await fs.rm(runRoot, { recursive: true, force: true }).catch(() => {});
}
