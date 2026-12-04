import { Pool } from "pg";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export default async function requireTestDatabase() {
  const raw = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!raw)
    throw new Error(
      "Integration tests require TEST_DATABASE_URL or DATABASE_URL",
    );
  const url = new URL(raw);
  if (!url.pathname.toLowerCase().includes("test")) {
    throw new Error(
      "Integration tests require an isolated database whose name contains 'test'",
    );
  }
  process.env.DATABASE_URL = raw;
  process.env.TEST_DATABASE_URL = raw;
  process.env.FEYLORE_TEST_DATABASE_URL = raw;
  process.env.FEYLORE_EXECUTION_TEST_URL = raw;
  const pool = new Pool({
    connectionString: raw,
    connectionTimeoutMillis: 3000,
  });
  try {
    await pool.query("SELECT 1");
  } finally {
    await pool.end();
  }

  return async () => {
    const cleanupPool = new Pool({ connectionString: raw });
    try {
      const { rows } = await cleanupPool.query(
        "SELECT root_path FROM storage_locations",
      );
      const tempRoot = path.resolve(os.tmpdir());
      const prefixes = [
        "feylore-admin-",
        "feylore-clubs-",
        "feylore-download-audio-auth-",
        "feylore-ingest-",
        "feylore-lib-",
      ];
      for (const { root_path: root } of rows as { root_path: string }[]) {
        const absolute = path.resolve(root);
        const relative = path.relative(tempRoot, absolute);
        if (
          path.dirname(relative) === "." &&
          prefixes.some((prefix) => path.basename(relative).startsWith(prefix))
        ) {
          await fs.rm(absolute, { recursive: true, force: true });
        }
      }
    } finally {
      await cleanupPool.end();
    }
  };
}
