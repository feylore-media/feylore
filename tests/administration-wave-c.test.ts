import { beforeAll, afterAll, afterEach, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import fs from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { observeOperations } from "../src/server/modules/jobs/monitoring.js";
import { operationalContext } from "../src/server/modules/jobs/operational-logs.js";
import { TaskOperations } from "../src/server/modules/jobs/operations.js";
import { taskEligibility } from "../src/server/modules/jobs/eligibility.js";
import { applyStartupMigrations } from "../src/server/db/startup-migrations.js";
import path from "node:path";
import { IngestArchiveService } from "../src/server/modules/ingest/archive.js";
import { executionScope } from "../src/server/db/execution-fence.js";
import {
  DEFAULT_RESOURCE_POLICY,
  RESOURCE_POLICY_KEY,
} from "../src/shared/resource-policy.js";

let test: IngestTestContext;
const ids: string[] = [];
const books: string[] = [];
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
    await test.pool.query(
      "DELETE FROM user_progress WHERE user_id=$1 AND subject_id=ANY($2)",
      [test.userId, books],
    );
    await test.pool.query("DELETE FROM books WHERE id=ANY($1)", [books]);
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
it("derives multiple independent capabilities and honest optional runtime absence from the registry", async () => {
  const r = await request("/admin/plugins");
  expect(r.statusCode).toBe(200);
  const capabilities = r.json().data;
  expect(capabilities.map((c: { id: string }) => c.id)).toEqual(
    test.ctx.ingest.capabilities.list().map((c) => c.id),
  );
  expect(
    capabilities.filter(
      (c: { pluginId: string }) => c.pluginId === "feylore.storyteller",
    ).length,
  ).toBeGreaterThan(1);
  const ctc = capabilities.find(
    (c: { id: string }) => c.id === "feylore.storyteller.ctc",
  );
  if (
    !test.ctx.ingest.capabilities.list().find((c) => c.id === ctc.id)?.available
  )
    expect(ctc.state).toBe("runtime_required");
});
it("projects explicit profile and module references from their authoritative stored documents", async () => {
  const keys = ["processing.policies", "ingestion.profiles.v1"];
  const previous = (
    await test.pool.query(
      "SELECT key,value FROM system_settings WHERE key=ANY($1)",
      [keys],
    )
  ).rows;
  const selection = {
    primary: "feylore.publication.filename",
    before: [],
    after: [],
  };
  try {
    for (const [key, value] of [
      [
        "processing.policies",
        {
          policies: {
            books: {
              operationSelections: { "publication-metadata": selection },
            },
          },
        },
      ],
      [
        "ingestion.profiles.v1",
        {
          schemaVersion: 1,
          revision: 0,
          profiles: [
            {
              id: "wave-c-reference",
              name: "Wave C reference",
              version: 1,
              enabled: true,
              priority: 1,
              formats: ["pdf"],
              modules: ["books"],
              mountIds: [],
              overrides: {
                operationSelections: { "publication-metadata": selection },
              },
            },
          ],
        },
      ],
    ] as const)
      await test.pool.query(
        "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        [key, value],
      );
    const impact = (
      await request("/admin/plugins/feylore.publication.filename/impact")
    ).json().data;
    expect(impact.moduleSettings).toEqual(["books"]);
    expect(impact.profiles).toEqual([
      { id: "wave-c-reference", name: "Wave C reference" },
    ]);
  } finally {
    for (const key of keys) {
      const stored = previous.find((r) => r.key === key);
      if (stored)
        await test.pool.query(
          "UPDATE system_settings SET value=$2 WHERE key=$1",
          [key, stored.value],
        );
      else
        await test.pool.query("DELETE FROM system_settings WHERE key=$1", [
          key,
        ]);
    }
  }
});

it("previews and disables a capability at live execution boundaries while preserving records and provenance", async () => {
  const bookId = randomUUID().slice(0, 6),
    progress = randomUUID();
  books.push(bookId);
  await test.pool.query(
    "INSERT INTO books(id,slug,slug_status,title) VALUES($1,$2,'canonical','Wave C preservation fixture')",
    [bookId, `wave-c-${bookId}`],
  );
  await test.pool.query(
    "INSERT INTO user_progress(id,user_id,subject_type,subject_id,locator_json) VALUES($1,$2,'book',$3,$4)",
    [progress, test.userId, bookId, { position: 0.42 }],
  );
  const id = "feylore.publication.filename",
    prior = (await request("/admin/plugins"))
      .json()
      .data.find((c: { id: string }) => c.id === id);
  const count = (await test.pool.query("SELECT count(*)::int n FROM job_runs"))
    .rows[0].n;
  const preview = (await request(`/admin/plugins/${id}/impact`)).json().data;
  expect(
    (
      await request(`/admin/plugins/${id}`, "PUT", {
        enabled: false,
        token: preview.token,
      })
    ).statusCode,
  ).toBe(200);
  await expect(
    test.ctx.ingest.capabilities.execute(
      {
        module: "books",
        format: "pdf",
        operation: prior.operation,
        before: [],
        primary: id,
        after: [],
      },
      { filename: "fixture.pdf" },
      new AbortController().signal,
    ),
  ).rejects.toThrow("administratively disabled");
  expect(
    (await test.pool.query("SELECT count(*)::int n FROM job_runs")).rows[0].n,
  ).toBe(count);
  expect(
    (await test.pool.query("SELECT title FROM books WHERE id=$1", [bookId]))
      .rows[0].title,
  ).toBe("Wave C preservation fixture");
  expect(
    (
      await test.pool.query(
        "SELECT locator_json FROM user_progress WHERE id=$1",
        [progress],
      )
    ).rows[0].locator_json,
  ).toEqual({ position: 0.42 });
  expect(
    test.ctx.ingest.capabilities.list().find((c) => c.id === id)
      ?.implementationVersion,
  ).toBe(prior.implementationVersion);
  expect(
    (
      await request(`/admin/plugins/${id}`, "PUT", {
        enabled: true,
        token: preview.token,
      })
    ).statusCode,
  ).toBe(409);
  const next = (await request(`/admin/plugins/${id}/impact`)).json().data;
  expect(
    (
      await request(`/admin/plugins/${id}`, "PUT", {
        enabled: true,
        token: next.token,
      })
    ).statusCode,
  ).toBe(200);
});
it("blocks task admission for disabled capabilities and rejects arbitrary installation", async () => {
  const gate = "feylore.validate.epubcheck-standalone",
    gatePreview = (await request(`/admin/plugins/${gate}/impact`)).json().data;
  expect(
    (
      await request(`/admin/plugins/${gate}`, "PUT", {
        enabled: false,
        token: gatePreview.token,
      })
    ).statusCode,
  ).toBe(422);
  const id = "feylore.convert.foliate",
    task = "test.wave-c-capability";
  test.ctx.jobs.execution.registry.register({
    key: task,
    version: 1,
    queue: task,
    input: z.object({}),
    resource: "wave-c",
    concurrency: 1,
    priority: "normal",
    cancellation: "cooperative",
    maxAttempts: 1,
    capability: id,
  });
  const preview = (await request(`/admin/plugins/${id}/impact`)).json().data;
  expect(
    (
      await request(`/admin/plugins/${id}`, "PUT", {
        enabled: false,
        token: preview.token,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    await taskEligibility(
      test.pool,
      test.ctx.jobs.execution.registry,
      task,
      {},
      test.ctx.ingest.capabilities.list(),
    ),
  ).toBe("capability_disabled");
  const next = (await request(`/admin/plugins/${id}/impact`)).json().data;
  await request(`/admin/plugins/${id}`, "PUT", {
    enabled: true,
    token: next.token,
  });
  expect(
    (
      await request("/admin/plugins/unregistered", "PUT", {
        enabled: true,
        token: "a".repeat(64),
      })
    ).statusCode,
  ).toBe(404);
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
        "SELECT token_encrypted FROM user_external_post_credentials WHERE user_id=$1",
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

it("enforces current administrator temporary budgets and free-space thresholds before archive output", async () => {
  const item = randomUUID(),
    reservedItem = randomUUID(),
    artifact = randomUUID(),
    runId = await run("running"),
    attempt = randomUUID();
  const source = path.join(test.ingestRoot, "wave-c-source.zip");
  await fs.writeFile(source, "fixture");
  for (const id of [item, reservedItem])
    await test.pool.query(
      `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,submitted_by_user_id,status) VALUES($1::uuid,'upload',$1::text,'wave-c-source.zip',$2,'wave-c-source.zip',$3,'queued')`,
      [id, test.ingestStorageId, test.userId],
    );
  await test.pool.query(
    "UPDATE job_runs SET execution_id=$2,lease_until=now()+interval '5 minutes' WHERE id=$1",
    [runId, attempt],
  );
  await test.pool.query(
    "INSERT INTO job_execution_attempts(id,run_id,worker_id) VALUES($1,$2,$3)",
    [attempt, runId, randomUUID()],
  );
  await test.pool.query(
    `INSERT INTO ingestion_stage_attempts(id,item_id,stage,operation_key,implementation,implementation_version,contract_version,configuration_version,run_id,execution_id) VALUES($1,$2,'extraction','wave-c','feylore.transport.zip','1','1','1',$3,$4)`,
    [randomUUID(), item, runId, attempt],
  );
  await test.pool.query(
    `INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,size,evidence) VALUES($1,$2,'extract:fixture','temporary','prepared',$3,'.ingest-extract/fixture',$4,'{}')`,
    [artifact, reservedItem, test.ingestStorageId, 1024 ** 3],
  );
  const previous = (
    await test.pool.query("SELECT value FROM system_settings WHERE key=$1", [
      RESOURCE_POLICY_KEY,
    ])
  ).rows[0]?.value;
  await test.pool.query(
    "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    [
      RESOURCE_POLICY_KEY,
      {
        ...DEFAULT_RESOURCE_POLICY,
        temporaryStorage: {
          maxBytes: 1024 ** 3,
          minimumFreeBytes: 512 * 1024 ** 2,
        },
      },
    ],
  );
  const service = new IngestArchiveService(test.ctx.db, {
    ...test.ctx.config,
    INGEST_TEMP_MAX_BYTES: 4 * 1024 ** 3,
  });
  const extract = () =>
    executionScope.run(
      {
        runId,
        attemptId: attempt,
        correlationId: item,
        controller: new AbortController(),
      },
      () =>
        service.extract(
          item,
          source,
          test.ctx.files.getStorageService().getAdapter(test.ingestStorageId),
          test.ingestStorageId,
          [
            {
              name: "fixture.bin",
              size: 1,
              compressed: 1,
              offset: 0,
              crc: 0,
              method: 0,
            },
          ],
          false,
        ),
    );
  try {
    await expect(extract()).rejects.toThrow("Temporary storage quota exceeded");
    await test.pool.query("DELETE FROM ingestion_artifacts WHERE id=$1", [
      artifact,
    ]);
    vi.spyOn(fs, "statfs").mockResolvedValue({
      bavail: 0,
      bsize: 4096,
    } as Awaited<ReturnType<typeof fs.statfs>>);
    await expect(extract()).rejects.toThrow(
      "Temporary free space threshold exceeded",
    );
    expect(
      (
        await test.pool.query(
          "SELECT id FROM ingestion_artifacts WHERE item_id=$1",
          [item],
        )
      ).rowCount,
    ).toBe(0);
    expect(await fs.readFile(source, "utf8")).toBe("fixture");
  } finally {
    await test.pool.query(
      "DELETE FROM ingestion_artifacts WHERE item_id=ANY($1)",
      [[item, reservedItem]],
    );
    await test.pool.query(
      "DELETE FROM ingestion_stage_attempts WHERE item_id=$1",
      [item],
    );
    await test.pool.query("DELETE FROM ingest_items WHERE id=ANY($1)", [
      [item, reservedItem],
    ]);
    if (previous)
      await test.pool.query(
        "UPDATE system_settings SET value=$2 WHERE key=$1",
        [RESOURCE_POLICY_KEY, previous],
      );
    else
      await test.pool.query("DELETE FROM system_settings WHERE key=$1", [
        RESOURCE_POLICY_KEY,
      ]);
  }
});

it("rejects retry until the existing owner drains and prevents duplicate retry", async () => {
  const item = randomUUID(),
    runId = await run("running");
  await test.pool.query(
    `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,submitted_by_user_id,status,terminal_state) VALUES($1::uuid,'upload',$1::text,'wave-c-review.epub',$2,'wave-c-review.epub',$3,'completed','needs_attention')`,
    [item, test.ingestStorageId, test.userId],
  );
  await test.pool.query(
    "UPDATE job_runs SET correlation_id=$2,lease_until=now()+interval '5 minutes' WHERE id=$1",
    [runId, item],
  );
  const before = await test.ctx.ingest.items.getById(item);
  try {
    expect(await test.ctx.ingest.items.retry(item)).toBeNull();
    expect((await test.ctx.ingest.items.getById(item))?.dispatchKey).toBe(
      before?.dispatchKey,
    );
    await test.pool.query(
      "UPDATE job_runs SET status='failed',lease_until=NULL WHERE id=$1",
      [runId],
    );
    const retried = await test.ctx.ingest.items.retry(item);
    expect(retried?.retryCount).toBe(1);
    expect(retried?.executionState).toBe("queued");
    expect(await test.ctx.ingest.items.retry(item)).toBeNull();
  } finally {
    await test.pool.query("DELETE FROM ingest_items WHERE id=$1", [item]);
  }
});

it("blocks an unavailable default at the real ingestion boundary and resumes the same item after enablement", async () => {
  const capability = "feylore.epub.opf";
  let worker: IngestTestContext | undefined;
  const toggle = async (enabled: boolean) => {
    const preview = (
      await request(`/admin/plugins/${capability}/impact`)
    ).json().data;
    expect(
      (
        await request(`/admin/plugins/${capability}`, "PUT", {
          enabled,
          token: preview.token,
        })
      ).statusCode,
    ).toBe(200);
  };
  await toggle(false);
  try {
    worker = await createIngestTestContext(
      `wave-c-default-${randomUUID()}@test.local`,
      true,
    );
    const filename = "wave-c-disabled-default.epub",
      bytes = await buildMinimalEpub({
        title: "Wave C default capability recovery",
      });
    await fs.writeFile(path.join(worker.ingestRoot, filename), bytes);
    const { item } = await worker.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: worker.ingestRootId,
      storageLocationId: worker.ingestStorageId,
      relativePath: filename,
      originalFilename: filename,
      size: bytes.length,
    });
    const until = async (check: () => Promise<boolean>) => {
      for (let n = 0; n < 240; n++) {
        if (await check()) return;
        await delay(100);
      }
      throw new Error("Wave C ingestion boundary timeout");
    };
    await until(
      async () =>
        (await worker!.ctx.ingest.items.getById(item.id))?.terminalState ===
        "needs_attention",
    );
    expect((await worker.ctx.ingest.items.getById(item.id))?.workId).toBeNull();
    expect(
      (
        await worker.pool.query(
          "SELECT outcome,reason,implementation FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='extraction' ORDER BY started_at DESC LIMIT 1",
          [item.id],
        )
      ).rows[0],
    ).toMatchObject({
      outcome: "blocked",
      reason: "capability_disabled",
      implementation: capability,
    });
    expect(await fs.readFile(path.join(worker.ingestRoot, filename))).toEqual(
      bytes,
    );
    await toggle(true);
    await until(
      async () =>
        !(
          await worker!.pool.query(
            "SELECT 1 FROM job_runs WHERE correlation_id=$1 AND status='running'",
            [item.id],
          )
        ).rowCount,
    );
    const group = (
      await worker.pool.query(
        "SELECT group_id FROM ingestion_group_members WHERE item_id=$1",
        [item.id],
      )
    ).rows[0]?.group_id;
    expect(group).toBeTruthy();
    const retry = await worker.app.inject({
      method: "POST",
      url: `/api/v1/ingest/groups/${group}/retry`,
      headers: { cookie: worker.cookie },
    });
    expect(retry.statusCode).toBe(200);
    await until(
      async () =>
        (await worker!.ctx.ingest.items.getById(item.id))?.publicationState ===
        "published",
    );
    const published = await worker.ctx.ingest.items.getById(item.id);
    expect(published?.id).toBe(item.id);
    expect(published?.workId).toBeTruthy();
    expect(
      (
        await worker.pool.query(
          "SELECT count(*)::int n FROM ingestion_publication_intents WHERE item_id=$1",
          [item.id],
        )
      ).rows[0].n,
    ).toBe(1);
  } finally {
    await toggle(true);
    if (worker) {
      await destroyIngestTestContext(worker);
      await fs.rm(worker.ingestRoot, { recursive: true, force: true });
      await fs.rm(worker.libraryRoot, { recursive: true, force: true });
    }
  }
});
