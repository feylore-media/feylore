import { z } from "zod";
import { loadConfig } from "../../src/server/config.js";
import { createDb, createPool } from "../../src/server/db/client.js";
import { createContext } from "../../src/server/context.js";
import { MaintenanceService } from "../../src/server/modules/jobs/maintenance.js";
import { MaintenanceReporting } from "../../src/server/modules/jobs/maintenance-reporting.js";
import { executionScope } from "../../src/server/db/execution-fence.js";

const config = loadConfig(),
  pool = createPool(config.DATABASE_URL),
  ctx = createContext(config, createDb(pool));
const key = "test.maintenance-recovery";
ctx.jobs.execution.registry.register({
  key,
  owner: "test",
  version: 1,
  queue: key,
  input: z.object({ storageId: z.uuid(), full: z.boolean().default(false) }),
  resource: "maintenance",
  concurrency: 2,
  priority: "maintenance",
  cancellation: "cooperative",
  maxAttempts: 2,
});
let release: (() => void) | undefined,
  paused = false;
const save = MaintenanceReporting.prototype.save;
MaintenanceReporting.prototype.save = async function (...args) {
  await save.apply(this, args);
  if (!paused) {
    paused = true;
    process.send?.({
      event: "checkpoint",
      id: executionScope.getStore()!.runId,
    });
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  }
};
process.on("message", (message) => {
  if (message === "stop") {
    release?.();
    void ctx.jobs
      .stop()
      .then(() => pool.end())
      .then(() => process.disconnect?.());
  }
});
await ctx.jobs.start();
await ctx.files.loadStorageLocations();
await ctx.jobs.execution.register(key, (payload, signal) =>
  new MaintenanceService(ctx).run(
    "maintenance.filesystem",
    { storageId: String(payload.storageId), full: false },
    signal,
  ),
);
process.send?.({ event: "ready" });
