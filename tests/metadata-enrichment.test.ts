import { beforeAll, afterAll, afterEach, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { gzipSync } from "node:zlib";
import { setTimeout as delay } from "node:timers/promises";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { enrichmentProvider } from "./helpers/enrichment-provider.js";
import {
  ENRICHMENT_MODULES,
  enrichmentSettingsSchema,
  type EnrichmentMode,
} from "../src/shared/metadata-enrichment.js";
import {
  MetadataEnrichmentService,
  enrichmentDelay,
} from "../src/server/modules/metadata/enrichment.js";
import { executionScope } from "../src/server/db/execution-fence.js";
import { JOB_TYPES } from "../src/server/modules/jobs/types.js";
import { MetadataDatasetService } from "../src/server/modules/metadata/datasets.js";

if (
  !process.env.TEST_DATABASE_URL ||
  !new URL(process.env.TEST_DATABASE_URL).pathname.includes("test")
)
  throw new Error("Isolated PostgreSQL required");
let test: IngestTestContext;
const provider = enrichmentProvider(`fixture-enrichment-${randomUUID()}`),
  children: ChildProcess[] = [];
let originalProviders: { key: string; enabled: boolean }[],
  originalSettings: unknown;
let originalPriorities: {
  fieldId: "title" | "description";
  providerSourceOrder: string[];
  importSourceOrder: string[];
}[];
beforeAll(async () => {
  test = await createIngestTestContext(
    `enrichment-${randomUUID()}@test.local`,
    true,
  );
  test.ctx.metadataRegistry.register({
    key: provider.key,
    contractVersion: provider.contractVersion,
    provider,
  });
  vi.mocked(test.ctx.metadata.getEnabledProviderKeysForModule).mockRestore();
  originalProviders = (
    await test.pool.query("SELECT key,enabled FROM metadata_providers")
  ).rows;
  await test.pool.query("UPDATE metadata_providers SET enabled=false");
  await test.ctx.metadata.upsertProvider({
    key: provider.key,
    contractVersion: provider.contractVersion,
    enabled: true,
  });
  originalSettings = await test.ctx.metadata.enrichment!.settings();
  const priorities = await test.ctx.metadataPolicy.getFieldPolicyTiers("books");
  originalPriorities = (["title", "description"] as const).map((fieldId) => ({
    fieldId,
    ...priorities.get(fieldId)!,
  }));
  await test.ctx.metadataPolicy.setFieldPriorities("books", [
    { fieldId: "title", providerSourceOrder: [provider.key] },
    { fieldId: "description", providerSourceOrder: [provider.key] },
  ]);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  for (const child of children)
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await once(child, "exit");
    }
  await test.ctx.metadata.enrichment!.configure(originalSettings);
  await test.ctx.metadataPolicy.setFieldPriorities("books", originalPriorities);
  for (const row of originalProviders)
    await test.pool.query(
      "UPDATE metadata_providers SET enabled=$2 WHERE key=$1",
      [row.key, row.enabled],
    );
  await test.pool.query(
    "UPDATE metadata_providers SET enabled=false WHERE key=$1",
    [provider.key],
  );
  await destroyIngestTestContext(test);
  await fs.rm(test.libraryRoot, { recursive: true, force: true });
  await fs.rm(test.ingestRoot, { recursive: true, force: true });
});
async function until(check: () => Promise<boolean>, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(30);
  }
  throw new Error("Enrichment acceptance timed out");
}
const service = () => test.ctx.metadata.enrichment!;
async function configure(mode: EnrichmentMode, enabled = true) {
  const settings = enrichmentSettingsSchema.parse({ enabled });
  settings.modules.books.mode = mode;
  return service().configure(settings);
}
function mockHttp(description = "Provider description", status = 200) {
  const fetch = vi.fn(
    async () => new Response(JSON.stringify({ description }), { status }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
async function intake(title: string, isbn?: string, duplicate?: string) {
  const filename = `${randomUUID()}.epub`,
    bytes = duplicate
      ? await fs.readFile(path.join(test.ingestRoot, duplicate))
      : await buildMinimalEpub({
          title,
          isbn,
          authors: ["Embedded Author"],
          description: null,
        });
  await fs.writeFile(path.join(test.ingestRoot, filename), bytes);
  const { item } = await test.ctx.ingest.reconcileFilesystemFile({
    ingestRootId: test.ingestRootId,
    storageLocationId: test.ingestStorageId,
    relativePath: filename,
    originalFilename: filename,
    size: bytes.length,
  });
  return { id: item.id, filename };
}
async function published(id: string) {
  await until(
    async () =>
      (await test.ctx.ingest.items.getById(id))?.publicationState ===
      "published",
  );
  return (await test.ctx.ingest.items.getById(id))!;
}
async function subject(id: string) {
  return (
    await test.pool.query(
      "SELECT * FROM metadata_enrichment_subjects WHERE subject_type='book' AND subject_id=$1",
      [id],
    )
  ).rows[0];
}
async function settled(id: string) {
  await until(
    async () =>
      !!(await subject(id)) &&
      !["pending", "processing"].includes((await subject(id)).state),
  );
  return subject(id);
}

it("declares module thresholds and the fixed inclusive scheduling range", async () => {
  const settings = enrichmentSettingsSchema.parse({});
  expect(
    ENRICHMENT_MODULES.map((module) => settings.modules[module].bulkThreshold),
  ).toEqual([500, 500, 250, 2000, 100, 250, 500, 500]);
  for (let n = 0; n < 50; n++)
    expect(enrichmentDelay()).toBeGreaterThanOrEqual(31 * 60_000);
  expect(enrichmentDelay()).toBeLessThanOrEqual(150 * 60_000);
});

it("enriches an ordinary EPUB through the actual metadata stage and canonical publication", async () => {
  await configure("remote");
  const http = mockHttp();
  const input = await intake("Ordinary remote");
  const item = await published(input.id);
  expect(
    (item.policySnapshot!.enrichment as { effectiveMode: string })
      .effectiveMode,
  ).toBe("remote");
  expect(http).toHaveBeenCalledTimes(1);
  expect((await settled(item.workId!)).state).toBe("completed");
  expect((await test.ctx.books.getBook(item.workId!)).description).toBe(
    "Provider description",
  );
  const attempt = (
    await test.pool.query(
      "SELECT checkpoint FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='metadata' AND outcome='completed'",
      [input.id],
    )
  ).rows[0];
  expect(
    attempt.checkpoint.result.enrichment.providers[0].payload.$provider.key,
  ).toBe(provider.key);
  expect(
    await fs.stat(path.join(test.ingestRoot, input.filename)),
  ).toBeTruthy();
  expect(
    (
      await test.pool.query(
        "SELECT count(*)::int AS count FROM job_runs WHERE type='metadata.persistence.sync' AND payload->>'bookId'=$1",
        [item.workId],
      )
    ).rows[0].count,
  ).toBe(0);
});

it("retains completed lookup evidence when canonical application fails and retries without another request", async () => {
  await configure("remote");
  const http = mockHttp("Retry application description");
  const writer = vi
    .spyOn(test.ctx.metadataCanonical, "applyMergedFields")
    .mockRejectedValueOnce(
      new Error("Simulated canonical persistence failure"),
    );
  const input = await intake("Retry canonical application"),
    item = await published(input.id);
  await until(async () => (await subject(item.workId!))?.state === "failed");
  expect(await subject(item.workId!)).toMatchObject({
    needs_apply: true,
    attempts: 1,
    reason: "processing_failed",
  });
  writer.mockRestore();
  await service().retry("book", item.workId!, test.userId);
  expect((await settled(item.workId!)).state).toBe("completed");
  expect((await test.ctx.books.getBook(item.workId!)).description).toBe(
    "Retry application description",
  );
  expect(http).toHaveBeenCalledTimes(1);
});

it.each(["embedded-only", "local-only", "local-cache"] as const)(
  "keeps %s ingestion network-free",
  async (mode) => {
    await configure(mode);
    const settings = await service().settings();
    settings.modules.books.bulkThreshold = 1;
    await service().configure(settings);
    const http = vi.fn(() => {
      throw new Error("Offline fixture");
    });
    vi.stubGlobal("fetch", http);
    const input = await intake(`Offline ${mode}`),
      item = await published(input.id);
    await settled(item.workId!);
    expect(
      (item.policySnapshot!.enrichment as { effectiveMode: string })
        .effectiveMode,
    ).toBe(mode);
    expect(http).not.toHaveBeenCalled();
  },
);

it("publishes provider candidates from the persistent cache without remote access", async () => {
  await configure("local-cache");
  const hints = {
    title: "Cached ingestion",
    author: "Embedded Author",
    language: "en",
  };
  const warm = mockHttp("Cached description");
  const lookup = await test.ctx.metadata.collectCandidates("books", {
    userId: test.userId,
    subjectType: "book",
    hints,
  });
  expect(lookup[0].outcome).toBe("completed");
  expect(warm).toHaveBeenCalledTimes(1);
  const http = vi.fn(() => {
    throw new Error("Offline cache");
  });
  vi.stubGlobal("fetch", http);
  const input = await intake("Cached ingestion"),
    item = await published(input.id);
  await settled(item.workId!);
  expect((await test.ctx.books.getBook(item.workId!)).description).toBe(
    "Cached description",
  );
  expect(http).not.toHaveBeenCalled();
});

it("uses an activated Open Library dataset in production local-only ingestion", async () => {
  await configure("local-only");
  const datasets = new MetadataDatasetService(
    test.ctx.db,
    test.ctx.metadataRegistry,
    path.join(test.ingestRoot, ".datasets"),
  );
  const previous = test.ctx.metadataRegistry.datasets;
  test.ctx.metadataRegistry.datasets = datasets;
  await datasets.configure("open-library", "catalog", { minFreeBytes: 0 });
  const line = (type: string, key: string, value: Record<string, unknown>) =>
    [
      `/type/${type}`,
      key,
      "1",
      "2026-12-01T00:00:00",
      JSON.stringify({ key, ...value }),
    ].join("\t");
  const data =
    [
      line("work", "/works/OL71W", {
        title: "Local ingestion",
        description: "Dataset description",
      }),
      line("edition", "/books/OL71M", {
        title: "Local ingestion",
        works: [{ key: "/works/OL71W" }],
        isbn_13: ["9780306406157"],
      }),
    ].join("\n") + "\n";
  await fs.writeFile(
    path.join(test.ingestRoot, "local-catalog.gz"),
    gzipSync(data),
  );
  const id = await datasets.prepare("open-library", "catalog", {
    version: randomUUID(),
    source: {
      kind: "local",
      storageLocationId: test.ingestStorageId,
      relativePath: "local-catalog.gz",
    },
  });
  const http = vi.fn(() => {
    throw new Error("Offline dataset");
  });
  vi.stubGlobal("fetch", http);
  try {
    const job = await test.ctx.jobs.enqueue(JOB_TYPES.METADATA_DATASET_IMPORT, {
      versionId: id,
      userId: test.userId,
    });
    await until(
      async () => (await test.ctx.jobs.getJob(job))?.status === "completed",
    );
    await test.pool.query(
      "UPDATE metadata_providers SET enabled=(key='open-library')",
    );
    await test.ctx.metadataPolicy.setFieldPriorities("books", [
      {
        fieldId: "description",
        providerSourceOrder: ["open-library", provider.key],
      },
    ]);
    const input = await intake("Local ingestion", "9780306406157"),
      item = await published(input.id);
    await settled(item.workId!);
    expect((await test.ctx.books.getBook(item.workId!)).description).toBe(
      "Dataset description",
    );
    const records = (
      await test.pool.query(
        "SELECT payload FROM metadata_records WHERE subject_id=$1 AND provider_key='open-library'",
        [item.workId],
      )
    ).rows;
    expect(records[0].payload.$dataset.versionId).toBe(id);
    expect(http).not.toHaveBeenCalled();
  } finally {
    await test.ctx.metadataPolicy.setFieldPriorities("books", [
      { fieldId: "description", providerSourceOrder: [provider.key] },
    ]);
    await test.pool.query("UPDATE metadata_providers SET enabled=(key=$1)", [
      provider.key,
    ]);
    await datasets.remove(id);
    test.ctx.metadataRegistry.datasets = previous;
  }
});

it("rechecks user protection when an edit races the provider response", async () => {
  await configure("deferred-remote");
  const input = await intake("Concurrent protected subject"),
    item = await published(input.id);
  await until(
    async () =>
      (await subject(item.workId!))?.state === "pending" &&
      !(await subject(item.workId!)).needs_apply,
  );
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const http = vi.fn(async () => {
    await held;
    return new Response(
      JSON.stringify({ description: "Late provider description" }),
    );
  });
  vi.stubGlobal("fetch", http);
  const cycle = await service().tick(true);
  try {
    await until(async () => http.mock.calls.length > 0);
    expect(
      await Promise.all([service().tick(true), service().tick(true)]),
    ).toEqual([cycle, cycle]);
    await test.ctx.metadataCanonical.setBookFieldsFromEdit(
      item.workId!,
      test.userId,
      { description: null, title: "Concurrent user title" },
    );
  } finally {
    release();
  }
  await until(
    async () => (await test.ctx.jobs.getJob(cycle!))?.status === "completed",
  );
  expect(await test.ctx.books.getBook(item.workId!)).toMatchObject({
    title: "Concurrent user title",
    description: null,
  });
});

it("publishes before deferred lookup, deduplicates subjects and protects a subsequent intentional clear", async () => {
  await configure("deferred-remote");
  const http = mockHttp();
  const first = await intake("Deferred protected", "9780140328721"),
    item = await published(first.id);
  await until(
    async () =>
      (await subject(item.workId!))?.state === "pending" &&
      !(await subject(item.workId!)).needs_apply,
  );
  expect(http).not.toHaveBeenCalled();
  expect((await test.ctx.books.getBook(item.workId!)).description).toBeNull();
  const second = await intake(
    "Deferred protected",
    "9780140328721",
    first.filename,
  );
  await published(second.id);
  await test.ctx.metadataCanonical.setBookFieldsFromEdit(
    item.workId!,
    test.userId,
    { description: null, title: "User title" },
  );
  expect(
    (
      await test.pool.query(
        "SELECT count(*)::int AS count FROM metadata_enrichment_subjects WHERE subject_type='book' AND subject_id=$1",
        [item.workId],
      )
    ).rows[0].count,
  ).toBe(1);
  const cycle = await service().tick(true);
  expect(cycle).toBeTruthy();
  await until(
    async () => (await test.ctx.jobs.getJob(cycle!))?.status === "completed",
  );
  expect(await test.ctx.books.getBook(item.workId!)).toMatchObject({
    title: "User title",
    description: null,
  });
  expect(http).not.toHaveBeenCalled();
  expect((await subject(item.workId!)).state).toBe("completed");
  const control = (await service().status()).control;
  const gap =
    Date.parse(control.next_run_at) - Date.parse(control.last_completed_at);
  expect(gap).toBeGreaterThanOrEqual(31 * 60_000);
  expect(gap).toBeLessThanOrEqual(150 * 60_000 + 5);
  expect(await service().tick()).toBeNull();
});

it("switches queued bulk arrivals to local/cache with deferred remote work", async () => {
  const settings = enrichmentSettingsSchema.parse({ enabled: true });
  settings.modules.books.mode = "remote";
  const count = (
    await test.pool.query(
      "SELECT count(*)::int AS count FROM ingest_items WHERE submitted_by_user_id=$1 AND target_library_id=$2 AND source_ingest_root_id=$3 AND created_at>=now()-interval '1 hour'",
      [test.userId, test.libraryId, test.ingestRootId],
    )
  ).rows[0].count;
  settings.modules.books.bulkThreshold = count + 1;
  await service().configure(settings);
  const http = mockHttp();
  const input = await intake("Bulk deferred"),
    item = await published(input.id);
  await until(
    async () =>
      (await subject(item.workId!))?.state === "pending" &&
      !(await subject(item.workId!)).needs_apply,
  );
  expect((item.policySnapshot!.enrichment as { bulk: boolean }).bulk).toBe(
    true,
  );
  expect(item.policySnapshot!.metadata).toBe("deferred-remote");
  expect(http).not.toHaveBeenCalled();
});

it("executes deferred enrichment, preserves provider backoff and reserves interactive budget", async () => {
  await configure("deferred-remote");
  const http = mockHttp("Deferred result");
  const cycle = await service().tick(true);
  await until(
    async () => (await test.ctx.jobs.getJob(cycle!))?.status === "completed",
  );
  expect(http).toHaveBeenCalled();
  expect(
    (
      await test.pool.query(
        "SELECT count(*)::int AS count FROM books WHERE description='Deferred result'",
      )
    ).rows[0].count,
  ).toBeGreaterThan(0);
  const infrastructure = test.ctx.metadataRegistry.infrastructure!;
  await infrastructure.configure(provider, { concurrency: 2, maxWaitMs: 100 });
  const policy = await infrastructure.policy(provider),
    signal = new AbortController().signal;
  const activeBulk = await infrastructure.acquire(
    provider,
    policy,
    "bulk",
    signal,
  );
  await expect(
    infrastructure.acquire(provider, policy, "bulk", signal),
  ).rejects.toMatchObject({ reason: "concurrency" });
  const activeInteractive = await infrastructure.acquire(
    provider,
    policy,
    "interactive",
    signal,
  );
  await activeInteractive.release();
  await activeBulk.release();
  await test.ctx.metadataRegistry.infrastructure!.configure(provider, {
    requestsPerWindow: 2,
    dailyBudget: 10,
  });
  await test.pool.query(
    "UPDATE metadata_provider_control SET window_requests=1,window_started_at=now(),retry_at=NULL,circuit_until=NULL,failures=0 WHERE upstream_id=$1",
    [provider.key],
  );
  const bulk = await test.ctx.metadataRegistry.lookup([provider.key], {
    mediaModule: "books",
    hints: { title: "Reserved bulk" },
    priority: "bulk",
  });
  expect(bulk).toMatchObject([
    { outcome: "unavailable", error: { reason: "budget" } },
  ]);
  const interactive = await test.ctx.metadataRegistry.lookup([provider.key], {
    mediaModule: "books",
    hints: { title: "Reserved interactive" },
    priority: "interactive",
  });
  expect(interactive[0]?.outcome).toBe("completed");
  await test.ctx.metadataRegistry.infrastructure!.configure(provider, {
    requestsPerWindow: 60,
    dailyBudget: 10000,
  });
  await test.pool.query(
    "UPDATE metadata_provider_control SET window_requests=0,day_requests=0 WHERE upstream_id=$1",
    [provider.key],
  );
  const failed = await intake("Provider outage");
  const item = await published(failed.id);
  await until(
    async () =>
      (await subject(item.workId!))?.state === "pending" &&
      !(await subject(item.workId!)).needs_apply,
  );
  const another = await intake("Provider outage companion subject"),
    otherItem = await published(another.id);
  await until(
    async () =>
      (await subject(otherItem.workId!))?.state === "pending" &&
      !(await subject(otherItem.workId!)).needs_apply,
  );
  const beforeCalls = http.mock.calls.length;
  http.mockImplementation(async () => new Response("outage", { status: 503 }));
  const failureCycle = await service().tick(true);
  await until(
    async () =>
      (await test.ctx.jobs.getJob(failureCycle!))?.status === "completed",
  );
  expect((await subject(item.workId!)).state).toBe("failed");
  expect((await subject(otherItem.workId!)).state).toBe("failed");
  expect(http.mock.calls.length - beforeCalls).toBe(1);
  expect(
    (await test.ctx.metadataRegistry.infrastructure!.availability(provider))
      .failures,
  ).toBeGreaterThan(0);
});

it("completes a valid no-match and retains bounded retry/manual recovery state", async () => {
  await configure("deferred-remote");
  await test.pool.query(
    "UPDATE metadata_provider_control SET retry_at=NULL,circuit_until=NULL,failures=0,window_requests=0,day_requests=0 WHERE upstream_id=$1",
    [provider.key],
  );
  const input = await intake("Valid no match"),
    item = await published(input.id);
  await until(
    async () =>
      (await subject(item.workId!))?.state === "pending" &&
      !(await subject(item.workId!)).needs_apply,
  );
  const http = vi.fn(
    async () => new Response(JSON.stringify({ match: false })),
  );
  vi.stubGlobal("fetch", http);
  const cycle = await service().tick(true);
  await until(
    async () => (await test.ctx.jobs.getJob(cycle!))?.status === "completed",
  );
  expect(await subject(item.workId!)).toMatchObject({
    state: "completed",
    reason: "no_match",
    attempts: 1,
  });
  await service().retry("book", item.workId!, test.userId);
  await settled(item.workId!);
  expect((await subject(item.workId!)).state).toBe("completed");
  expect(http).toHaveBeenCalledTimes(1); // Valid negative cache reused by authorized retry.
});

it("bounds each cycle and gives all modules an oldest-first share", async () => {
  const settings = await configure("deferred-remote");
  const inserted = (
    await test.pool.query(
      `INSERT INTO metadata_enrichment_subjects(subject_type,subject_id,module,requested_by,state,policy,created_at)
    SELECT 'book',gen_random_uuid()::text,module,$2,'pending',jsonb_build_object('effectiveMode','deferred-remote','requiredIdentity',jsonb_build_array('title'),'desiredFields',jsonb_build_array('description')),now()-n*interval '1 minute'
    FROM unnest($1::text[]) m(module) CROSS JOIN generate_series(1,6) n RETURNING subject_id`,
      [ENRICHMENT_MODULES, test.userId],
    )
  ).rows.map((row) => row.subject_id);
  try {
    const cycle = await service().tick(true);
    await until(
      async () => (await test.ctx.jobs.getJob(cycle!))?.status === "completed",
    );
    const groups = (
      await test.pool.query(
        "SELECT module,state,count(*)::int AS count FROM metadata_enrichment_subjects WHERE subject_id=ANY($1::text[]) GROUP BY module,state",
        [inserted],
      )
    ).rows;
    for (const module of ENRICHMENT_MODULES) {
      expect(
        groups.find((row) => row.module === module && row.state === "disabled")
          ?.count,
      ).toBe(4);
      expect(
        groups.find((row) => row.module === module && row.state === "pending")
          ?.count,
      ).toBe(2);
    }
    expect(
      (
        await test.pool.query(
          "SELECT count(*)::int AS count FROM metadata_enrichment_subjects WHERE subject_id=ANY($1::text[]) AND state='pending' AND created_at<now()-interval '3 minutes'",
          [inserted],
        )
      ).rows[0].count,
    ).toBe(0);
    expect((await service().status()).control.last_outcomes.disabled).toBe(32);
  } finally {
    await test.pool.query(
      "DELETE FROM metadata_enrichment_subjects WHERE subject_id=ANY($1::text[])",
      [inserted],
    );
    await service().configure(settings);
  }
});

it("routes missing required identity to review without publishing", async () => {
  const settings = await configure("embedded-only");
  settings.modules.books.requiredIdentity = ["publisher"];
  await service().configure(settings);
  const http = mockHttp();
  const input = await intake("Identity incomplete");
  await until(
    async () =>
      (await test.ctx.ingest.items.getById(input.id))?.terminalState ===
      "needs_attention",
  );
  expect(await test.ctx.ingest.items.getById(input.id)).toMatchObject({
    workId: null,
    publicationState: "unpublished",
  });
  expect(http).not.toHaveBeenCalled();
});

it("supports authorized controls without exposing a configurable interval", async () => {
  expect(
    (
      await test.app.inject({
        method: "GET",
        url: "/api/v1/metadata/enrichment",
      })
    ).statusCode,
  ).toBe(401);
  const headers = { cookie: test.cookie, origin: "http://localhost:5173" };
  const paused = await test.app.inject({
    method: "POST",
    url: "/api/v1/metadata/enrichment/control",
    headers,
    payload: { paused: true },
  });
  expect(paused.statusCode).toBe(200);
  expect(await service().tick(true)).toBeNull();
  expect(
    (
      await test.app.inject({
        method: "POST",
        url: "/api/v1/metadata/enrichment/control",
        headers,
        payload: { interval: 1 },
      })
    ).statusCode,
  ).toBe(400);
  await service().configure({
    ...(await service().settings()),
    enabled: true,
    paused: false,
  });
  const restored = await new MetadataEnrichmentService(
    test.ctx.db,
    test.ctx.metadata,
    test.ctx.metadataPolicy,
    test.ctx.metadataRegistry,
    {} as never,
  ).status();
  expect(restored.control.next_run_at).toEqual(
    (await service().status()).control.next_run_at,
  );
});

it("recovers a deferred cycle after actual worker termination and rejects the stale owner", async () => {
  await configure("deferred-remote");
  const input = await intake("Recovered deferred subject"),
    item = await published(input.id);
  await until(
    async () =>
      (await subject(item.workId!))?.state === "pending" &&
      !(await subject(item.workId!)).needs_apply,
  );
  await test.pool.query(
    "UPDATE metadata_provider_control SET retry_at=NULL,circuit_until=NULL,failures=0,window_requests=0,day_requests=0 WHERE upstream_id=$1",
    [provider.key],
  );
  await test.ctx.jobs.stop();
  async function worker(hold: boolean) {
    const child = fork(
      path.resolve("tests/helpers/metadata-enrichment-worker.ts"),
      [],
      {
        execArgv: ["--import", "tsx"],
        stdio: ["ignore", "ignore", "inherit", "ipc"],
        env: {
          ...process.env,
          ENRICHMENT_PROVIDER: provider.key,
          ENRICHMENT_HOLD: String(hold),
        },
      },
    );
    children.push(child);
    const events = new Set<string>();
    child.on("message", (message: { event: string }) =>
      events.add(message.event),
    );
    await until(async () => events.has("ready"));
    return { child, events };
  }
  const first = await worker(true),
    cycle = await service().tick(true);
  await until(async () => first.events.has("request"));
  const stale = (
    await test.pool.query("SELECT execution_id FROM job_runs WHERE id=$1", [
      cycle,
    ])
  ).rows[0].execution_id;
  first.child.kill();
  await once(first.child, "exit");
  await test.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [cycle],
  );
  await test.pool.query(
    "UPDATE metadata_provider_cache SET lease_until=now()-interval '1 second' WHERE state='pending' AND provider_key=$1",
    [provider.key],
  );
  await test.pool.query(
    "UPDATE metadata_provider_requests SET lease_until=now()-interval '1 second' WHERE upstream_id=$1",
    [provider.key],
  );
  const second = await worker(false);
  await until(
    async () => (await test.ctx.jobs.getJob(cycle!))?.status === "completed",
  );
  expect((await test.ctx.books.getBook(item.workId!)).description).toBe(
    "Recovered enrichment",
  );
  expect((await subject(item.workId!)).state).toBe("completed");
  await expect(
    executionScope.run(
      {
        runId: cycle!,
        attemptId: stale,
        correlationId: cycle!,
        controller: new AbortController(),
      },
      () =>
        test.ctx.metadataCanonical.setCanonicalField({
          subjectType: "book",
          subjectId: item.workId!,
          field: "description",
          value: "Stale result",
          provenance: {
            sourceKey: provider.key,
            sourceCategory: "provider",
            origin: "merge",
          },
        }),
    ),
  ).rejects.toThrow(/ownership lost/i);
  expect(
    (
      await test.pool.query(
        "UPDATE metadata_enrichment_subjects SET reason='stale' WHERE subject_type='book' AND subject_id=$1 AND execution_id=$2",
        [item.workId, stale],
      )
    ).rowCount,
  ).toBe(0);
  expect(
    await fs.stat(path.join(test.ingestRoot, input.filename)),
  ).toBeTruthy();
  second.child.send("stop");
  await once(second.child, "exit");
});
