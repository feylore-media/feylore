import { loadConfig } from "../../src/server/config.js";
import { createPool, createDb } from "../../src/server/db/client.js";
import { createContext } from "../../src/server/context.js";
import { registerJobHandlers } from "../../src/server/modules/jobs/service.js";
import { executionScope } from "../../src/server/db/execution-fence.js";

const config = loadConfig(),
  pool = createPool(config.DATABASE_URL),
  ctx = createContext(config, createDb(pool));
if (!new URL(config.DATABASE_URL).pathname.includes("test"))
  throw new Error("Isolated alignment test database required");
let release: (() => void) | undefined;
for (const descriptor of ctx.ingest.capabilities.list()) {
  if (
    ![
      "emit-acoustic-probabilities",
      "align-emissions",
      "publication-conformance",
    ].includes(descriptor.operation) ||
    !descriptor.available
  )
    continue;
  const capability = ctx.ingest.capabilities.resolve({
    module: descriptor.modules[0]!,
    format: descriptor.formats[0]!,
    operation: descriptor.operation,
    before: [],
    after: [],
    primary: descriptor.id,
  })[0]!;
  const execute = capability.execute.bind(capability);
  capability.execute = async (input, config, signal) => {
    process.send?.({
      event: descriptor.operation,
      runId: executionScope.getStore()?.runId,
    });
    if (process.env.HOLD_OPERATION === descriptor.operation)
      await new Promise<void>((resolve, reject) => {
        release = resolve;
        signal.addEventListener("abort", () => reject(new Error("cancelled")), {
          once: true,
        });
      });
    return execute(input, config, signal);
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
