import { setTimeout as delay } from "node:timers/promises";
import { createPool, createDb } from "../../src/server/db/client.js";
import { MetadataProviderRegistry } from "../../src/server/modules/metadata/registry.js";
import { MetadataProviderInfrastructure } from "../../src/server/modules/metadata/provider-infrastructure.js";
import { metadataProviderFixture } from "./metadata-provider-fixture.js";

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("Isolated PostgreSQL required");
const pool = createPool(url),
  provider = metadataProviderFixture(process.env.FEYLORE_PROVIDER_FIXTURE!);
const registry = new MetadataProviderRegistry(
  undefined,
  new MetadataProviderInfrastructure(createDb(pool), "fixture-secret-16-chars"),
);
registry.register({
  key: provider.key,
  contractVersion: provider.contractVersion,
  provider,
});
globalThis.fetch = Object.assign(
  async function spy() {
    process.send?.({ event: "request" });
    if (process.env.FEYLORE_PROVIDER_HANG === "true")
      await new Promise(() => {});
    await delay(300);
    return new Response(JSON.stringify({ title: "From worker" }));
  },
  { mock: true },
) as typeof globalThis.fetch;
try {
  const results = await registry.lookup([provider.key], {
    mediaModule: "books",
    hints: { title: process.env.FEYLORE_PROVIDER_TITLE ?? "Process fixture" },
  });
  process.send?.({ event: "result", results });
} catch {
  process.send?.({ event: "error" });
} finally {
  await pool.end();
  process.disconnect?.();
}
