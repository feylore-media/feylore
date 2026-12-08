import { beforeAll, afterAll, it, expect } from "vitest";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs/promises";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { TaskOperations } from "../src/server/modules/jobs/operations.js";
import { TaskFailure } from "../src/server/modules/jobs/execution.js";
import { reconcileSchedules } from "../src/server/modules/jobs/scheduling.js";
import { PERMISSIONS } from "../src/shared/permissions.js";
import { executionScope } from "../src/server/db/execution-fence.js";
import {
  RESOURCE_POLICY_KEY,
  DEFAULT_RESOURCE_POLICY,
} from "../src/shared/resource-policy.js";
let test: IngestTestContext, ops: TaskOperations;
const task = "test.task-platform",
  calls = new Map<string, number>();
async function until(
  check: () => Promise<boolean>,
  message = "Expected durable state",
) {
  for (let n = 0; n < 220; n++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error(message);
}
beforeAll(async () => {
  test = await createIngestTestContext(
    `tasks-${randomUUID()}@test.local`,
    false,
  );
  ops = new TaskOperations(test.ctx.db, test.ctx.jobs);
  test.ctx.jobs.execution.registry.register({
    key: task,
    owner: "test",
    implementation: {
      id: "feylore.test",
      version: "2.1.0",
      contractVersion: 1,
    },
    version: 1,
    queue: task,
    input: z.object({
      subject: z.uuid(),
      hold: z.boolean().optional(),
      fail: z.boolean().optional(),
    }),
    configuration: z.object({ label: z.enum(["one", "two"]).default("one") }),
    modules: ["music"],
    triggers: ["manual", "event", "cron", "interval"],
    unattended: true,
    manualPermission: PERMISSIONS.JOBS_ENQUEUE,
    resource: "general",
    concurrency: 2,
    priority: "normal",
    cancellation: "cooperative",
    maxAttempts: 1,
  });
  await test.ctx.jobs.execution.register(task, async (input, signal) => {
    const id = String(input.subject);
    calls.set(id, (calls.get(id) ?? 0) + 1);
    await test.ctx.db.$client.query(
      "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      ["task-test:" + id, executionScope.getStore()?.configuration ?? {}],
    );
    if (input.fail) throw new TaskFailure("permanent");
    if (input.hold)
      await new Promise<void>((resolve) => {
        if (signal.aborted) return resolve();
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
  });
});
afterAll(async () => {
  if (!test) return;
  await destroyIngestTestContext(test);
  await fs.rm(test.ingestRoot, { recursive: true, force: true });
  await fs.rm(test.libraryRoot, { recursive: true, force: true });
});
const request = (
  url: string,
  method: "GET" | "POST" | "PUT" = "GET",
  payload?: unknown,
  cookie?: string,
) =>
  test.app.inject({
    method,
    url: "/api/v1" + url,
    headers: {
      cookie: cookie ?? test.cookie,
      "content-type": "application/json",
    },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
const schedule = (subject = randomUUID()) => ({
  name: "Task fixture",
  task,
  trigger: "cron",
  cron: "0 3 * * 2",
  timezone: "America/Los_Angeles",
  missed: "run_once",
  enabled: true,
  payload: { subject },
  configuration: { label: "two" },
});
async function pause(value: boolean) {
  const s = await ops.settings();
  await ops.saveSettings({ ...s, paused: value });
}

it("runs manual and event tasks with immutable configuration and correlated attempts", async () => {
  const subject = randomUUID(),
    r = await request(`/task-platform/definitions/${task}/run`, "POST", {
      payload: { subject },
      configuration: { label: "two" },
    });
  expect(r.statusCode).toBe(202);
  const id = r.json().data.id;
  await until(
    async () => (await test.ctx.jobs.getJob(id))?.status === "completed",
  );
  expect(
    (
      await test.pool.query("SELECT value FROM system_settings WHERE key=$1", [
        "task-test:" + subject,
      ])
    ).rows[0].value,
  ).toEqual({ label: "two" });
  const history = (await ops.history({ task })).data.find((r) => r.id === id)!;
  expect(history.configuration).toEqual({ label: "two" });
  expect(history.definition.implementation).toEqual({
    id: "feylore.test",
    version: "2.1.0",
    contractVersion: 1,
  });
  expect(history.trigger).toBe("manual");
  const event = await test.ctx.jobs.enqueue(task, { subject: randomUUID() });
  await until(
    async () => (await test.ctx.jobs.getJob(event))?.status === "completed",
  );
  expect((await test.ctx.jobs.getJob(event))?.triggerKind).toBe("event");
  const logs = await ops.attempts({ run: id });
  expect(logs.data).toHaveLength(1);
  expect(logs.data[0]?.correlationId).toBe(history.correlationId);
});
it("coalesces missed schedules and prevents overlapping manual/scheduled work under concurrent reconciliation", async () => {
  const payload = schedule();
  await pause(true);
  const saved = await ops.saveSchedule(payload, test.userId);
  await test.pool.query(
    "UPDATE task_schedules SET next_run=now()-interval '2 days' WHERE id=$1",
    [saved.id],
  );
  await pause(false);
  const reconcile = async () => {
    const c = await test.pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT pg_advisory_xact_lock(1178949965)");
      await reconcileSchedules(
        c,
        test.ctx.jobs.execution.registry,
        (key, payload, actor) =>
          test.ctx.jobs.execution.eligibility(key, payload, actor),
      );
      await c.query("COMMIT");
    } finally {
      c.release();
    }
  };
  await Promise.all([reconcile(), reconcile()]);
  await until(async () => calls.get(payload.payload.subject) === 1);
  expect(
    (
      await test.pool.query(
        "SELECT * FROM task_schedule_occurrences WHERE schedule_id=$1",
        [saved.id],
      )
    ).rows,
  ).toHaveLength(1);
  const next = (
    await test.pool.query("SELECT next_run FROM task_schedules WHERE id=$1", [
      saved.id,
    ])
  ).rows[0].next_run;
  expect(next.getTime()).toBeGreaterThan(Date.now());
  const subject = randomUUID(),
    hold = await test.ctx.jobs.enqueue(task, { subject, hold: true });
  await until(
    async () => (await test.ctx.jobs.getJob(hold))?.status === "running",
  );
  const concurrent = await ops.saveSchedule(
    { ...schedule(subject), payload: { subject, hold: true } },
    test.userId,
  );
  await test.pool.query(
    "UPDATE task_schedules SET next_run=now()-interval '1 minute' WHERE id=$1",
    [concurrent.id],
  );
  await reconcile();
  expect(
    (
      await test.pool.query(
        "SELECT reason FROM task_schedule_occurrences WHERE schedule_id=$1",
        [concurrent.id],
      )
    ).rows[0].reason,
  ).toBe("overlap_skipped");
  await test.ctx.jobs.cancel(hold);
  await until(
    async () => (await test.ctx.jobs.getJob(hold))?.status === "cancelled",
  );
});
it("skips rather than replays missed runs and validates definitions, cron and revisions", async () => {
  await pause(true);
  const s = await ops.saveSchedule(
    { ...schedule(), missed: "skip" },
    test.userId,
  );
  await test.pool.query(
    "UPDATE task_schedules SET next_run=now()-interval '2 days' WHERE id=$1",
    [s.id],
  );
  await pause(false);
  await until(
    async () =>
      (
        await test.pool.query("SELECT reason FROM task_schedules WHERE id=$1", [
          s.id,
        ])
      ).rows[0].reason === "missed_skipped",
  );
  expect(
    (
      await test.pool.query(
        "SELECT run_id FROM task_schedule_occurrences WHERE schedule_id=$1",
        [s.id],
      )
    ).rows[0].run_id,
  ).toBeNull();
  await expect(
    ops.saveSchedule({ ...schedule(), task: "not.implemented" }, test.userId),
  ).rejects.toThrow();
  expect(
    (
      await request("/task-platform/schedules/preview", "POST", {
        ...schedule(),
        cron: "bad",
      })
    ).statusCode,
  ).toBe(422);
  await ops.saveSchedule(
    { ...schedule(), revision: s.revision, enabled: false },
    test.userId,
    s.id,
  );
  await expect(
    ops.saveSchedule(
      { ...schedule(), revision: s.revision },
      test.userId,
      s.id,
    ),
  ).rejects.toThrow("changed");
  const settings = await ops.settings();
  await ops.saveSettings({ ...settings, timezone: "Europe/London" });
  await expect(ops.saveSettings(settings)).rejects.toThrow("changed");
});
it("pauses admission independently of active work, cancels cooperatively and preserves retry snapshots", async () => {
  const held = await test.ctx.jobs.enqueue(task, {
    subject: randomUUID(),
    hold: true,
  });
  await until(
    async () => (await test.ctx.jobs.getJob(held))?.status === "running",
  );
  await pause(true);
  const pending = await test.ctx.jobs.enqueue(task, { subject: randomUUID() });
  await delay(1200);
  expect((await test.ctx.jobs.getJob(pending))?.status).toBe("queued");
  expect((await test.ctx.jobs.getJob(held))?.status).toBe("running");
  await ops.control(held, "cancel");
  await until(
    async () => (await test.ctx.jobs.getJob(held))?.status === "cancelled",
  );
  await pause(false);
  await until(
    async () => (await test.ctx.jobs.getJob(pending))?.status === "completed",
  );
  const failed = await test.ctx.jobs.enqueue(
    task,
    { subject: randomUUID(), fail: true },
    { configuration: { label: "two" } },
  );
  await until(
    async () => (await test.ctx.jobs.getJob(failed))?.status === "failed",
  );
  const retried = await test.ctx.jobs.retry(failed, test.userId);
  expect(retried).toBeTruthy();
  expect((await test.ctx.jobs.getJob(retried!))?.configurationSnapshot).toEqual(
    { label: "two" },
  );
});
it("checks live module eligibility and processor limits without failing queued work", async () => {
  await pause(true);
  const run = await test.ctx.jobs.enqueue(task, { subject: randomUUID() });
  await test.pool.query(
    "INSERT INTO system_settings(key,value) VALUES('modules.enabled','{\"enabled\":[\"books\"]}') ON CONFLICT(key) DO UPDATE SET value=excluded.value",
  );
  await pause(false);
  await until(
    async () =>
      (await test.ctx.jobs.getJob(run))?.blockedReason === "module_disabled",
  );
  expect((await test.ctx.jobs.getJob(run))?.status).toBe("queued");
  await test.pool.query(
    'UPDATE system_settings SET value=\'{"enabled":["books","comics","audiobooks","music","video","people"]}\' WHERE key=\'modules.enabled\'',
  );
  await test.pool.query(
    "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    [
      RESOURCE_POLICY_KEY,
      { ...DEFAULT_RESOURCE_POLICY, processors: { [task]: 0 } },
    ],
  );
  await until(
    async () =>
      (await test.ctx.jobs.getJob(run))?.blockedReason === "processor_limit",
  );
  await test.pool.query("UPDATE system_settings SET value=$2 WHERE key=$1", [
    RESOURCE_POLICY_KEY,
    DEFAULT_RESOURCE_POLICY,
  ]);
  await until(
    async () => (await test.ctx.jobs.getJob(run))?.status === "completed",
  );
});
it("bounds child fan-out, pauses descendants and stops queued remainder without replay", async () => {
  await pause(true);
  const parent = await test.ctx.jobs.enqueue(task, { subject: randomUUID() });
  const childIds = [];
  for (let n = 0; n < 128; n++)
    childIds.push(
      await test.ctx.jobs.enqueue(
        task,
        { subject: randomUUID() },
        { parentRunId: parent },
      ),
    );
  await expect(
    test.ctx.jobs.enqueue(
      task,
      { subject: randomUUID() },
      { parentRunId: parent },
    ),
  ).rejects.toThrow("parent_child_limit");
  expect((await ops.history({ task, run: parent })).data[0]?.children).toBe(
    128,
  );
  await ops.control(parent, "pause");
  await pause(false);
  await delay(1200);
  expect((await test.ctx.jobs.getJob(childIds[0]!))?.status).toBe("queued");
  await ops.control(parent, "stop");
  expect((await test.ctx.jobs.getJob(childIds[0]!))?.status).toBe("cancelled");
  expect((await test.ctx.jobs.getJob(parent))?.controlState).toBe("stopped");
});
it("blocks unavailable bundled capabilities and reports queued-only cancellation honestly", async () => {
  const capabilities = test.ctx.ingest.capabilities.list(),
    capability = capabilities.find((c) => c.available)!;
  expect(capability).toBeTruthy();
  const key = task + ".capability";
  let release: () => void = () => {};
  test.ctx.jobs.execution.registry.register({
    key,
    version: 1,
    queue: key,
    owner: "test",
    capability: capability.id,
    input: z.object({ subject: z.uuid() }),
    configuration: z.object({}).strict(),
    manualPermission: PERMISSIONS.JOBS_ENQUEUE,
    resource: "general",
    concurrency: 2,
    priority: "normal",
    cancellation: "queued",
    maxAttempts: 1,
  });
  await test.ctx.jobs.execution.register(key, async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  await pause(true);
  const run = await test.ctx.jobs.enqueue(key, { subject: randomUUID() });
  test.ctx.jobs.execution.setCapabilities(() =>
    capabilities.map((c) =>
      c.id === capability.id ? { ...c, available: false } : c,
    ),
  );
  await pause(false);
  try {
    await until(
      async () =>
        (await test.ctx.jobs.getJob(run))?.blockedReason ===
        "capability_unavailable",
    );
  } finally {
    test.ctx.jobs.execution.setCapabilities(() =>
      test.ctx.ingest.capabilities.list(),
    );
  }
  await until(
    async () => (await test.ctx.jobs.getJob(run))?.status === "running",
  );
  expect(await ops.control(run, "cancel")).toEqual({
    accepted: false,
    reason: "queued_cancellation_only",
  });
  release();
  await until(
    async () => (await test.ctx.jobs.getJob(run))?.status === "completed",
  );
});
it("authorizes settings, schedules and controls and exports bounded redacted diagnostics", async () => {
  expect(
    (await request("/task-platform/definitions", "GET", undefined, ""))
      .statusCode,
  ).toBe(401);
  const role = (
    await test.pool.query("SELECT role_id FROM user_roles WHERE user_id=$1", [
      test.userId,
    ])
  ).rows;
  await test.pool.query("DELETE FROM user_roles WHERE user_id=$1", [
    test.userId,
  ]);
  try {
    expect(
      (
        await request("/task-platform/settings", "PUT", {
          ...(await ops.settings()),
          paused: true,
        })
      ).statusCode,
    ).toBe(403);
  } finally {
    for (const r of role)
      await test.pool.query(
        "INSERT INTO user_roles(user_id,role_id) VALUES($1,$2)",
        [test.userId, r.role_id],
      );
  }
  const history = await ops.history({ task, limit: 5 });
  expect(history.data).toHaveLength(5);
  expect(history.nextCursor).toBeTruthy();
  const second = await ops.history({
    task,
    limit: 5,
    cursor: history.nextCursor!,
  });
  expect(
    second.data.every((r) => !history.data.some((p) => p.id === r.id)),
  ).toBe(true);
  const run = history.data[0]!.id;
  await test.pool.query(
    "INSERT INTO job_execution_attempts(id,run_id,worker_id,outcome,reason,finished_at) VALUES(gen_random_uuid(),$1,gen_random_uuid(),'blocked','https://secret.example/api?token=never-export',now())",
    [run],
  );
  const exported = await request("/task-platform/export?limit=1&task=" + task);
  expect(exported.statusCode).toBe(200);
  expect(exported.body).not.toContain("never-export");
  expect(exported.json().data).toHaveLength(1);
  expect((await request("/task-platform/history?limit=101")).statusCode).toBe(
    400,
  );
});
it("keeps editable weekly preset versions separate from unrelated schedules and resources", async () => {
  await test.pool.query(
    "UPDATE system_settings SET value=jsonb_set(value,'{backup,enabled}','false') WHERE key='maintenance.policy.v1'",
  );
  const settings = await ops.settings();
  await ops.saveSettings({ ...settings, timezone: "America/Los_Angeles" });
  const preview = await request("/task-platform/preset");
  expect(preview.json().data.timezone).toBe("America/Los_Angeles");
  const current = await ops.preset();
  expect(current.rows.map((r) => r.category)).toEqual([
    "storage",
    "metadata",
    "search_artwork",
    "integrity_orphans",
    "statistics",
    "backup_verification",
    "temporary_history",
  ]);
  expect(current.rows.filter((r) => r.available)).toHaveLength(6);
  expect(
    current.rows.find((r) => r.category === "backup_verification")?.available,
  ).toBe(false);
  const clean = ({
    schemaVersion,
    version,
    revision,
    timezone,
    rows,
  }: typeof current) => ({
    schemaVersion,
    version,
    revision,
    timezone,
    rows: rows.map(({ category, day, task, cron, enabled, payload }) => ({
      category,
      day,
      task,
      cron,
      enabled,
      payload,
    })),
  });
  const doc = clean(current);
  doc.rows[1]!.cron = "0 4 * * 2";
  const saved = await ops.savePreset(doc);
  expect(saved.version).toBe(current.version + 1);
  await expect(
    ops.applyPreset({ version: current.version }, test.userId),
  ).rejects.toThrow("changed");
  const unrelated = await ops.saveSchedule(
    { ...schedule(), enabled: false },
    test.userId,
  );
  const before = JSON.stringify(
    (
      await test.pool.query("SELECT value FROM system_settings WHERE key=$1", [
        RESOURCE_POLICY_KEY,
      ])
    ).rows[0].value,
  );
  expect(
    await ops.applyPreset({ version: saved.version }, test.userId),
  ).toHaveLength(6);
  expect(
    (
      await test.pool.query("SELECT enabled FROM task_schedules WHERE id=$1", [
        unrelated.id,
      ])
    ).rows[0].enabled,
  ).toBe(false);
  expect(
    JSON.stringify(
      (
        await test.pool.query(
          "SELECT value FROM system_settings WHERE key=$1",
          [RESOURCE_POLICY_KEY],
        )
      ).rows[0].value,
    ),
  ).toBe(before);
});
