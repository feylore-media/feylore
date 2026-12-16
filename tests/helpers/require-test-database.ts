import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import "./handle-pg-pool-errors.js";
import { testDatabaseUrl } from "./test-database.js";
import { createPool } from "../../src/server/db/client.js";
import { applyStartupMigrations } from "../../src/server/db/startup-migrations.js";

export default async function requireTestDatabase() {
  const raw = testDatabaseUrl(),
    prefix =
      "feylore_test_" + randomUUID().replaceAll("-", "").slice(0, 12) + "_",
    templateName = prefix + "template";
  const admin = createPool(raw);
  try {
    await admin.query(`CREATE DATABASE "${templateName}"`);
  } finally {
    await admin.end();
  }
  const templateStart = Date.now();
  const templateUrl = new URL(raw);
  templateUrl.pathname = "/" + templateName;
  const template = createPool(templateUrl.toString());
  try {
    await applyStartupMigrations(template);
  } catch (error) {
    await template.end();
    const failed = createPool(raw);
    try {
      await failed.query(`DROP DATABASE "${templateName}" WITH (FORCE)`);
    } finally {
      await failed.end();
    }
    throw error;
  }
  await template.end();
  if (process.env.FEYLORE_TEST_TIMING_LOG === "1") {
    console.log(
      `[test-timing] migrated template ${templateName} in ${Date.now() - templateStart}ms`,
    );
  }
  process.env.FEYLORE_TEST_ADMIN_URL = raw;
  process.env.FEYLORE_TEST_TEMPLATE_URL = templateUrl.toString();
  process.env.FEYLORE_TEST_DATABASE_PREFIX = prefix;

  // Workers have exited before global teardown. Only this run's generated databases
  // and explicitly named temporary fixture roots can be removed.
  return async () => {
    const cleanup = createPool(raw);
    try {
      const databases = (
        await cleanup.query(
          "SELECT datname FROM pg_database WHERE starts_with(datname,$1)",
          [prefix],
        )
      ).rows as { datname: string }[];
      for (const { datname } of databases) {
        if (!datname.startsWith(prefix) || !/^[a-z0-9_]{1,63}$/.test(datname))
          throw new Error("Unexpected test database identity");
        const connection = new URL(raw);
        connection.pathname = "/" + datname;
        const fixture = createPool(connection.toString());
        try {
          const exists = (
            await fixture.query(
              "SELECT to_regclass('public.storage_locations') present",
            )
          ).rows[0]?.present;
          if (exists) {
            const roots = (
              await fixture.query("SELECT root_path FROM storage_locations")
            ).rows as { root_path: string }[];
            for (const { root_path: root } of roots) {
              const absolute = path.resolve(root),
                relative = path.relative(path.resolve(os.tmpdir()), absolute);
              if (
                path.dirname(relative) === "." &&
                [
                  "feylore-admin-",
                  "feylore-clubs-",
                  "feylore-download-audio-auth-",
                  "feylore-ingest-",
                  "feylore-lib-",
                  "feylore-import-",
                  "feylore-ab-import-",
                  "feylore-music-ingest-",
                ].some((p) => path.basename(relative).startsWith(p))
              )
                await fs.rm(absolute, { recursive: true, force: true });
            }
          }
        } finally {
          await fixture.end().catch(() => {});
        }
        // Kick remaining backends (e.g. late pg-boss clients in workers) before drop.
        await cleanup.query(
          `SELECT pg_terminate_backend(pid)
           FROM pg_stat_activity
           WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [datname],
        );
        await cleanup.query(`DROP DATABASE "${datname}" WITH (FORCE)`);
        await fs
          .rm(path.join(os.tmpdir(), `feylore-worker-${datname}`), {
            recursive: true,
            force: true,
          })
          .catch(() => {});
      }
    } finally {
      await cleanup.end().catch(() => {});
    }
  };
}
