import { loadConfig } from "../../src/server/config.js";
import { createPool, createDb } from "../../src/server/db/client.js";
import { createContext } from "../../src/server/context.js";
import { registerJobHandlers } from "../../src/server/modules/jobs/service.js";
import { IngestionStateService } from "../../src/server/modules/ingest/state-service.js";
import { executionScope } from "../../src/server/db/execution-fence.js";

const config = loadConfig(),
  pool = createPool(config.DATABASE_URL),
  ctx = createContext(config, createDb(pool));
if (!new URL(config.DATABASE_URL).pathname.includes("test"))
  throw new Error("Isolated conversion test database required");
let release: (() => void) | undefined;
if (process.env.HOLD_CONVERSION === "true") {
  const artifact = IngestionStateService.prototype.artifact;
  IngestionStateService.prototype.artifact = async function (...args) {
    const id = await artifact.apply(this, args);
    if (args[1].key.startsWith("conversion:output:")) {
      process.send?.({
        event: "converted-artifact",
        itemId: args[0],
        runId: executionScope.getStore()!.runId,
        executionId: executionScope.getStore()!.attemptId,
      });
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    }
    return id;
  };
}
await ctx.files.loadStorageLocations();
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
process.send?.({ event: "ready" });
process.on("message", async (message) => {
  if (message === "release") release?.();
  if (message === "stop") {
    release?.();
    await ctx.jobs.stop();
    await pool.end();
    process.disconnect?.();
  }
});
