import { buildApp } from "./http/app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/client.js";
import { applyStartupMigrations } from "./db/startup-migrations.js";

async function main() {
  const config = loadConfig();
  if (config.NODE_ENV === "production") {
    const pool = createPool(config.DATABASE_URL);
    try {
      await applyStartupMigrations(pool);
    } finally {
      await pool.end();
    }
  }
  const { app } = await buildApp();
  await app.listen({ port: config.PORT, host: config.HOST });
  app.log.info(
    { component: "server", event: "server.started" },
    "server.started",
  );
  const shutdown = async () => {
    try {
      await app.close();
      process.exitCode = 0;
    } catch {
      app.log.error(
        { component: "server", event: "server.shutdown.failed" },
        "server.shutdown.failed",
      );
      process.exitCode = 1;
    }
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

main().catch(() => {
  console.error(
    JSON.stringify({ component: "server", event: "server.startup.failed" }),
  );
  process.exit(1);
});
