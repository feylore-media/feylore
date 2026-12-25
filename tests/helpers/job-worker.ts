import { z } from "zod";
import { createPool, createDb } from "../../src/server/db/client.js";
import { JobService } from "../../src/server/modules/jobs/service.js";
import { TaskRegistry } from "../../src/server/modules/jobs/registry.js";
import {
  executionAwarePool,
  executionScope,
} from "../../src/server/db/execution-fence.js";

export const task = "test.fenced-worker";

export function registry() {
  const r = new TaskRegistry();
  r.register({
    key: task,
    owner: "test",
    version: 1,
    queue: task,
    input: z.object({
      mode: z.enum(["crash", "hold", "stale", "finish"]),
    }),
    resource: "test-worker",
    concurrency: 1,
    priority: "normal",
    cancellation: "cooperative",
    maxAttempts: 2,
  });
  return r;
}

if (process.env.FEYLORE_EXECUTION_CHILD === "1") {
  const url = process.env.FEYLORE_EXECUTION_TEST_URL!;
  const rawPool = createPool(url);
  const fencedPool = executionAwarePool(rawPool);
  const db = createDb(fencedPool);
  const jobs = new JobService(db, url, registry());
  const crash = process.env.FEYLORE_CRASH_WORKER === "true";

  let release: (() => void) | undefined;
  process.on("message", (msg: unknown) => {
    if (msg === "release") {
      release?.();
      release = undefined;
    } else if (msg === "stop") {
      release?.();
      void jobs
        .stop()
        .then(() => rawPool.end())
        .then(() => process.disconnect?.());
    } else if (
      msg &&
      typeof msg === "object" &&
      "runId" in msg &&
      "delivery" in msg
    ) {
      const m = msg as { runId: string; delivery: string };
      void jobs.execution.deliver(task, m.delivery, m.runId);
    }
  });

  await jobs.start();
  await jobs.execution.register(task, async (payload, signal) => {
    const scope = executionScope.getStore()!;
    const id = scope.runId;
    const mode = String(payload.mode);
    process.send?.({ event: "started", id });

    if (mode === "finish") {
      return;
    }

    if (mode === "crash") {
      if (crash) {
        process.send?.({ event: "checkpoint", id });
        await new Promise(() => {});
      }
      await fencedPool.query(
        `INSERT INTO system_settings(key, value) VALUES($1, $2::jsonb)
         ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
        [id, JSON.stringify({ attempt: scope.attemptId })],
      );
      return;
    }

    if (mode === "hold") {
      await new Promise<void>((resolve) => {
        release = resolve;
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      if (signal.aborted) return;
      await fencedPool.query(
        `INSERT INTO system_settings(key, value) VALUES($1, $2::jsonb)
         ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
        [id, JSON.stringify({ attempt: scope.attemptId })],
      );
      return;
    }

    if (mode === "stale") {
      const run = await jobs.getJob(id);
      if ((run?.attemptCount ?? 1) === 1) {
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        try {
          await fencedPool.query(
            `INSERT INTO system_settings(key, value) VALUES($1, $2::jsonb)
             ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
            [id, JSON.stringify({ attempt: scope.attemptId })],
          );
        } catch {
          process.send?.({ event: "write-rejected", id });
        }
        return;
      }
      await fencedPool.query(
        `INSERT INTO system_settings(key, value) VALUES($1, $2::jsonb)
         ON CONFLICT(key) DO UPDATE SET value = EXCLUDED.value`,
        [id, JSON.stringify({ attempt: scope.attemptId })],
      );
    }
  });

  process.send?.({ event: "ready" });
}
