import { loadConfig } from "../../src/server/config.js";
import { createPool, createDb } from "../../src/server/db/client.js";
import { createContext } from "../../src/server/context.js";
import { registerJobHandlers } from "../../src/server/modules/jobs/service.js";

// Same handlers, leases, fencing and admission as production; omit unrelated
// sweeps and watcher discovery because this harness pre-registers its manifest.
const config = loadConfig();
if (!/test|bench/.test(new URL(config.DATABASE_URL).pathname))
  throw new Error("Isolated benchmark database required");
const pool = createPool(config.DATABASE_URL),
  ctx = createContext(config, createDb(pool));
await ctx.files.loadStorageLocations();
await ctx.jobs.start();
await registerJobHandlers(
  ctx.jobs,
  ctx.files,
  ctx.books,
  ctx.audiobooks,
  ctx.movies,
  ctx.tv,
  ctx.podcasts,
  ctx.people,
  ctx.music,
  ctx.metadata,
  ctx.metadataPolicy,
  ctx.metadataCanonical,
  ctx.metadataRegistry,
  ctx.metadataFormatting,
  ctx.coverPipeline,
  ctx.db,
  ctx.downloads,
  ctx.representations,
  ctx.epubPublication,
  ctx.playback,
  ctx.search,
  ctx.ingest.getPipeline(),
);
const timer = setInterval(
  () => process.send?.({ event: "memory", ...process.memoryUsage() }),
  500,
);
process.send?.({ event: "ready", workerId: ctx.jobs.execution.workerIdentity });
process.on("message", async (message) => {
  if (message === "stop") {
    clearInterval(timer);
    await ctx.jobs.stop();
    await pool.end();
    process.disconnect?.();
  }
});
