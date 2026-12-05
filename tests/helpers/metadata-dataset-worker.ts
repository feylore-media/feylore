import { createContext } from "../../src/server/context.js";
import { loadConfig } from "../../src/server/config.js";
import { createDb, createPool } from "../../src/server/db/client.js";
import { JOB_TYPES } from "../../src/server/modules/jobs/types.js";
const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("Isolated test database required");
const pool = createPool(url),
  ctx = createContext(loadConfig(), createDb(pool));
await ctx.jobs.start();
await ctx.jobs.execution.register(
  JOB_TYPES.METADATA_DATASET_IMPORT,
  async (payload, signal) => {
    await ctx.metadataRegistry.datasets!.run(
      String(payload.versionId),
      String(payload.userId),
      signal,
    );
  },
);
process.send?.({ event: "ready" });
process.on("message", async (message) => {
  if (message !== "stop") return;
  await ctx.jobs.stop();
  await pool.end();
  process.disconnect?.();
});
