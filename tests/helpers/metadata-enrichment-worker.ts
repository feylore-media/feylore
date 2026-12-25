import { createContext } from "../../src/server/context.js";
import { createDb, createPool } from "../../src/server/db/client.js";
import { loadConfig } from "../../src/server/config.js";
import { JOB_TYPES } from "../../src/server/modules/jobs/types.js";
import { applyDefaultTestTimingProfile } from "../../src/server/modules/jobs/timing-profile.js";
import { enrichmentProvider } from "./enrichment-provider.js";
applyDefaultTestTimingProfile();
const url = process.env.TEST_DATABASE_URL!;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("Isolated test database required");
const pool = createPool(url),
  ctx = createContext(loadConfig(), createDb(pool)),
  provider = enrichmentProvider(process.env.ENRICHMENT_PROVIDER!);
ctx.metadataRegistry.register({
  key: provider.key,
  contractVersion: provider.contractVersion,
  provider,
});
globalThis.fetch = Object.assign(
  async function spy() {
    process.send?.({ event: "request" });
    if (process.env.ENRICHMENT_HOLD === "true") await new Promise(() => {});
    return new Response(
      JSON.stringify({ description: "Recovered enrichment" }),
    );
  },
  { mock: true },
) as typeof globalThis.fetch;
await ctx.jobs.start();
await ctx.jobs.execution.register(
  JOB_TYPES.METADATA_ENRICHMENT_CYCLE,
  async (_payload, signal) => {
    await ctx.metadata.enrichment!.cycle(signal);
  },
);
await ctx.jobs.execution.register(
  JOB_TYPES.METADATA_ENRICHMENT_APPLY,
  async (payload, signal) => {
    await ctx.metadata.enrichment!.processSubject(
      String(payload.subjectType),
      String(payload.subjectId),
      signal,
    );
  },
);
process.send?.({ event: "ready" });
process.on("message", async (message) => {
  if (message === "stop") {
    await ctx.jobs.stop();
    await pool.end();
    process.disconnect?.();
  }
});
