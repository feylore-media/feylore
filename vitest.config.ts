import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { validateTestDatabaseUrl } from "./tests/helpers/test-database.js";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (testDatabaseUrl) {
  validateTestDatabaseUrl(testDatabaseUrl);
  process.env.DATABASE_URL = testDatabaseUrl;
  process.env.TEST_DATABASE_URL = testDatabaseUrl;
  process.env.FEYLORE_TEST_DATABASE_URL = testDatabaseUrl;
  process.env.FEYLORE_EXECUTION_TEST_URL = testDatabaseUrl;
}
const testLibraryRoot = path.join(os.tmpdir(), `feylore-tests-${randomUUID()}`);
process.env.STORAGE_ROOT = path.join(testLibraryRoot, "storage");
process.env.INGEST_ROOT = path.join(testLibraryRoot, "ingest");
process.env.LIBRARY_BOOKS_ROOT = path.join(testLibraryRoot, "books");
process.env.LIBRARY_AUDIOBOOKS_ROOT = path.join(testLibraryRoot, "audiobooks");
process.env.LIBRARY_MUSIC_ROOT = path.join(testLibraryRoot, "music");

const requestedWorkers = Number.parseInt(
  process.env.FEYLORE_TEST_WORKERS ?? "",
  10,
);
const parallelWorkers =
  Number.isFinite(requestedWorkers) && requestedWorkers > 1
    ? requestedWorkers
    : 1;

export default defineConfig({
  plugins: [react()],
  test: {
    globalSetup: ["./tests/helpers/require-test-database.ts"],
    setupFiles: [
      "./tests/helpers/handle-pg-pool-errors.ts",
      "./tests/helpers/isolate-test-database.ts",
    ],
    environment: "node",
    include: ["tests/**/*.test.ts"],
    testTimeout: 30000,
    hookTimeout: 30000,
    pool: "forks",
    fileParallelism: parallelWorkers > 1,
    ...(parallelWorkers > 1 ? { maxWorkers: parallelWorkers } : {}),
  },
  resolve: {
    alias: {
      "@shared": path.resolve(import.meta.dirname, "src/shared"),
    },
  },
});
