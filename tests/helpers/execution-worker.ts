import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { createDb, createPool } from "../../src/server/db/client.js";
import { systemSettings } from "../../src/server/db/schema.js";
import { executionScope } from "../../src/server/db/execution-fence.js";
import { JobService } from "../../src/server/modules/jobs/service.js";
import { builtInTasks } from "../../src/server/modules/jobs/registry.js";
import { IngestionStateService } from "../../src/server/modules/ingest/state-service.js";
import { createContext } from "../../src/server/context.js";
import { loadConfig } from "../../src/server/config.js";

export const task = "test.execution";
export function registry() {
  const registry = builtInTasks();
  registry.register({ key: task, version: 1, queue: task,
    input: z.object({ mode: z.enum(["finish", "hold", "crash", "stale", "pipeline"]), itemId: z.string().uuid().optional() }),
    resource: "test-worker", concurrency: 1, priority: "bulk", cancellation: "cooperative", maxAttempts: 2 });
  return registry;
}

async function worker() {
  const pool = createPool(process.env.FEYLORE_EXECUTION_TEST_URL!);
  const db = createDb(pool);
  const jobs = new JobService(db, process.env.FEYLORE_EXECUTION_TEST_URL!, registry());
  let release: (() => void) | undefined;
  process.on("message", async message => {
    if (typeof message === "object" && message && "delivery" in message && "runId" in message) {
      await jobs.execution.deliver(task, String(message.delivery), String(message.runId));
    }
    if (message === "release") release?.();
    if (message === "stop") {
      release?.();
      await jobs.stop();
      await pool.end();
      process.disconnect?.();
    }
  });
  await jobs.start();
  await jobs.execution.register(task, async (data, signal) => {
    const execution = executionScope.getStore()!;
    process.send?.({ event: "started", id: execution.runId, attempt: execution.attemptId });
    if (data.mode === "pipeline") {
      const ctx = createContext(loadConfig(),db);
      const original = ctx.ingest.capabilities.execute.bind(ctx.ingest.capabilities);
      ctx.ingest.capabilities.execute = async (...args) => {
        if (args[0].operation === "destination-name" && process.env.FEYLORE_CRASH_WORKER === "true") {
          process.send?.({event:"checkpoint",id:execution.runId});
          await delay(60_000);
        }
        return original(...args);
      };
      await ctx.ingest.getPipeline().process(String(data.itemId));
      return;
    }
    if (typeof data.itemId === "string") {
      const state = new IngestionStateService(db);
      const recovered = await state.recover(data.itemId);
      if (!recovered.attempts.some(row => row.outcome === "completed")) {
        const attempt = await state.startAttempt(data.itemId,"extraction","opf",
          {id:"test.opf",version:"1",contractVersion:"1",configurationVersion:"1"});
        await state.checkpoint(attempt,"completed",{title:"Survives termination"});
      }
      process.send?.({event:"checkpoint",id:execution.runId});
    }
    if (data.mode === "stale" && (await jobs.getJob(execution.runId))?.attemptCount === 1) {
      await new Promise<void>(resolve => { release = resolve; });
      release = undefined;
    }
    if (data.mode === "hold") {
      while (!signal.aborted && !release) {
        await new Promise<void>(resolve => {
          release = resolve;
          signal.addEventListener("abort", resolve.bind(undefined, undefined), { once: true });
        });
      }
      release = undefined;
    }
    if (data.mode === "crash" && process.env.FEYLORE_CRASH_WORKER === "true") {
      await delay(60_000);
    }
    // Deliberately try the database write even after cancellation.
    try { await db.transaction(async tx => {
      await tx.insert(systemSettings).values({ key: execution.runId, value: { attempt: execution.attemptId } });
    }); } catch (error) {
      process.send?.({ event: "write-rejected", id: execution.runId });
      throw error;
    }
  });
  process.send?.({ event: "ready" });
}

if (process.env.FEYLORE_EXECUTION_CHILD === "1") {
  worker().catch(() => process.exit(1));
}
