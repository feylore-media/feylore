import { beforeAll, afterAll, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import JSZip from "jszip";
import { z } from "zod";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import {
  buildConversionEpub,
  buildConversionFb2,
  conversionPng,
} from "./fixtures/conversion/build-publication.js";
import { validatePublication } from "../src/server/modules/ingest/publication-validation.js";
import { IngestionReportingService } from "../src/server/modules/ingest/reporting.js";
import { executionScope } from "../src/server/db/execution-fence.js";
import type { ModuleProcessingPolicy } from "../src/shared/processing-policy.js";
import {
  conversionInputSchema,
  conversionOutputSchema,
} from "../src/shared/publication-conversion.js";
import {
  publicationValidationInput,
  publicationValidationResult,
} from "../src/shared/publication-validation.js";

if (
  !process.env.TEST_DATABASE_URL ||
  !new URL(process.env.TEST_DATABASE_URL).pathname.includes("test")
)
  throw new Error("Actual isolated PostgreSQL required");
let test: IngestTestContext,
  originalPolicy: ModuleProcessingPolicy,
  fixtureRoot: string;
const children: ChildProcess[] = [];
beforeAll(async () => {
  test = await createIngestTestContext(
    `conversion-${randomUUID()}@test.local`,
    true,
  );
  const pipeline = test.ctx.ingest.getPipeline(),
    processItem = pipeline.process.bind(pipeline);
  vi.spyOn(pipeline, "process").mockImplementation(async (id) => {
    try {
      await processItem(id);
    } catch (error) {
      console.error("Conversion pipeline error", error);
      throw error;
    }
  });
  originalPolicy = await test.ctx.processing.getPolicy("books");
  fixtureRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "feylore-conversion-fixtures-"),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Conversion acceptance is offline");
    }),
  );
});
afterAll(async () => {
  for (const child of children)
    if (child.exitCode === null && child.signalCode === null) {
      child.send?.("stop");
      await once(child, "exit");
    }
  vi.unstubAllGlobals();
  await test.ctx.processing.updatePolicy("books", originalPolicy);
  await destroyIngestTestContext(test);
  for (const directory of [fixtureRoot, test.ingestRoot, test.libraryRoot])
    await fs.rm(directory, { recursive: true, force: true });
});
async function until(check: () => Promise<boolean>, timeout = 70000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(75);
  }
  throw new Error("Conversion acceptance timed out");
}
async function policy(
  patch: Partial<ModuleProcessingPolicy["conversion"]> = {},
) {
  await test.ctx.processing.updatePolicy("books", {
    automaticGrouping: false,
    conversion: {
      enabled: true,
      target: "epub-3.3",
      failurePolicy: "publish-original",
      implementations: { epub: "feylore.convert.storyteller" },
      ...patch,
    },
  });
}
async function intake(bytes: Buffer, extension = "epub") {
  const filename = `${randomUUID()}.${extension}`;
  await fs.writeFile(path.join(test.ingestRoot, filename), bytes);
  const { item } = await test.ctx.ingest.reconcileFilesystemFile({
    ingestRootId: test.ingestRootId,
    storageLocationId: test.ingestStorageId,
    relativePath: filename,
    originalFilename: filename,
    size: bytes.length,
  });
  return { id: item.id, filename, bytes };
}
async function done(id: string, derived = true) {
  await until(async () => {
    const row = await test.ctx.ingest.items.getById(id);
    if (row?.terminalState && row.terminalState !== "duplicate")
      throw new Error(`Item failed: ${row.error}`);
    if (row?.status !== "completed") return false;
    return (
      !derived ||
      (
        await test.pool.query(
          "SELECT 1 FROM ingest_items WHERE parent_item_id=$1 AND publication_state='published' AND status='completed'",
          [id],
        )
      ).rowCount === 1
    );
  });
  return (await test.ctx.ingest.items.getById(id))!;
}
async function conversion(id: string) {
  return (
    await test.pool.query(
      "SELECT checkpoint->'result' result FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='conversion' AND outcome IN ('completed','skipped') ORDER BY started_at DESC LIMIT 1",
      [id],
    )
  ).rows[0]?.result;
}
async function derived(id: string) {
  return (
    await test.pool.query(
      "SELECT i.*,f.relative_path,f.storage_location_id FROM ingest_items i JOIN files f ON f.id=i.file_id WHERE parent_item_id=$1",
      [id],
    )
  ).rows[0];
}
async function fileFor(child: {
  relative_path: string;
  storage_location_id: string;
}) {
  return test.ctx.files
    .getStorageService()
    .getAdapter(child.storage_location_id)
    .resolve(child.relative_path);
}
async function validate(file: string) {
  const workspace = await fs.mkdtemp(path.join(fixtureRoot, "check-"));
  const result = await validatePublication(
    test.ctx.ingest.capabilities,
    { file, workspace, purpose: "manual" },
    new AbortController().signal,
  );
  console.info(
    JSON.stringify({
      event: "validation.acceptance",
      outcome: result.outcome,
      durationMs: result.durationMs,
      peakRssBytes: result.peakRssBytes,
      validator: result.validator,
    }),
  );
  return result;
}

it("upgrades EPUB 2 through ten stages and attaches a validated representation with preserved resources", async () => {
  await policy();
  const input = await intake(
    await buildConversionEpub("EPUB upgrade " + randomUUID(), 2),
  );
  expect(
    (await validate(path.join(test.ingestRoot, input.filename))).valid,
  ).toBe(true);
  const original = await done(input.id),
    child = await derived(input.id),
    output = await fileFor(child);
  expect(child.work_id).toBe(original.workId);
  expect((await conversion(input.id)).validation).toMatchObject({
    outcome: "valid",
    validator: {
      id: "feylore.validate.epubcheck-standalone",
      version: "5.3.0-build3",
      engineVersion: "5.3.0",
    },
  });
  const before = await JSZip.loadAsync(input.bytes),
    after = await JSZip.loadAsync(await fs.readFile(output));
  for (const entry of ["OPS/image.png", "OPS/font.ttf", "OPS/style.css"])
    expect(await after.file(entry)!.async("nodebuffer")).toEqual(
      await before.file(entry)!.async("nodebuffer"),
    );
  expect(await after.file("OPS/ch1.xhtml")!.async("string")).toContain(
    "First chapter preserved",
  );
  expect(await after.file("OPS/ch2.xhtml")!.async("string")).toContain(
    "ch1.xhtml#text",
  );
  expect(await fs.readFile(path.join(test.ingestRoot, input.filename))).toEqual(
    input.bytes,
  );
  expect(
    (
      await test.pool.query(
        "SELECT count(*)::int count FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
        [child.id],
      )
    ).rows[0].count,
  ).toBe(10);
  expect(
    (
      await test.pool.query(
        "SELECT count(DISTINCT r.id)::int count FROM creative_work_expressions e JOIN creative_work_manifestations m ON m.expression_id=e.id JOIN representations r ON r.manifestation_id=m.id WHERE e.work_id=$1",
        [original.workId],
      )
    ).rows[0].count,
  ).toBe(2);
}, 90000);

it("converts FB2 with notes, links, image and reading order while retaining its source", async () => {
  await policy();
  const input = await intake(
    buildConversionFb2("FB2 conversion " + randomUUID()),
    "fb2",
  );
  const original = await done(input.id);
  const child = await derived(input.id);
  expect(child.work_id).toBe(original.workId);
  expect(await conversion(input.id)).toMatchObject({
    outcome: "completed",
    validation: { outcome: "valid", valid: true },
  });
  const zip = await JSZip.loadAsync(await fs.readFile(await fileFor(child)));
  const chapters = await Promise.all(
    [1, 2, 3].map((n) => zip.file(`OEBPS/chapter-${n}.xhtml`)!.async("string")),
  );
  expect(chapters[0]).toContain("First chapter preserved.");
  expect(chapters[1]).toContain("chapter-1.xhtml#first");
  expect(chapters[1]).toContain("chapter-3.xhtml#note-1");
  expect(chapters[2]).toContain("Note text preserved.");
  expect(
    await zip.file("OEBPS/assets/resource-2.png")!.async("nodebuffer"),
  ).toEqual(conversionPng);
  expect(await zip.file("OEBPS/nav.xhtml")!.async("string")).toContain(
    "chapter-3.xhtml",
  );
  expect(await fs.readFile(path.join(test.ingestRoot, input.filename))).toEqual(
    input.bytes,
  );
}, 90000);

it.each([
  ["mobi", "alice-gutenberg.mobi"],
  ["azw", "alice-gutenberg.mobi"],
  ["azw3", "alice-gutenberg.azw3"],
] as const)(
  "converts ordinary DRM-free %s content with navigation and source retention",
  async (format, fixture) => {
    await policy();
    const bytes = await fs.readFile(
      path.resolve("tests/fixtures/conversion", fixture),
    );
    const input = await intake(bytes, format);
    const original = await done(input.id);
    const child = await derived(input.id);
    expect(child.work_id).toBe(original.workId);
    expect(await conversion(input.id)).toMatchObject({
      outcome: "completed",
      validation: { outcome: "valid", valid: true },
    });
    const zip = await JSZip.loadAsync(await fs.readFile(await fileFor(child)));
    const chapters = Object.keys(zip.files).filter((name) =>
      /^OEBPS\/chapter-\d+\.xhtml$/.test(name),
    );
    expect(chapters.length).toBeGreaterThanOrEqual(19);
    const text = (
      await Promise.all(chapters.map((name) => zip.file(name)!.async("string")))
    ).join(" ");
    expect(text).toContain("Down the Rabbit-Hole");
    expect(text).toContain("Alice’s Adventures in Wonderland");
    expect(text).not.toMatch(/blob:nodedata:|kindle:pos:|filepos:/);
    const nav = await zip.file("OEBPS/nav.xhtml")!.async("string");
    expect(nav).toContain("chapter-5.xhtml#");
    expect(
      await fs.readFile(path.join(test.ingestRoot, input.filename)),
    ).toEqual(bytes);
  },
  120000,
);

it("skips already-compliant EPUB 3 and preserves existing Media Overlays when conversion is selected", async () => {
  await policy();
  const source = await buildConversionEpub("Compliant " + randomUUID(), 3),
    input = await intake(source);
  await done(input.id, false);
  expect(await conversion(input.id)).toMatchObject({
    outcome: "skipped",
    reason: "already_compliant",
  });
  expect(
    (
      await test.pool.query(
        "SELECT id FROM ingest_items WHERE parent_item_id=$1",
        [input.id],
      )
    ).rowCount,
  ).toBe(0);
  await policy({ skipCompliant: false });
  const overlay = await intake(
    await buildConversionEpub("Overlay " + randomUUID(), 3, true),
  );
  await done(overlay.id);
  const child = await derived(overlay.id),
    before = await JSZip.loadAsync(overlay.bytes),
    after = await JSZip.loadAsync(await fs.readFile(await fileFor(child)));
  expect((await validate(await fileFor(child))).valid).toBe(true);
  for (const name of ["OPS/overlay.smil", "OPS/audio.mp3"])
    expect(await after.file(name)!.async("nodebuffer")).toEqual(
      await before.file(name)!.async("nodebuffer"),
    );
}, 120000);

it("reports invalid publications and missing resources without accepting unvalidated output", async () => {
  const file = path.join(fixtureRoot, "missing.epub"),
    zip = await JSZip.loadAsync(
      await buildConversionEpub("Missing resources", 3),
    );
  zip.remove("OPS/ch2.xhtml");
  await fs.writeFile(file, await zip.generateAsync({ type: "nodebuffer" }));
  const result = await validate(file);
  expect(result.outcome).toBe("invalid");
  expect(result.summary.errors + result.summary.fatals).toBeGreaterThan(0);
  await fs.writeFile(file, Buffer.from("Not an EPUB"));
  expect((await validate(file)).valid).toBe(false);
}, 60000);

it("publishes a usable original on optional failure and routes required failure to review", async () => {
  const registry = test.ctx.ingest.capabilities;
  registry.register({
    descriptor: {
      pluginId: "test.failing-converter",
      id: "test.failing.converter",
      implementationVersion: "1.0.0",
      contractVersion: 1,
      configurationVersion: 1,
      stage: "conversion",
      operation: "publication-convert",
      modules: ["books"],
      formats: ["epub"],
      targets: ["epub-3.3"],
      positions: ["primary"],
      dependencies: [],
      incompatibilities: [],
      permissions: [],
      resource: "publication-conversion",
      cancellation: "cooperative",
      configuration: {},
      available: true,
    },
    input: conversionInputSchema,
    output: conversionOutputSchema,
    configuration: z.object({}).strict(),
    async execute() {
      throw new Error("simulated_converter_failure");
    },
  });
  registry.register({
    descriptor: {
      pluginId: "test.failing-validator",
      id: "test.failing.validator",
      implementationVersion: "1.0.0",
      contractVersion: 1,
      configurationVersion: 1,
      stage: "conversion",
      operation: "publication-conformance",
      modules: ["books"],
      formats: ["epub"],
      targets: ["epub-3.3"],
      positions: ["primary"],
      dependencies: [],
      incompatibilities: [],
      permissions: [],
      resource: "publication-conversion",
      cancellation: "cooperative",
      configuration: {},
      available: true,
    },
    input: publicationValidationInput,
    output: publicationValidationResult,
    configuration: z.object({}).strict(),
    async execute() {
      throw new Error("simulated_validator_failure");
    },
  });
  await policy({ implementations: { epub: "test.failing.converter" } });
  const input = await intake(
    await buildConversionEpub("Fallback " + randomUUID(), 2),
  );
  await done(input.id, false);
  expect(await conversion(input.id)).toMatchObject({ outcome: "fallback" });
  expect(
    (
      await new IngestionReportingService(test.ctx.db).items(test.userId, {
        itemId: input.id,
      })
    ).items[0]?.outcome,
  ).toBe("partial");
  expect(await fs.readFile(path.join(test.ingestRoot, input.filename))).toEqual(
    input.bytes,
  );
  await policy({
    failurePolicy: "review",
    validator: { implementation: "test.failing.validator" },
  });
  const required = await intake(
    await buildConversionEpub("Required " + randomUUID(), 2),
  );
  await until(
    async () =>
      (await test.ctx.ingest.items.getById(required.id))?.terminalState ===
      "needs_attention",
  );
  expect(
    (
      await new IngestionReportingService(test.ctx.db).items(test.userId, {
        itemId: required.id,
      })
    ).items[0]?.outcome,
  ).toBe("needs_attention");
  expect(
    (await test.ctx.ingest.items.getById(required.id))?.publicationState,
  ).toBe("unpublished");
  expect(
    await fs.readFile(path.join(test.ingestRoot, required.filename)),
  ).toEqual(required.bytes);
}, 90000);

it("cancels and times out bounded validation explicitly", async () => {
  const workspace = await fs.mkdtemp(path.join(fixtureRoot, "cancel-")),
    file = path.join(workspace, "input.epub");
  await fs.writeFile(file, await buildConversionEpub("Cancelled", 3));
  const signal = new AbortController();
  const pending = validatePublication(
    test.ctx.ingest.capabilities,
    { file, workspace, purpose: "manual" },
    signal.signal,
  );
  setTimeout(() => signal.abort(), 100);
  await expect(pending).rejects.toThrow(/cancelled/);
  const timeout = await validatePublication(
    test.ctx.ingest.capabilities,
    { file, workspace, purpose: "manual" },
    new AbortController().signal,
    { configuration: { timeoutMs: 100 } },
  );
  expect(timeout).toMatchObject({
    outcome: "failed",
    valid: false,
    reason: "validation_time_limit",
  });
}, 60000);

it("protects a read-only hash-disabled source and publishes only into its authorized derivative destination", async () => {
  await policy({ allowExternalDerivatives: true });
  await test.pool.query(
    "UPDATE storage_locations SET kind='read_only',hash_enabled=false WHERE id=$1",
    [test.ingestStorageId],
  );
  await test.pool.query(
    "UPDATE libraries SET storage_location_id=$2,organization_policy=$3 WHERE id=$1",
    [
      test.libraryId,
      test.ingestStorageId,
      { mode: "in_place", derivativeStorageLocationId: test.libraryStorageId },
    ],
  );
  try {
    const input = await intake(
      await buildConversionEpub("External " + randomUUID(), 2),
    );
    await fs.chmod(path.join(test.ingestRoot, input.filename), 0o444);
    const original = await done(input.id),
      child = await derived(input.id);
    expect(original.policySnapshot).toMatchObject({
      storageMode: "reference",
      hashEnabled: false,
      retirement: "preserve",
    });
    expect(child.storage_location_id).toBe(test.libraryStorageId);
    expect(
      await fs.readFile(path.join(test.ingestRoot, input.filename)),
    ).toEqual(input.bytes);
    await until(
      async () =>
        !!(
          await test.pool.query(
            "SELECT 1 FROM ingestion_transfer_intents WHERE item_id=$1 AND cleanup_state='completed'",
            [input.id],
          )
        ).rowCount,
    );
    await fs.chmod(path.join(test.ingestRoot, input.filename), 0o644);
  } finally {
    await test.pool.query(
      "UPDATE storage_locations SET kind='managed',hash_enabled=true WHERE id=$1",
      [test.ingestStorageId],
    );
    await test.pool.query(
      "UPDATE libraries SET storage_location_id=$2,organization_policy=$3 WHERE id=$1",
      [test.libraryId, test.libraryStorageId, { mode: "managed" }],
    );
  }
}, 90000);

it("recovers a killed conversion owner, reuses its verified output and reserves ingestion capacity", async () => {
  await policy();
  await test.ctx.jobs.stop();
  async function worker(hold: boolean) {
    const child = fork(path.resolve("tests/helpers/conversion-worker.ts"), [], {
      execArgv: ["--import", "tsx"],
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: { ...process.env, HOLD_CONVERSION: String(hold) },
    });
    children.push(child);
    const events: {
      event: string;
      itemId?: string;
      runId?: string;
      executionId?: string;
    }[] = [];
    child.on("message", (message) =>
      events.push(message as (typeof events)[number]),
    );
    await until(async () => events.some((event) => event.event === "ready"));
    return { child, events };
  }
  const first = await worker(true),
    input = await intake(
      await buildConversionEpub("Recovered " + randomUUID(), 2),
    );
  await until(async () =>
    first.events.some((event) => event.event === "converted-artifact"),
  );
  const held = first.events.find(
    (event) => event.event === "converted-artifact",
  )!;
  const second = await intake(
    await buildConversionEpub("Waiting heavy " + randomUUID(), 2),
  );
  const replacement = await worker(false);
  await until(
    async () =>
      !!(
        await test.pool.query(
          "SELECT 1 FROM job_runs WHERE correlation_id=$1 AND type='ingest.convert' AND status='queued' AND boss_job_id IS NULL",
          [second.id],
        )
      ).rowCount,
  );
  await policy({ enabled: false, target: null });
  const light = await intake(
    await buildConversionEpub("Lightweight " + randomUUID(), 3),
  );
  await done(light.id, false);
  expect(
    (await test.ctx.ingest.items.getById(input.id))?.publicationState,
  ).toBe("unpublished");
  const before = (
    await test.pool.query(
      "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'conversion:output:%' AND lifecycle='verified'",
      [input.id],
    )
  ).rows[0].id;
  first.child.kill();
  await once(first.child, "exit");
  await test.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [held.runId],
  );
  await done(input.id);
  await done(second.id);
  expect((await conversion(input.id)).artifactId).toBe(before);
  expect(
    (
      await test.pool.query(
        "SELECT count(*)::int count FROM ingest_items WHERE parent_item_id=$1",
        [input.id],
      )
    ).rows[0].count,
  ).toBe(1);
  await expect(
    executionScope.run(
      {
        runId: held.runId!,
        attemptId: held.executionId!,
        correlationId: input.id,
        controller: new AbortController(),
      },
      () =>
        test.ctx.db.$client.query(
          "UPDATE ingest_items SET error='stale' WHERE id=$1",
          [input.id],
        ),
    ),
  ).rejects.toThrow(/ownership lost/i);
  expect(await fs.readFile(path.join(test.ingestRoot, input.filename))).toEqual(
    input.bytes,
  );
  replacement.child.send("stop");
  await once(replacement.child, "exit");
}, 180000);
