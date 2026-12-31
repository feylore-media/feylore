import { and, eq } from "drizzle-orm";
import type { AppContext } from "../../context.js";
import * as schema from "../../db/schema.js";
import { formatTaskImportResultSummary } from "../../../shared/task-platform.js";
import { TaskFailure } from "../jobs/execution.js";
import { JOB_TYPES } from "../jobs/types.js";
import {
  deleteExpiredGoodreadsImports,
  runGoodreadsImport,
} from "./goodreads-import.js";

const STAGING_CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

export async function registerGoodreadsImportHandler(
  ctx: AppContext,
): Promise<() => void> {
  await deleteExpiredGoodreadsImports(ctx);
  const cleanup = setInterval(() => {
    void deleteExpiredGoodreadsImports(ctx).catch(() =>
      ctx.jobs.execution.logs.record(
        "error",
        "imports",
        "goodreads.staging_cleanup.failed",
      ),
    );
  }, STAGING_CLEANUP_INTERVAL_MS);
  cleanup.unref();

  await ctx.jobs.execution.register(
    JOB_TYPES.GOODREADS_IMPORT,
    async (payload, signal) => {
      const importId = String(payload.importId);
      const jobId = String(payload.feyloreJobId);
      const userId = String(payload.userId);
      try {
        const staging = await ctx.db.query.goodreadsImportStaging.findFirst({
          where: and(
            eq(schema.goodreadsImportStaging.id, importId),
            eq(schema.goodreadsImportStaging.userId, userId),
          ),
        });
        if (!staging) throw new TaskFailure("permanent");
        const result = await runGoodreadsImport(ctx, {
          jobId,
          userId,
          records: staging.records,
          options: staging.options,
          signal,
        });
        await ctx.jobs.updateStatus(jobId, "running", {
          progress: 100,
          logExcerpt: formatTaskImportResultSummary(result),
        });
      } finally {
        await ctx.db
          .delete(schema.goodreadsImportStaging)
          .where(
            and(
              eq(schema.goodreadsImportStaging.id, importId),
              eq(schema.goodreadsImportStaging.userId, userId),
            ),
          );
      }
    },
  );
  return () => clearInterval(cleanup);
}
