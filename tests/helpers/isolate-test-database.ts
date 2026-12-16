import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createPool } from "../../src/server/db/client.js";
import { validateTestDatabaseUrl } from "./test-database.js";

const TEMPLATE_CLONE_LOCK_KEY = 1178949980;

const raw = validateTestDatabaseUrl(process.env.FEYLORE_TEST_ADMIN_URL),
  template = new URL(
    validateTestDatabaseUrl(process.env.FEYLORE_TEST_TEMPLATE_URL),
  ),
  prefix = process.env.FEYLORE_TEST_DATABASE_PREFIX;
if (
  !prefix ||
  !/^feylore_test_[a-f0-9]{12}_$/.test(prefix) ||
  template.pathname !== "/" + prefix + "template"
)
  throw new Error("Run-owned test database template required");

const name = prefix + randomUUID().replaceAll("-", "").slice(0, 16);
const cloneStart = Date.now();
const admin = createPool(raw);
const client = await admin.connect();
try {
  // Serialize CREATE DATABASE ... TEMPLATE across parallel workers to prevent
  // PostgreSQL 55006 ("source database is being accessed by other users").
  await client.query("SELECT pg_advisory_lock($1)", [TEMPLATE_CLONE_LOCK_KEY]);
  try {
    await client.query(
      `CREATE DATABASE "${name}" TEMPLATE "${prefix}template"`,
    );
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [
      TEMPLATE_CLONE_LOCK_KEY,
    ]);
  }
} finally {
  client.release();
  await admin.end();
}

if (process.env.FEYLORE_TEST_TIMING_LOG === "1") {
  console.log(
    `[test-timing] cloned ${name} from ${prefix}template in ${Date.now() - cloneStart}ms`,
  );
}

const fixture = new URL(raw);
fixture.pathname = "/" + name;
for (const key of [
  "DATABASE_URL",
  "TEST_DATABASE_URL",
  "FEYLORE_TEST_DATABASE_URL",
  "FEYLORE_EXECUTION_TEST_URL",
  "FEYLORE_THEME_TEST_DATABASE_URL",
])
  process.env[key] = fixture.toString();

// Give each isolated test file its own filesystem roots so parallel workers
// never collide on shared STORAGE_ROOT, INGEST_ROOT, or LIBRARY_*_ROOT paths.
const workerRoot = path.join(os.tmpdir(), `feylore-worker-${name}`);
process.env.STORAGE_ROOT = path.join(workerRoot, "storage");
process.env.INGEST_ROOT = path.join(workerRoot, "ingest");
process.env.LIBRARY_BOOKS_ROOT = path.join(workerRoot, "books");
process.env.LIBRARY_AUDIOBOOKS_ROOT = path.join(workerRoot, "audiobooks");
process.env.LIBRARY_MUSIC_ROOT = path.join(workerRoot, "music");
