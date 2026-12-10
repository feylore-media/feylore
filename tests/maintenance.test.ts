import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { StorageMaintenance } from "../src/server/modules/storage/maintenance.js";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { registerMaintenanceHandlers } from "../src/server/modules/jobs/maintenance.js";
import { MaintenanceReporting } from "../src/server/modules/jobs/maintenance-reporting.js";
import { maintenancePolicySchema } from "../src/shared/maintenance.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createPool } from "../src/server/db/client.js";
import { enrichmentSettingsSchema } from "../src/shared/metadata-enrichment.js";
import { scheduleImportDeferredRetries } from "../src/server/modules/metadata/maintenance.js";
let test: IngestTestContext, reports: MaintenanceReporting;
beforeAll(async () => {
  test = await createIngestTestContext(
    `maintenance-${randomUUID()}@test.local`,
    false,
  );
  reports = new MaintenanceReporting(test.ctx.db);
  await registerMaintenanceHandlers(test.ctx, { installSchedules: false });
});
afterAll(async () => {
  if (test) {
    await destroyIngestTestContext(test);
    await fs.rm(test.ingestRoot, { recursive: true, force: true });
    await fs.rm(test.libraryRoot, { recursive: true, force: true });
  }
});
async function until(check: () => Promise<boolean>) {
  for (let n = 0; n < 500; n++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Maintenance acceptance timed out");
}
async function run(task: string, payload: Record<string, unknown> = {}) {
  const id = await test.ctx.jobs.enqueue(task, payload, {
    actorUserId: test.userId,
    trigger: "manual",
  });
  await until(async () =>
    ["completed", "failed", "cancelled"].includes(
      (await test.ctx.jobs.getJob(id))?.status ?? "",
    ),
  );
  const job = await test.ctx.jobs.getJob(id);
  if (job?.status !== "completed")
    throw new Error(
      `${task} ${job?.status}: ${JSON.stringify((await reports.read(id)).reasons)}`,
    );
  return reports.read(id);
}
async function policy() {
  return maintenancePolicySchema.parse(
    (
      await test.pool.query(
        "SELECT value FROM system_settings WHERE key='maintenance.policy.v1'",
      )
    ).rows[0].value,
  );
}
async function configure(
  change: (value: ReturnType<typeof maintenancePolicySchema.parse>) => void,
) {
  const value = await policy();
  change(value);
  await test.pool.query(
    "UPDATE system_settings SET value=$1 WHERE key='maintenance.policy.v1'",
    [value],
  );
  return value;
}
async function request(
  url: string,
  method: "GET" | "PUT" | "POST" = "GET",
  payload?: unknown,
  cookie = test.cookie,
) {
  return test.app.inject({
    method,
    url: "/api/v1" + url,
    headers: { cookie, "content-type": "application/json" },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}

it("reconciles known media without ingestion, protects unavailable mounts and honors hash-disabled storage", async () => {
  const outage = randomUUID(),
    file = randomUUID(),
    known = randomUUID();
  await test.pool.query(
    "INSERT INTO storage_locations(id,name,root_path,kind,hash_enabled) VALUES($1,'Unavailable external',$2,'external',false)",
    [outage, path.join(test.ingestRoot, "unmounted")],
  );
  await test.pool.query(
    "INSERT INTO files(id,storage_location_id,relative_path,size) VALUES($1,$2,'absent.epub',10)",
    [file, outage],
  );
  await fs.writeFile(path.join(test.libraryRoot, "known.epub"), "local bytes");
  await test.pool.query(
    "INSERT INTO files(id,storage_location_id,relative_path,size,checksum) VALUES($1,$2,'known.epub',11,$3)",
    [known, test.libraryStorageId, "0".repeat(64)],
  );
  await test.pool.query(
    "UPDATE storage_locations SET kind='external',hash_enabled=false WHERE id=$1",
    [test.libraryStorageId],
  );
  const before = (
    await test.pool.query("SELECT count(*) count FROM ingest_items")
  ).rows[0].count;
  const report = await run("maintenance.filesystem");
  expect(report.reasons.some((r) => r.reason === "mount_unavailable")).toBe(
    true,
  );
  expect(
    (await test.pool.query("SELECT missing_at FROM files WHERE id=$1", [file]))
      .rows[0].missing_at,
  ).toBeNull();
  expect(
    (await test.pool.query("SELECT count(*) count FROM ingest_items")).rows[0]
      .count,
  ).toBe(before);
  const integrity = await run("maintenance.integrity", {
    storageId: test.libraryStorageId,
  });
  expect(integrity.skipped).toBeGreaterThan(0);
  expect(integrity.reasons.some((r) => r.reason === "integrity_mismatch")).toBe(
    false,
  );
  await expect(
    test.ctx.jobs.enqueue("maintenance.integrity", { full: true }),
  ).rejects.toThrow("comprehensive_integrity_disabled");
});
it("detects unregistered files and missing media without deleting canonical records", async () => {
  const id = randomUUID();
  await fs.writeFile(
    path.join(test.libraryRoot, "unregistered.bin"),
    "unowned",
  );
  await test.pool.query(
    "INSERT INTO files(id,storage_location_id,relative_path,size) VALUES($1,$2,'missing.epub',12)",
    [id, test.libraryStorageId],
  );
  const report = await run("maintenance.filesystem", {
    storageId: test.libraryStorageId,
  });
  expect(report.reasons.map((r) => r.reason)).toEqual(
    expect.arrayContaining(["unregistered_file", "missing_media"]),
  );
  expect(
    (await test.pool.query("SELECT missing_at FROM files WHERE id=$1", [id]))
      .rows[0].missing_at,
  ).not.toBeNull();
  expect(
    await fs.readFile(path.join(test.libraryRoot, "unregistered.bin"), "utf8"),
  ).toBe("unowned");
});
it("reclaims only identity-proven abandoned archive artifacts and preserves uncertain and referenced files", async () => {
  const item = randomUUID(),
    base = `.ingest-extract/${item}-${randomUUID()}`;
  await fs.mkdir(path.join(test.ingestRoot, base), { recursive: true });
  await test.pool.query(
    "INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,status,execution_state,terminal_state) VALUES($1,'upload',$2,'source.zip',$3,'source.zip','completed','settled','failed')",
    [item, item, test.ingestStorageId],
  );
  const identities = [];
  for (const [name, confirmed, linked] of [
    ["partial.bin", true, false],
    ["uncertain.bin", false, false],
    ["published.bin", true, true],
  ] as const) {
    const relative = `${base}/${name}`,
      id = randomUUID();
    await fs.writeFile(path.join(test.ingestRoot, relative), "partial");
    const stat = await fs.stat(path.join(test.ingestRoot, relative));
    const evidence = confirmed
      ? {
          ino: String(stat.ino),
          dev: String(stat.dev),
          birthtimeMs: stat.birthtimeMs,
        }
      : {};
    await test.pool.query(
      "INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,evidence) VALUES($1,$2,$3,'temporary','prepared',$4,$5,$6)",
      [
        id,
        item,
        "extract:" + relative,
        test.ingestStorageId,
        relative,
        evidence,
      ],
    );
    if (linked)
      await test.pool.query(
        "INSERT INTO files(id,storage_location_id,relative_path,size) VALUES($1,$2,$3,7)",
        [randomUUID(), test.ingestStorageId, relative],
      );
    identities.push(id);
  }
  const report = await run("maintenance.cleanup");
  expect(report.updated).toBeGreaterThan(0);
  expect(
    report.reasons.some((r) => r.reason === "archive_ownership_review"),
  ).toBe(true);
  expect(
    await fs.stat(path.join(test.ingestRoot, base, "partial.bin")).then(
      () => true,
      () => false,
    ),
  ).toBe(false);
  for (const name of ["uncertain.bin", "published.bin"])
    expect(
      await fs.readFile(path.join(test.ingestRoot, base, name), "utf8"),
    ).toBe("partial");
  expect(
    (
      await test.pool.query(
        "SELECT lifecycle FROM ingestion_artifacts WHERE id=$1",
        [identities[1]],
      )
    ).rows[0].lifecycle,
  ).toBe("retained");
});
it("reclaims only proven generated artwork and preserves canonical references and uncertain legacy files", async () => {
  const ids = [] as string[];
  for (const name of ["unused", "referenced", "legacy"])
    ids.push(
      await test.ctx.files.storeDerivedFile({
        storageLocationId: test.ingestStorageId,
        relativePath: `artwork/maintenance-${name}.png`,
        data: Buffer.from("fixture image " + name),
        mediaType: "image/png",
      }),
    );
  const book = await test.ctx.books.createBook({
    title: "Artwork ownership fixture",
  });
  await test.pool.query("UPDATE books SET cover_file_id=$2 WHERE id=$1", [
    book,
    ids[1],
  ]);
  await test.pool.query(
    "UPDATE files SET updated_at=now()-interval '2 days' WHERE id=ANY($1::uuid[])",
    [ids],
  );
  await test.pool.query("UPDATE files SET source_evidence=NULL WHERE id=$1", [
    ids[2],
  ]);
  const report = await run("maintenance.artwork");
  expect(report.updated).toBe(1);
  expect(
    report.reasons.some((r) => r.reason === "derivative_ownership_review"),
  ).toBe(true);
  await expect(
    fs.stat(path.join(test.ingestRoot, "artwork/maintenance-unused.png")),
  ).rejects.toMatchObject({ code: "ENOENT" });
  expect(
    (
      await test.pool.query(
        "SELECT id FROM files WHERE id=ANY($1::uuid[]) ORDER BY id",
        [ids],
      )
    ).rows.map((r) => r.id),
  ).toEqual(ids.slice(1).sort());
  expect((await test.ctx.books.getBook(book)).coverFileId).toBe(ids[1]);
});
it("repairs search using domain indexers and reports ambiguous canonical records without destructive merges", async () => {
  const enabled = await test.ctx.systemSettings.getEnabledModules();
  await test.ctx.systemSettings.setEnabledModules([
    "books",
    "audiobooks",
    "music",
    "video",
  ]);
  try {
    expect((await run("maintenance.search")).status).toBe("completed");
  } finally {
    await test.ctx.systemSettings.setEnabledModules(enabled);
  }
  const id = await test.ctx.books.createBook({
    title: "Incremental search fixture",
  });
  expect(
    (
      await test.pool.query(
        "SELECT title FROM search_documents WHERE entity_type='book' AND entity_id=$1",
        [id],
      )
    ).rows,
  ).toEqual([{ title: "Incremental search fixture" }]);
  await test.pool.query(
    "UPDATE books SET title='Reconciled search fixture',updated_at=now()+interval '1 second' WHERE id=$1",
    [id],
  );
  const report = await run("maintenance.search", { entityType: "book" });
  expect(report.status).toBe("completed");
  expect(report.updated).toBeGreaterThan(0);
  expect(
    (
      await test.pool.query(
        "SELECT title FROM search_documents WHERE entity_type='book' AND entity_id=$1",
        [id],
      )
    ).rows,
  ).toEqual([{ title: "Reconciled search fixture" }]);
  const rebuilt = await run("maintenance.search", {
    entityType: "book",
    full: true,
  });
  expect(rebuilt.updated).toBeGreaterThan(0);
  expect((await test.ctx.jobs.getJob(rebuilt.runId))?.progress).toBe(100);
  const duplicate = await test.ctx.books.createBook({
    title: "Reconciled search fixture",
  });
  const consistency = await run("maintenance.library");
  expect(consistency.status).toBe("completed");
  expect(
    consistency.reasons.some((r) => r.reason === "probable_duplicate"),
  ).toBe(true);
  expect(await test.ctx.books.getBook(duplicate)).toBeDefined();
});

it("keeps retention bounded and preserves unresolved failure diagnostics", async () => {
  const failed = randomUUID(),
    success = randomUUID(),
    runId = randomUUID();
  await test.pool.query(
    "INSERT INTO job_runs(id,type,task_key,status) VALUES($1,'maintenance.system',$2,'completed')",
    [runId, runId],
  );
  await test.pool.query(
    "INSERT INTO job_execution_attempts(id,run_id,worker_id,outcome,finished_at) VALUES($1,$2,gen_random_uuid(),'blocked',now()-interval '60 days'),($3,$2,gen_random_uuid(),'success',now()-interval '60 days')",
    [failed, runId, success],
  );
  await run("maintenance.retention");
  expect(
    (
      await test.pool.query(
        "SELECT id FROM job_execution_attempts WHERE id=ANY($1::uuid[])",
        [[failed, success]],
      )
    ).rows,
  ).toEqual([{ id: failed }]);
});
it("enforces maintenance authorization, bounded reports and redacted diagnostics", async () => {
  await expect(
    test.ctx.jobs.enqueue("maintenance.cleanup", {
      storageId: test.ingestStorageId,
    }),
  ).rejects.toThrow();
  const report = await run("maintenance.system");
  expect(
    (await request(`/task-platform/maintenance/reports/${report.runId}`))
      .statusCode,
  ).toBe(200);
  const exported = await request(
    `/task-platform/maintenance/reports/${report.runId}/export?limit=1`,
  );
  expect(exported.statusCode).toBe(200);
  expect(exported.body).not.toContain(test.libraryRoot);
  expect(
    (
      await request(
        `/task-platform/maintenance/reports/${report.runId}?limit=101`,
      )
    ).statusCode,
  ).toBe(400);
  const noAuth = await test.app.inject({
    method: "GET",
    url: `/api/v1/task-platform/maintenance/reports/${report.runId}`,
  });
  expect(noAuth.statusCode).toBe(401);
});
it("saves backup policies atomically, checks revisions and preserves edited schedule timing", async () => {
  const current = await policy();
  current.backup.enabled = true;
  current.backup.daily = true;
  current.backup.storageLocationId = test.ingestStorageId;
  current.backup.minimumFreeBytes = 0;
  current.backup.maxBytes = 64 * 1024 ** 2;
  const saved = await request(
    "/task-platform/maintenance/policy",
    "PUT",
    current,
  );
  expect(saved.statusCode).toBe(200);
  expect(
    (await request("/task-platform/maintenance/policy", "PUT", current))
      .statusCode,
  ).toBe(409);
  await test.pool.query(
    "UPDATE task_schedules SET cron='0 7 * * *' WHERE preset_key='builtin:daily-backup'",
  );
  const next = await policy();
  next.integrity.sampleSize = 16;
  expect(
    (await request("/task-platform/maintenance/policy", "PUT", next))
      .statusCode,
  ).toBe(200);
  expect(
    (
      await test.pool.query(
        "SELECT cron,enabled FROM task_schedules WHERE preset_key='builtin:daily-backup'",
      )
    ).rows,
  ).toEqual([{ cron: "0 7 * * *", enabled: true }]);
  const invalid = await policy();
  invalid.backup.storageLocationId = test.libraryStorageId;
  invalid.backup.minimumFreeBytes = 1024 ** 4;
  expect(
    (await request("/task-platform/maintenance/policy", "PUT", invalid))
      .statusCode,
  ).toBe(422);
});
it("creates and independently verifies PostgreSQL backups while preserving previous backups after failure", async () => {
  const marker = await test.ctx.books.createBook({
    title: "Disposable restore marker",
  });
  await configure((p) => {
    p.backup.enabled = true;
    p.backup.storageLocationId = test.ingestStorageId;
    p.backup.minimumFreeBytes = 0;
    p.backup.maxBytes = 64 * 1024 ** 2;
  });
  const created = await run("maintenance.backup");
  expect(created.updated).toBe(1);
  const backup = (
    await test.pool.query("SELECT * FROM database_backups WHERE run_id=$1", [
      created.runId,
    ])
  ).rows[0];
  expect(backup.state).toBe("created");
  expect(backup.verified_at).toBeNull();
  await run("maintenance.backup-verify");
  expect(
    (
      await test.pool.query("SELECT state FROM database_backups WHERE id=$1", [
        backup.id,
      ])
    ).rows[0].state,
  ).toBe("verified");
  const bytes = await fs.readFile(
    path.join(test.ingestRoot, backup.relative_path),
  );
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(
    backup.checksum,
  );
  const source = new URL(process.env.TEST_DATABASE_URL!),
    restoreName = `feylore_restore_test_${randomUUID().replaceAll("-", "")}`;
  await test.pool.query(`CREATE DATABASE "${restoreName}"`);
  const restoredUrl = new URL(source);
  restoredUrl.pathname = "/" + restoreName;
  const restored = createPool(restoredUrl.toString());
  try {
    await promisify(execFile)(
      "pg_restore",
      [
        "--exit-on-error",
        "--no-owner",
        "--no-acl",
        "--dbname",
        restoreName,
        path.join(test.ingestRoot, backup.relative_path),
      ],
      {
        env: {
          ...process.env,
          PGHOST: source.hostname,
          PGPORT: source.port || "5432",
          PGUSER: decodeURIComponent(source.username),
          PGPASSWORD: decodeURIComponent(source.password),
        },
        maxBuffer: 1024 ** 2,
      },
    );
    expect(
      (await restored.query("SELECT title FROM books WHERE id=$1", [marker]))
        .rows,
    ).toEqual([{ title: "Disposable restore marker" }]);
    expect(
      (await restored.query("SELECT count(*)::int count FROM users")).rows[0]
        .count,
    ).toBeGreaterThan(0);
  } finally {
    await restored.end();
    await test.pool.query(`DROP DATABASE "${restoreName}"`);
  }
  await configure((p) => {
    p.backup.minimumFreeBytes = 1024 ** 4;
  });
  const id = await test.ctx.jobs.enqueue("maintenance.backup", {});
  await until(
    async () => (await test.ctx.jobs.getJob(id))?.status === "failed",
  );
  expect(
    await fs.readFile(path.join(test.ingestRoot, backup.relative_path)),
  ).toEqual(bytes);
  await configure((p) => {
    p.backup.minimumFreeBytes = 0;
  });
  // Model the receipt inside the dump itself: finalization occurred after its snapshot.
  await test.pool.query(
    "UPDATE database_backups SET state='writing',checksum=NULL,size=NULL,evidence=evidence-'manifest',created_at=now()-interval '2 hours' WHERE id=$1",
    [backup.id],
  );
  const recovered = await run("maintenance.retention");
  expect(recovered.unresolved).toBe(0);
  expect(
    (
      await test.pool.query(
        "SELECT state,checksum FROM database_backups WHERE id=$1",
        [backup.id],
      )
    ).rows,
  ).toEqual([{ state: "created", checksum: backup.checksum }]);
  expect(
    await fs.readFile(path.join(test.ingestRoot, backup.relative_path)),
  ).toEqual(bytes);
  await run("maintenance.backup-verify");
  await configure((p) => {
    p.backup.retain = 1;
  });
  const replacement = await run("maintenance.backup");
  await run("maintenance.backup-verify");
  const newer = (
    await test.pool.query("SELECT * FROM database_backups WHERE run_id=$1", [
      replacement.runId,
    ])
  ).rows[0];
  const newerPath = path.join(test.ingestRoot, newer.relative_path),
    newerBytes = await fs.readFile(newerPath);
  await fs.writeFile(newerPath, Buffer.from("corrupt keeper"));
  expect(
    (await run("maintenance.retention")).reasons.some(
      (r) => r.reason === "backup_keeper_review",
    ),
  ).toBe(true);
  expect(
    await fs.readFile(path.join(test.ingestRoot, backup.relative_path)),
  ).toEqual(bytes);
  await fs.writeFile(newerPath, newerBytes);
  await run("maintenance.retention");
  expect(
    (
      await test.pool.query("SELECT state FROM database_backups WHERE id=$1", [
        backup.id,
      ])
    ).rows[0].state,
  ).toBe("retired");
  await expect(
    fs.stat(path.join(test.ingestRoot, backup.relative_path)),
  ).rejects.toMatchObject({ code: "ENOENT" });
  expect(await fs.readFile(newerPath)).toEqual(newerBytes);
}, 120_000);

it("uses configured dataset update policies and rechecks captured authority without provider probes", async () => {
  const datasets = test.ctx.metadataRegistry.datasets!;
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("No provider probes"));
  const check = vi.spyOn(datasets, "check").mockResolvedValue({
    version: "maintenance-policy-release",
    url: "https://openlibrary.org/fixture.gz",
  });
  const prepare = vi.spyOn(datasets, "prepare").mockResolvedValue(randomUUID());
  const realEnqueue = test.ctx.jobs.enqueue.bind(test.ctx.jobs);
  const enqueue = vi.spyOn(test.ctx.jobs, "enqueue");
  const track = vi.spyOn(datasets, "trackJob").mockResolvedValue();
  try {
    await datasets.configure("open-library", "catalog", {
      updatePolicy: "manual",
    });
    await run("maintenance.metadata", { provider: "open-library" });
    expect(check).not.toHaveBeenCalled();
    await expect(
      datasets.configure("open-library", "catalog", {
        updatePolicy: "automatic",
      }),
    ).rejects.toThrow("authorized actor");
    await datasets.configure(
      "open-library",
      "catalog",
      { updatePolicy: "notify" },
      test.userId,
    );
    const notified = await run("maintenance.metadata", {
      provider: "open-library",
    });
    expect(
      notified.reasons.some((r) => r.reason === "dataset_update_available"),
    ).toBe(true);
    expect(prepare).not.toHaveBeenCalled();
    // Existing import execution is covered with real catalog bytes by activation acceptance.
    enqueue.mockImplementation(async (task, ...args) =>
      task === "metadata.dataset.import"
        ? randomUUID()
        : realEnqueue(task, ...args),
    );
    await datasets.configure(
      "open-library",
      "catalog",
      { updatePolicy: "automatic" },
      test.userId,
    );
    await run("maintenance.metadata", { provider: "open-library" });
    expect(prepare).toHaveBeenCalledWith("open-library", "catalog", {
      version: "maintenance-policy-release",
      source: { kind: "download" },
    });
    expect(track).toHaveBeenCalledOnce();
    const authorize = vi
      .spyOn(datasets, "authorize")
      .mockRejectedValue(new Error("Permission revoked"));
    check.mockClear();
    try {
      const revoked = await run("maintenance.metadata", {
        provider: "open-library",
      });
      expect(check).not.toHaveBeenCalled();
      expect(
        revoked.reasons.some((r) => r.reason === "dataset_update_failed"),
      ).toBe(true);
    } finally {
      authorize.mockRestore();
    }
    expect(network).not.toHaveBeenCalled();
  } finally {
    check.mockRestore();
    prepare.mockRestore();
    enqueue.mockRestore();
    track.mockRestore();
    network.mockRestore();
    await datasets.configure("open-library", "catalog", {
      updatePolicy: "manual",
    });
  }
});
it("renormalizes only aliases and preserves overrides, provenance and unrelated metadata without network requests", async () => {
  const id = await test.ctx.books.createBook({
    title: "Alias fixture",
    description: "Keep this description",
    genres: ["M87-Fiction", "Unmapped existing genre"],
  });
  const protectedId = await test.ctx.books.createBook({
    title: "Protected aliases",
    genres: ["M87-Fiction"],
  });
  await test.ctx.metadata.setOverride({
    subjectType: "book",
    subjectId: protectedId,
    field: "genres",
    value: ["M87-Fiction"],
    userId: test.userId,
  });
  await test.pool.query(
    "INSERT INTO metadata_field_provenance(subject_type,subject_id,field,source_key,source_category,origin) VALUES('book',$1,'genres','embedded.epub','embedded','ingest')",
    [id],
  );
  const term = await test.ctx.metadataFormatting.createTerm({
    kind: "genre",
    name: "Maintenance Fiction",
  });
  await test.ctx.metadataFormatting.setAliases(term, ["M87-Fiction"]);
  const before = (
    await test.pool.query(
      "SELECT source_key,source_category,origin FROM metadata_field_provenance WHERE subject_id=$1",
      [id],
    )
  ).rows;
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Network forbidden"));
  try {
    const report = await run("maintenance.aliases", { entityType: "book" });
    expect(report.updated).toBeGreaterThan(0);
    expect(
      (
        await test.pool.query(
          "SELECT name FROM book_genres WHERE book_id=$1 ORDER BY name",
          [id],
        )
      ).rows,
    ).toEqual([
      { name: "Maintenance Fiction" },
      { name: "Unmapped existing genre" },
    ]);
    expect(
      (
        await test.pool.query("SELECT name FROM book_genres WHERE book_id=$1", [
          protectedId,
        ])
      ).rows,
    ).toEqual([{ name: "M87-Fiction" }]);
    expect(
      (
        await test.pool.query(
          "SELECT source_key,source_category,origin FROM metadata_field_provenance WHERE subject_id=$1",
          [id],
        )
      ).rows,
    ).toEqual(before);
    expect((await test.ctx.books.getBook(id)).description).toBe(
      "Keep this description",
    );
    expect(
      (
        await test.pool.query(
          "SELECT body FROM search_documents WHERE entity_type='book' AND entity_id=$1",
          [id],
        )
      ).rows[0].body,
    ).toContain("Maintenance Fiction");
    expect(network).not.toHaveBeenCalled();
  } finally {
    network.mockRestore();
  }
});
it("runs idempotent statistics and goal reconciliation with private facts and no duplicate events", async () => {
  const book = await test.ctx.books.createBook({ title: "Statistics fixture" });
  await test.pool.query(
    "INSERT INTO user_ratings(user_id,subject_type,subject_id,rating) VALUES($1,'book',$2,4)",
    [test.userId, book],
  );
  const actor = {
    id: test.userId,
    permissions: await test.ctx.authz.loadUserPermissions(test.userId),
  };
  const goal = await test.ctx.goals.create(actor as never, {
    title: "Maintenance movie goal",
    metric: "movies",
    target: 1,
    domains: ["movies"],
  });
  await test.pool.query(
    "INSERT INTO user_progress(id,user_id,subject_type,subject_id,locator_json) VALUES(gen_random_uuid(),$1,'movie',$2,'{\"completed\":true}')",
    [test.userId, randomUUID()],
  );

  await run("maintenance.statistics", { userId: test.userId });
  await run("maintenance.users", { userId: test.userId });
  const facts = (
    await test.pool.query(
      "SELECT count(*) count FROM user_stat_facts WHERE user_id=$1",
      [test.userId],
    )
  ).rows[0].count;
  const grants = (
    await test.pool.query(
      "SELECT count(*) count FROM user_achievements WHERE user_id=$1",
      [test.userId],
    )
  ).rows[0].count;
  expect(Number(facts)).toBeGreaterThan(0);
  expect(Number(grants)).toBeGreaterThan(0);
  const events = (
    await test.pool.query(
      "SELECT count(*) count FROM activity_events WHERE actor_user_id=$1 AND subject_id=$2",
      [test.userId, goal.id],
    )
  ).rows[0].count;
  await run("maintenance.statistics", { userId: test.userId });
  await run("maintenance.users", { userId: test.userId });
  expect(
    (
      await test.pool.query(
        "SELECT count(*) count FROM user_stat_facts WHERE user_id=$1",
        [test.userId],
      )
    ).rows[0].count,
  ).toBe(facts);
  expect(
    (
      await test.pool.query(
        "SELECT count(*) count FROM user_achievements WHERE user_id=$1",
        [test.userId],
      )
    ).rows[0].count,
  ).toBe(grants);
  expect(
    (
      await test.pool.query(
        "SELECT 1 FROM user_stat_facts WHERE user_id=$1 AND visibility<>'private'",
        [test.userId],
      )
    ).rowCount,
  ).toBe(0);
  expect(
    (
      await test.pool.query(
        "SELECT count(*) count FROM activity_events WHERE actor_user_id=$1 AND subject_id=$2",
        [test.userId, goal.id],
      )
    ).rows[0].count,
  ).toBe(events);
});
it("reports club ownership drift without inventing membership or changing private ownership", async () => {
  const club = randomUUID();
  await test.pool.query(
    "INSERT INTO clubs(id,owner_user_id,name,visibility) VALUES($1,$2,'Private maintenance fixture','private')",
    [club, test.userId],
  );
  for (let n = 0; n < 2; n++) {
    const report = await run("maintenance.clubs");
    expect(
      report.reasons.some((r) => r.reason === "club_owner_membership_review"),
    ).toBe(true);
  }
  expect(
    (
      await test.pool.query(
        "SELECT user_id FROM club_members WHERE club_id=$1",
        [club],
      )
    ).rows,
  ).toEqual([]);
  expect(
    (
      await test.pool.query(
        "SELECT owner_user_id,visibility FROM clubs WHERE id=$1",
        [club],
      )
    ).rows,
  ).toEqual([{ owner_user_id: test.userId, visibility: "private" }]);
});
it("groups unchanged maintenance conditions and retains reports after notifications are dismissed", async () => {
  await configure((p) => {
    p.recipients = [test.userId];
  });
  const first = await run("maintenance.filesystem", {
    storageId: test.libraryStorageId,
  });
  const before = (
    await test.pool.query(
      "SELECT count(*) count FROM notifications WHERE recipient_user_id=$1 AND type='maintenance.report'",
      [test.userId],
    )
  ).rows[0].count;
  expect(Number(before)).toBeGreaterThan(0);
  await test.pool.query(
    "UPDATE notifications SET read_at=now() WHERE recipient_user_id=$1 AND type='maintenance.report'",
    [test.userId],
  );
  await run("maintenance.filesystem", { storageId: test.libraryStorageId });
  expect(
    (
      await test.pool.query(
        "SELECT count(*) count FROM notifications WHERE recipient_user_id=$1 AND type='maintenance.report'",
        [test.userId],
      )
    ).rows[0].count,
  ).toBe(before);
  expect((await reports.read(first.runId)).unresolved).toBeGreaterThan(0);
});

it("notifies a new outage after a previously reported storage condition recovers", async () => {
  const storage = randomUUID(),
    root = path.join(test.ingestRoot, "recurring-mount");
  await test.pool.query(
    "INSERT INTO storage_locations(id,name,root_path,kind,hash_enabled) VALUES($1,'Recurring fixture mount',$2,'external',false)",
    [storage, root],
  );
  const count = async () =>
    Number(
      (
        await test.pool.query(
          "SELECT count(*) count FROM notifications WHERE recipient_user_id=$1 AND type='maintenance.report'",
          [test.userId],
        )
      ).rows[0].count,
    );
  const before = await count();
  await run("maintenance.filesystem", { storageId: storage });
  expect(await count()).toBe(before + 1);
  await fs.mkdir(root);
  expect(
    (await run("maintenance.filesystem", { storageId: storage })).unresolved,
  ).toBe(0);
  expect(await count()).toBe(before + 1);
  await fs.rmdir(root);
  await run("maintenance.filesystem", { storageId: storage });
  expect(await count()).toBe(before + 2);
});
it("activates a real local dataset and drains only eligible local enrichment without external requests", async () => {
  const datasets = test.ctx.metadataRegistry.datasets!;
  await datasets.configure("open-library", "catalog", { minFreeBytes: 0 });
  const entry = (type: string, key: string, value: Record<string, unknown>) =>
    [
      `/type/${type}`,
      key,
      "1",
      "2026-12-07T00:00:00",
      JSON.stringify({ key, ...value }),
    ].join("\t");
  const content =
    [
      entry("author", "/authors/OL870001A", { name: "Maintenance Author" }),
      entry("work", "/works/OL870001W", {
        title: "Dataset source title",
        description: "Local activation description",
        authors: [{ author: { key: "/authors/OL870001A" } }],
      }),
      entry("edition", "/books/OL870001M", {
        title: "Dataset source edition",
        works: [{ key: "/works/OL870001W" }],
        authors: [{ key: "/authors/OL870001A" }],
        isbn_13: ["9780140328721"],
      }),
    ].join("\n") + "\n";
  await fs.writeFile(
    path.join(test.ingestRoot, "maintenance-catalog.txt"),
    content,
  );
  const book = await test.ctx.books.createBook({
    title: "Protected activation title",
  });
  await test.ctx.libraryMembership.add(test.userId, "book", book);
  await test.ctx.metadata.setOverride({
    subjectType: "book",
    subjectId: book,
    field: "title",
    value: "Protected activation title",
    userId: test.userId,
  });
  const settings = enrichmentSettingsSchema.parse({ enabled: true });
  settings.modules.books.mode = "deferred-remote";
  await test.ctx.metadata.enrichment!.configure(settings);
  const effective = {
    ...settings.modules.books,
    version: 1,
    module: "books",
    bulk: false,
    observedCount: 1,
    effectiveMode: "deferred-remote",
  };
  await test.pool.query(
    "INSERT INTO metadata_enrichment_subjects(subject_type,subject_id,module,requested_by,state,policy,embedded,evidence,needs_apply) VALUES('book',$1,'books',$2,'pending',$3,$4,'{}',false)",
    [
      book,
      test.userId,
      effective,
      { title: "Protected activation title", isbn13: "9780140328721" },
    ],
  );
  const enabled = vi
    .spyOn(test.ctx.metadata, "getEnabledProviderKeysForModule")
    .mockResolvedValue(["open-library"]);
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("External requests forbidden"));
  try {
    const version = await datasets.prepare("open-library", "catalog", {
      version: randomUUID(),
      source: {
        kind: "local",
        storageLocationId: test.ingestStorageId,
        relativePath: "maintenance-catalog.txt",
      },
    });
    const job = await test.ctx.jobs.enqueue("metadata.dataset.import", {
      versionId: version,
      userId: test.userId,
    });
    await datasets.trackJob(version, job);
    await until(
      async () => (await test.ctx.jobs.getJob(job))?.status === "completed",
    );
    await until(
      async () =>
        (await test.ctx.books.getBook(book)).description ===
        "Local activation description",
    );
    // The canonical write precedes the durable activation checkpoint.
    await until(async () =>
      Boolean(
        (
          await test.pool.query(
            "SELECT completed_at FROM metadata_dataset_activation_work WHERE version_id=$1",
            [version],
          )
        ).rows[0]?.completed_at,
      ),
    );
    expect((await test.ctx.books.getBook(book)).title).toBe(
      "Protected activation title",
    );
    expect(
      (
        await test.pool.query(
          "SELECT completed_at FROM metadata_dataset_activation_work WHERE version_id=$1",
          [version],
        )
      ).rows[0].completed_at,
    ).not.toBeNull();
    expect(network).not.toHaveBeenCalled();
    expect(
      (
        await test.pool.query(
          "SELECT state FROM metadata_enrichment_subjects WHERE subject_type='book' AND subject_id=$1",
          [book],
        )
      ).rows[0].state,
    ).toBe("completed");
  } finally {
    enabled.mockRestore();
    network.mockRestore();
  }
});
it("performs one eligible end-of-import retry pass without resetting cadence or provider backoff", async () => {
  const book = await test.ctx.books.createBook({
      title: "Deferred end-of-import fixture",
    }),
    batch = randomUUID(),
    item = randomUUID();
  const settings = enrichmentSettingsSchema.parse({ enabled: true });
  settings.modules.books.mode = "deferred-remote";
  const effective = {
    ...settings.modules.books,
    version: 1,
    module: "books",
    bulk: true,
    observedCount: 501,
    effectiveMode: "deferred-remote",
  };
  await test.pool.query(
    "INSERT INTO ingestion_batches(id,owner_id,discovery_closed) VALUES($1,$2,true)",
    [batch, test.userId],
  );
  await test.pool.query(
    "INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,batch_id,work_type,work_id,status,execution_state,publication_state) VALUES($1,'upload',$2,'deferred.epub',$3,'deferred.epub',$4,'book',$5,'completed','settled','published')",
    [item, item, test.ingestStorageId, batch, book],
  );
  await test.pool.query(
    "INSERT INTO metadata_enrichment_subjects(subject_type,subject_id,module,requested_by,state,policy,embedded,evidence,needs_apply,reason,attempts,eligible_at) VALUES('book',$1,'books',$2,'failed',$3,'{}','{}',false,'provider_unavailable',1,now()+interval '2 hours')",
    [book, test.userId, effective],
  );
  const control = (
    await test.pool.query(
      "SELECT next_run_at FROM metadata_enrichment_control WHERE id=true",
    )
  ).rows[0].next_run_at;
  const before = (
    await test.pool.query(
      "SELECT eligible_at FROM metadata_enrichment_subjects WHERE subject_id=$1",
      [book],
    )
  ).rows[0].eligible_at;
  expect(await scheduleImportDeferredRetries(test.ctx.db)).toBe(1);
  expect(await scheduleImportDeferredRetries(test.ctx.db)).toBe(0);
  const after = (
    await test.pool.query(
      "SELECT state,eligible_at,attempts FROM metadata_enrichment_subjects WHERE subject_id=$1",
      [book],
    )
  ).rows[0];
  expect(after.state).toBe("pending");
  expect(after.attempts).toBe(1);
  expect(after.eligible_at).toEqual(before);
  expect(
    (
      await test.pool.query(
        "SELECT next_run_at FROM metadata_enrichment_control WHERE id=true",
      )
    ).rows[0].next_run_at,
  ).toEqual(control);
});

it("coordinates conflicts by storage scope while unrelated work completes and cancellation releases admission", async () => {
  await configure((p) => {
    p.backup.enabled = true;
    p.backup.storageLocationId = test.ingestStorageId;
    p.backup.minimumFreeBytes = 0;
    p.backup.maxBytes = 64 * 1024 ** 2;
  });
  const original = StorageMaintenance.prototype.reconcile;
  let started = false,
    activeId: string | undefined,
    blockedId: string | undefined;
  const held = vi
    .spyOn(StorageMaintenance.prototype, "reconcile")
    .mockImplementation(async function (
      this: StorageMaintenance,
      scope,
      signal,
      integrity,
    ) {
      if (scope.storageId !== test.ingestStorageId)
        return original.call(this, scope, signal, integrity);
      started = true;
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
    });
  try {
    const active = await test.ctx.jobs.enqueue("maintenance.filesystem", {
      storageId: test.ingestStorageId,
    });
    activeId = active;
    await until(async () => started);
    const blocked = await test.ctx.jobs.enqueue("maintenance.backup", {});
    blockedId = blocked;
    await until(
      async () =>
        (await test.ctx.jobs.getJob(blocked))?.blockedReason ===
        "maintenance_conflict",
    );
    expect(
      (await run("maintenance.integrity", { storageId: test.libraryStorageId }))
        .status,
    ).toBe("completed");
    expect((await test.ctx.jobs.getJob(blocked))?.status).toBe("queued");
    await test.ctx.jobs.cancel(active);
    await until(
      async () => (await test.ctx.jobs.getJob(active))?.status === "cancelled",
    );
    await until(
      async () => (await test.ctx.jobs.getJob(blocked))?.status === "completed",
    );
  } finally {
    if (activeId) await test.ctx.jobs.cancel(activeId);
    if (blockedId) await test.ctx.jobs.cancel(blockedId);
    held.mockRestore();
  }
});
