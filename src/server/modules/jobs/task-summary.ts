import { max, and, eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { JobStatus } from "@shared/api.js";
import { resolveTaskLabels, taskMapKey } from "./task-labels.js";
import { deriveTaskKey } from "./task-key.js";
import type { JobType } from "./types.js";
import {
  formatTaskImportResultSummary,
  parseTaskImportResultSummary,
} from "../../../shared/task-platform.js";

type JobRunRow = typeof schema.jobRuns.$inferSelect;

export interface JobRunDetail {
  id: string;
  type: string;
  taskKey: string;
  status: JobStatus;
  attempts: number;
  error: string | null;
  logExcerpt: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface JobTaskSummary {
  type: string;
  taskKey: string;
  taskLabel: string;
  latest: JobRunDetail;
  failureStreak: number;
  runCount: number;
}

export interface JobsTasksSummary {
  failedCount: number;
  keepsFailingCount: number;
  activeCount: number;
  totalTaskCount: number;
}

export function computeFailureStreak(runsNewestFirst: JobRunRow[]): number {
  const latest = runsNewestFirst[0];
  if (!latest || latest.status === "queued" || latest.status === "running") {
    return 0;
  }

  let streak = 0;
  for (const run of runsNewestFirst) {
    if (run.status === "failed") {
      streak++;
      continue;
    }
    break;
  }
  return streak;
}

export async function listJobTasks(
  db: Database,
  options?: {
    type?: string;
    status?: JobStatus;
    failuresOnly?: boolean;
    limit?: number;
    cursor?: string;
  },
): Promise<{
  data: JobTaskSummary[];
  nextCursor?: string;
  summary: JobsTasksSummary;
}> {
  const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);
  const cte = `WITH ranked AS (SELECT j.*,row_number() OVER(PARTITION BY type,task_key ORDER BY created_at DESC,id DESC) rn FROM job_runs j),
    totals AS (SELECT type,task_key,count(*)::int run_count,coalesce(min(rn) FILTER(WHERE status<>'failed')-1,count(*))::int failure_streak FROM ranked GROUP BY type,task_key),
    latest AS (SELECT r.*,t.run_count,t.failure_streak,CASE WHEN t.failure_streak>=2 THEN 3 WHEN status='failed' THEN 2 WHEN status IN ('queued','running') THEN 1 ELSE 0 END urgency FROM ranked r JOIN totals t USING(type,task_key) WHERE r.rn=1),
    filtered AS (SELECT * FROM latest WHERE ($1::text IS NULL OR type=$1) AND ($2::text IS NULL OR status::text=$2) AND ($3::bool=false OR status='failed'))`;
  const args = [
    options?.type ?? null,
    options?.status ?? null,
    !!options?.failuresOnly,
  ];
  const summaryRows = await db.$client.query(
    `${cte} SELECT count(*)::int total,count(*) FILTER(WHERE status='failed')::int failed,count(*) FILTER(WHERE failure_streak>=2)::int keeps_failing,count(*) FILTER(WHERE status IN ('queued','running'))::int active FROM filtered`,
    args,
  );
  const result = await db.$client.query(
    `${cte} SELECT * FROM filtered WHERE ($4::uuid IS NULL OR (urgency,updated_at,id)<(SELECT urgency,updated_at,id FROM filtered WHERE id=$4)) ORDER BY urgency DESC,updated_at DESC,id DESC LIMIT $5`,
    [...args, options?.cursor ?? null, limit + 1],
  );
  const page = result.rows.slice(0, limit);
  const labels = await resolveTaskLabels(
    db,
    page.map((r) => ({ type: r.type, taskKey: r.task_key })),
  );
  const data: JobTaskSummary[] = page.map((r) => ({
    type: r.type,
    taskKey: r.task_key,
    taskLabel: labels.get(taskMapKey(r.type, r.task_key)) ?? r.task_key,
    runCount: r.run_count,
    failureStreak: r.failure_streak,
    latest: {
      id: r.id,
      type: r.type,
      taskKey: r.task_key,
      status: r.status,
      attempts: Number(r.attempts),
      error:
        typeof r.error === "string" && /^[a-z0-9_.-]{1,120}$/i.test(r.error)
          ? r.error
          : r.error
            ? "task_failed"
            : null,
      logExcerpt: parseTaskImportResultSummary(r.log_excerpt)
        ? formatTaskImportResultSummary(
            parseTaskImportResultSummary(r.log_excerpt)!,
          )
        : null,
      createdAt: r.created_at.toISOString(),
      updatedAt: r.updated_at.toISOString(),
      completedAt: r.completed_at?.toISOString() ?? null,
    },
  }));
  const counts = summaryRows.rows[0];
  return {
    data,
    nextCursor: result.rows.length > limit ? page.at(-1)!.id : undefined,
    summary: {
      totalTaskCount: counts.total,
      failedCount: counts.failed,
      keepsFailingCount: counts.keeps_failing,
      activeCount: counts.active,
    },
  };
}

export async function nextAttemptNumber(
  db: Database,
  type: JobType | string,
  taskKey: string,
): Promise<number> {
  const [row] = await db
    .select({ maxAttempts: max(schema.jobRuns.attempts) })
    .from(schema.jobRuns)
    .where(
      and(eq(schema.jobRuns.type, type), eq(schema.jobRuns.taskKey, taskKey)),
    );
  return (row?.maxAttempts ?? 0) + 1;
}

export async function retryJob(
  db: Database,
  enqueue: (
    type: JobType,
    payload: Record<string, unknown>,
    options?: { singletonKey?: string },
  ) => Promise<string>,
  jobId: string,
): Promise<string | null> {
  const source = await db.query.jobRuns.findFirst({
    where: eq(schema.jobRuns.id, jobId),
  });
  if (!source) return null;
  if (source.status !== "failed" && source.status !== "cancelled") {
    return null;
  }

  const payload = { ...(source.payload ?? {}) };
  delete payload.feyloreJobId;

  const singletonKey =
    source.type === "podcast.feed.sync" && typeof payload.feedId === "string"
      ? `podcast-feed-${payload.feedId}`
      : undefined;

  return enqueue(source.type as JobType, payload, { singletonKey });
}

export { deriveTaskKey };
