import { beforeAll, afterAll, afterEach, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { observeOperations } from "../src/server/modules/jobs/monitoring.js";
import { operationalContext } from "../src/server/modules/jobs/operational-logs.js";
import { TaskOperations } from "../src/server/modules/jobs/operations.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";

let test: IngestTestContext;
const ids: string[] = [];

beforeAll(async () => {
  test = await createIngestTestContext(
    `wave-c-${randomUUID()}@test.local`,
    false,
  );
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  if (test) {
    await test.pool.query("DELETE FROM job_runs WHERE id=ANY($1)", [ids]);
    await destroyIngestTestContext(test);
    await fs.rm(test.ingestRoot, { recursive: true, force: true });
    await fs.rm(test.libraryRoot, { recursive: true, force: true });
  }
});

function request(
  url: string,
  method: "GET" | "PUT" = "GET",
  payload?: unknown,
) {
  return test.app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { cookie: test.cookie, "content-type": "application/json" },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}

async function run(status = "queued", delivery: string | null = null) {
  const id = randomUUID();
  ids.push(id);
  await test.pool.query(
    `INSERT INTO job_runs(id,type,status,task_key,operation_key,correlation_id,resource,priority,payload,boss_job_id,created_at) VALUES($1::uuid,'metadata.cache.cleanup',$2,$1::text,$1::text,$1::uuid,'general','normal','{}',$3,now()-interval '2 minutes')`,
    [id, status, delivery],
  );
  return id;
}

it("applies the additive migration repeatedly without losing populated history", async () => {
  const id = await run();
  await applyStartupMigrations(test.pool);
  await applyStartupMigrations(test.pool);
  expect(
    (await test.pool.query("SELECT id FROM job_runs WHERE id=$1", [id]))
      .rowCount,
  ).toBe(1);
  expect(
    (await test.pool.query("SELECT to_regclass('operational_logs') present"))
      .rows[0].present,
  ).toBe("operational_logs");
});

it("distinguishes durable pending executions, dispatched jobs and active work with measured age", async () => {
  await test.ctx.jobs.execution.stop();
  const pending = await run(),
    dispatched = await run("queued", randomUUID()),
    active = await run("running", randomUUID());
  const value = await observeOperations(
    test.pool,
    test.ctx.jobs.execution.registry.list().map((d) => d.queue),
  );
  expect(value.pending).toBeGreaterThanOrEqual(1);
  expect(value.dispatched).toBeGreaterThanOrEqual(1);
  expect(value.active).toBeGreaterThanOrEqual(1);
  expect(value.oldestPendingSeconds).toBeGreaterThanOrEqual(119);
  expect(value.windowSeconds).toBe(3600);
  expect(value.sampleLimit).toBe(5001);
  const ops = new TaskOperations(test.ctx.db, test.ctx.jobs);
  const page = await ops.history({ run: pending });
  expect(page.data.find((r) => r.id === pending)?.bossJobId).toBeNull();
  expect(
    (await ops.history({ run: dispatched })).data[0]?.bossJobId,
  ).toBeTruthy();
  await test.pool.query(
    "UPDATE job_runs SET status='cancelled',boss_job_id=NULL WHERE id=ANY($1)",
    [[pending, dispatched, active]],
  );
});

it("reports true retry attempts, failure rates and stale worker heartbeats", async () => {
  const previous = await observeOperations(test.pool, []);
  const runId = await run("failed"),
    worker = randomUUID();
  await test.pool.query(
    "INSERT INTO task_workers(id,heartbeat_at,handlers) VALUES($1,now()-interval '1 minute','[]')",
    [worker],
  );
  await test.pool.query(
    `INSERT INTO job_execution_attempts(id,run_id,worker_id,started_at,finished_at,outcome) VALUES($1,$3,$4,now()-interval '3 minutes',now()-interval '2 minutes','transient'),($2,$3,$4,now()-interval '1 minute',now(),'success')`,
    [randomUUID(), randomUUID(), runId, worker],
  );
  const value = await observeOperations(test.pool, []);
  expect(value.attempts.count).toBe(previous.attempts.count + 2);
  expect(value.attempts.retries).toBe(previous.attempts.retries + 1);
  expect(value.attempts.failureRate).toBe(
    (previous.attempts.failures + 1) / (previous.attempts.count + 2),
  );
  expect(value.workers.find((w) => w.id === worker)?.stale).toBe(true);
});

it("requires authorization and rejects unbounded diagnostic queries", async () => {
  for (const url of [
    "/task-platform/observations",
    "/task-platform/operational-logs",
    "/admin/plugins",
    "/admin/integration-catalog",
    "/account/connections",
  ]) {
    const r = await test.app.inject({ method: "GET", url: `/api/v1${url}` });
    expect(r.statusCode).toBe(401);
  }
  expect(
    (await request("/task-platform/operational-logs?limit=101")).statusCode,
  ).toBe(400);
  expect(
    (await request("/task-platform/operational-logs?since=invalid")).statusCode,
  ).toBe(400);
});

it("denies operational and instance controls to an authenticated user without permissions", async () => {
  const session = await test.ctx.auth.resolveSession(test.cookie.split("=")[1]);
  expect(session).toBeTruthy();
  vi.spyOn(test.ctx.auth, "resolveSession").mockResolvedValue({
    ...session!,
    permissions: new Set(),
  });
  for (const url of [
    "/task-platform/observations",
    "/task-platform/operational-logs/export",
    "/admin/plugins",
    "/admin/integration-catalog",
  ]) {
    expect((await request(url)).statusCode).toBe(403);
  }
  expect(
    (
      await request("/admin/integration-catalog/hardcover", "PUT", {
        enabled: true,
      })
    ).statusCode,
  ).toBe(403);
});

it("allows only safe correlation fields and never exports credentials, paths or raw errors", async () => {
  const runId = ids[0]!;
  await test.ctx.jobs.execution.logs.record(
    "error",
    "jobs",
    "fixture.failure",
    {
      runId,
      reason: "fixture_failed",
      password: "private",
      authorization: "Bearer private",
      provider: "hardcover",
      token: "private",
      path: "C:/private",
      error: new Error("private"),
      nested: { secret: "private" },
    },
  );
  const r = await request(
    `/task-platform/operational-logs/export?run=${runId}&severity=error&component=jobs`,
  );
  expect(r.statusCode).toBe(200);
  expect(r.headers["cache-control"]).toBe("private, no-store");
  expect(r.body).not.toContain("private");
  expect(r.json().data[0].context).toEqual({
    runId,
    reason: "fixture_failed",
    provider: "hardcover",
  });
  expect(
    operationalContext({ reason: "token=private", runId: "../../private" }),
  ).toEqual({});
});

it("enforces operational retention independently of unresolved failure attempts", async () => {
  const runId = ids.at(-1)!;
  const before = (
    await test.pool.query(
      "SELECT count(*)::int n FROM job_execution_attempts WHERE run_id=$1",
      [runId],
    )
  ).rows[0].n;
  expect(before).toBeGreaterThan(0);
  await test.pool.query(
    `INSERT INTO operational_logs(observed_at,severity,component,event) SELECT now()-interval '30 days','error','jobs','fixture.expired' FROM generate_series(1,105)`,
  );
  const r = await request("/task-platform/operational-logs/retention", "PUT", {
    days: 1,
    maxRows: 100,
  });
  expect(r.statusCode).toBe(200);
  expect(
    (await test.pool.query("SELECT count(*)::int n FROM operational_logs"))
      .rows[0].n,
  ).toBeLessThanOrEqual(100);
  expect(
    (
      await test.pool.query(
        "SELECT count(*)::int n FROM job_execution_attempts WHERE run_id=$1",
        [runId],
      )
    ).rows[0].n,
  ).toBe(before);
  expect(
    (
      await request(
        "/task-platform/operational-logs?component=jobs&severity=error&limit=1",
      )
    ).json().data.length,
  ).toBeLessThanOrEqual(1);
});

it("lists registered metadata providers and independent media processors with honest runtime status", async () => {
  const r = await request("/admin/plugins");
  expect(r.statusCode).toBe(200);
  const entries = r.json().data as Array<{
    id: string;
    category: string;
    available: boolean;
  }>;
  expect(entries.some((e) => e.id === "feylore.convert.foliate")).toBe(true);
  expect(entries.some((e) => e.id === "feylore.storyteller.ctc")).toBe(true);
  expect(entries.some((e) => e.category === "metadata")).toBe(true);
});

it("separates instance availability and personal credentials without returning tokens", async () => {
  const id = "hardcover";
  await test.ctx.externalPosting.setCredential(
    test.userId,
    id,
    "wave-c-personal-private",
  );
  const before = (
    await test.pool.query(
      "SELECT config_encrypted FROM metadata_providers WHERE key='hardcover'",
    )
  ).rows;
  expect(
    (
      await request(`/admin/integration-catalog/${id}`, "PUT", {
        enabled: true,
      })
    ).statusCode,
  ).toBe(200);
  const personal = await request("/account/connections");
  expect(personal.body).not.toContain("private");
  expect(
    personal.json().data.find((p: { key: string }) => p.key === id)
      .userAuthorized,
  ).toBe(true);
  const session = await test.ctx.auth.resolveSession(test.cookie.split("=")[1]);
  const otherUser = vi
    .spyOn(test.ctx.auth, "resolveSession")
    .mockResolvedValue({ ...session!, id: randomUUID() });
  expect(
    (await request("/account/connections"))
      .json()
      .data.find((p: { key: string }) => p.key === id).userAuthorized,
  ).toBe(false);
  otherUser.mockRestore();
  const inventory = await request("/admin/integration-catalog");
  expect(inventory.body).not.toContain("userAuthorized");
  expect(inventory.body).not.toContain("token");
  expect(
    (
      await request(`/admin/integration-catalog/${id}`, "PUT", {
        enabled: false,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await test.pool.query(
        "SELECT encrypted_credentials FROM connected_accounts WHERE user_id=$1 AND provider_key='hardcover' AND encrypted_credentials IS NOT NULL",
        [test.userId],
      )
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await test.pool.query(
        "SELECT config_encrypted FROM metadata_providers WHERE key='hardcover'",
      )
    ).rows,
  ).toEqual(before);
  await test.ctx.externalPosting.removeCredential(test.userId, id);
});
