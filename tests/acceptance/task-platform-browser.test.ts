import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { it } from "vitest";
import { preview } from "vite";
import { registerMaintenanceHandlers } from "../../src/server/modules/jobs/maintenance.js";
import { createIngestTestContext } from "../helpers/ingest-setup.js";

it.runIf(process.env.FEYLORE_TASK_BROWSER === "true")(
  "serves isolated task administration browser acceptance",
  async () => {
    const test = await createIngestTestContext(
      "tasks-browser@test.local",
      false,
    );
    await test.pool.query(
      `WITH seeded AS (INSERT INTO job_runs(id,type,task_key,status,outcome,completed_at,correlation_id) SELECT gen_random_uuid(),'stats.backfill',gen_random_uuid()::text,CASE WHEN n=1 THEN 'failed' ELSE 'completed' END::job_status,CASE WHEN n=1 THEN 'permanent' ELSE 'success' END,now(),gen_random_uuid() FROM generate_series(1,53) n RETURNING id,outcome) INSERT INTO job_execution_attempts(id,run_id,worker_id,outcome,reason,finished_at) SELECT gen_random_uuid(),id,gen_random_uuid(),outcome,CASE WHEN outcome='success' THEN 'handler_completed' ELSE 'handler_failed' END,now() FROM seeded;`,
    );
    await registerMaintenanceHandlers(test.ctx, { installSchedules: false });
    const maintenance = await test.ctx.jobs.enqueue(
      "maintenance.filesystem",
      { storageId: test.libraryStorageId },
      { actorUserId: test.userId, trigger: "manual" },
    );
    for (
      let n = 0;
      n < 100 &&
      (await test.ctx.jobs.getJob(maintenance))?.status !== "completed";
      n++
    )
      await delay(100);
    await test.app.listen({ host: "0.0.0.0", port: 3000 });
    const vite = await preview({
      configFile: false,
      root: "/app",
      build: { outDir: "/app/dist/web" },
      preview: {
        host: "0.0.0.0",
        port: 5173,
        proxy: { "/api": "http://localhost:3000" },
      },
    });
    console.log("Task administration browser fixture ready");
    try {
      while (
        !(await fs.stat("/tmp/tasks86-browser-done").then(
          () => true,
          () => false,
        ))
      )
        await delay(1000);
    } finally {
      await new Promise<void>((resolve) =>
        vite.httpServer.close(() => resolve()),
      );
      await test.app.close();
      await fs.rm(test.ingestRoot, { recursive: true, force: true });
      await fs.rm(test.libraryRoot, { recursive: true, force: true });
    }
  },
  3600000,
);
