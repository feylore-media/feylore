import { afterAll, beforeAll, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import {
  STORAGE_POLICY_PRESETS,
  ingestionStoragePolicySchema,
} from "../src/shared/storage-policy.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { StorageAdapter } from "../src/server/modules/storage/adapter.js";
import { buildConversionEpub } from "./fixtures/conversion/build-publication.js";
import type { IngestionStoragePolicy } from "../src/shared/storage-policy.js";
import type { ModuleProcessingPolicy } from "../src/shared/processing-policy.js";

let test: IngestTestContext, original: ModuleProcessingPolicy;
async function until(check: () => Promise<boolean>) {
  for (let i = 0; i < 500; i++) {
    if (await check()) return;
    await delay(100);
  }
  const [items, runs] = await Promise.all([
    test.pool.query(
      "SELECT id,status,execution_state,terminal_state,error FROM ingest_items ORDER BY created_at DESC LIMIT 5",
    ),
    test.pool.query(
      "SELECT type,status,outcome,error FROM job_runs ORDER BY created_at DESC LIMIT 8",
    ),
  ]);
  throw new Error(
    `Storage workflow timed out: ${JSON.stringify({ items: items.rows, runs: runs.rows })}`,
  );
}
beforeAll(async () => {
  test = await createIngestTestContext(
    `storage-policy-${randomUUID()}@test.local`,
    true,
  );
  original = await test.ctx.processing.getPolicy("books");
  const pipeline = test.ctx.ingest.getPipeline(),
    run = pipeline.process.bind(pipeline);
  const reprocess = pipeline.reprocess.bind(pipeline);
  vi.spyOn(pipeline, "reprocess").mockImplementation(async (raw) => {
    try {
      return await reprocess(raw);
    } catch (e) {
      console.error("Reprocessing failed", e);
      throw e;
    }
  });
  vi.spyOn(pipeline, "process").mockImplementation(async (id) => {
    try {
      await run(id);
    } catch (e) {
      console.error(e);
      throw e;
    }
  });
});
afterAll(async () => {
  if (!test) return;
  await test.ctx.processing.updatePolicy("books", original);
  await destroyIngestTestContext(test);
  for (const root of [test.ingestRoot, test.libraryRoot])
    await fs.rm(root, { recursive: true, force: true });
});
async function intake(
  storage: IngestionStoragePolicy,
  extension = "epub",
  occupied?: Buffer,
  content?: Buffer,
) {
  await test.ctx.processing.updatePolicy("books", {
    automaticGrouping: false,
    conversion: { enabled: false, target: null },
    storage,
    fileOperations: { organizeIntoLibrary: false, renameFiles: false },
  });
  const filename = randomUUID() + "." + extension;
  const bytes =
    content ??
    (extension === "pdf"
      ? Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF")
      : await buildMinimalEpub({ title: "Storage " + randomUUID() }));
  await fs.writeFile(path.join(test.ingestRoot, filename), bytes);
  if (occupied) {
    await test.ctx.files.loadStorageLocations();
    await test.ctx.files
      .getStorageService()
      .getAdapter(storage.destinationStorageLocationId ?? test.libraryStorageId)
      .write(filename, occupied);
  }
  const { item } = await test.ctx.ingest.reconcileFilesystemFile({
    ingestRootId: test.ingestRootId,
    storageLocationId: test.ingestStorageId,
    relativePath: filename,
    originalFilename: filename,
    size: bytes.length,
  });
  return { id: item.id, filename, bytes };
}
async function published(id: string) {
  await until(async () => {
    const item = await test.ctx.ingest.items.getById(id);
    if (item?.terminalState && item.terminalState !== "duplicate")
      throw new Error(item.error ?? item.terminalState);
    return item?.status === "completed";
  });
  await until(
    async () =>
      !!(
        await test.pool.query(
          "SELECT 1 FROM job_runs WHERE operation_key=$1 AND status='completed'",
          ["cleanup:" + id],
        )
      ).rowCount,
  );
  return (await test.ctx.ingest.items.getById(id))!;
}
it("copies to an assigned destination with a snapshotted policy and a provisional preview", async () => {
  const alternate = randomUUID(),
    root = path.join(test.libraryRoot, "alternate");
  await fs.mkdir(root);
  await test.pool.query(
    "INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Alternate destination',$2)",
    [alternate, root],
  );
  await test.pool.query(
    "INSERT INTO library_storage_locations(library_id,storage_location_id) VALUES($1,$2)",
    [test.libraryId, alternate],
  );
  const input = await intake(
    {
      operation: "copy",
      destinationStorageLocationId: alternate,
      retention: { mode: "preserve" },
    },
    "epub",
    Buffer.from("Existing unrelated content"),
  );
  const item = await published(input.id),
    file = await test.ctx.files.getFile(item.fileId!);
  expect(await fs.readFile(path.join(test.ingestRoot, input.filename))).toEqual(
    input.bytes,
  );
  expect(file.storageLocationId).toBe(alternate);
  expect(file.relativePath).not.toBe(input.filename);
  expect(await fs.readFile(path.join(root, input.filename), "utf8")).toBe(
    "Existing unrelated content",
  );
  expect(await fs.readFile(path.join(root, file.relativePath))).toEqual(
    input.bytes,
  );
  expect(item.policySnapshot?.sourceRetention).toEqual({ mode: "preserve" });
  const preview = await test.app.inject({
    method: "POST",
    url: "/api/v1/processing/destination-preview",
    headers: { cookie: test.cookie },
    payload: {
      moduleId: "books",
      libraryId: test.libraryId,
      filename: input.filename,
      mountId: test.ingestStorageId,
    },
  });
  expect(preview.statusCode, preview.body).toBe(200);
  expect(preview.json().data).toMatchObject({
    eligible: true,
    collision: true,
    provisional: true,
    operation: "copy",
  });
});
it("retires a non-EPUB original only after verified managed publication", async () => {
  const input = await intake(
    { operation: "move", retention: { mode: "retire" } },
    "pdf",
  );
  const item = await published(input.id),
    file = await test.ctx.files.getFile(item.fileId!);
  expect(
    await fs.readFile(path.join(test.libraryRoot, file.relativePath)),
  ).toEqual(input.bytes);
  await expect(
    fs.stat(path.join(test.ingestRoot, input.filename)),
  ).rejects.toMatchObject({ code: "ENOENT" });
});
it("archives originals with verified evidence while preserving the original source", async () => {
  const input = await intake({
    operation: "copy",
    retention: { mode: "archive" },
  });
  await published(input.id);
  const archive = (
    await test.pool.query(
      "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='source-archive'",
      [input.id],
    )
  ).rows[0];
  expect(archive.lifecycle).toBe("retained");
  const tar = gunzipSync(
    await fs.readFile(path.join(test.libraryRoot, archive.relative_path)),
  );
  expect(tar.subarray(512, 512 + input.bytes.length)).toEqual(input.bytes);
  expect(await fs.readFile(path.join(test.ingestRoot, input.filename))).toEqual(
    input.bytes,
  );
});
it("persists a delayed retention deadline without retiring the original early", async () => {
  const input = await intake({
    operation: "copy",
    retention: { mode: "period", days: 7 },
  });
  await published(input.id);
  const job = (
    await test.pool.query("SELECT * FROM job_runs WHERE operation_key=$1", [
      "retention:" + input.id,
    ])
  ).rows[0];
  expect(new Date(job.eligible_at).getTime()).toBeGreaterThan(
    Date.now() + 6 * 86400000,
  );
  expect(await fs.readFile(path.join(test.ingestRoot, input.filename))).toEqual(
    input.bytes,
  );
  await test.pool.query(
    "UPDATE ingestion_transfer_intents SET evidence=jsonb_set(evidence,'{retireAt}',to_jsonb((now()-interval '1 second')::text)) WHERE item_id=$1",
    [input.id],
  );
  await test.pool.query("UPDATE job_runs SET eligible_at=now() WHERE id=$1", [
    job.id,
  ]);
  await until(
    async () => (await test.ctx.jobs.getJob(job.id))?.status === "completed",
  );
  await expect(
    fs.stat(path.join(test.ingestRoot, input.filename)),
  ).rejects.toMatchObject({ code: "ENOENT" });
});
it("requires hardlink opt-in and detaches subsequent writes from the original inode", async () => {
  const sourceAdapter = test.ctx.files
    .getStorageService()
    .getAdapter(test.ingestStorageId);
  await expect(
    new StorageAdapter({
      id: randomUUID(),
      name: "No hardlinks",
      kind: "managed",
      rootPath: test.libraryRoot,
    }).linkFrom(sourceAdapter, "unused", "unused"),
  ).rejects.toThrow();
  await test.pool.query(
    "UPDATE storage_locations SET operations=jsonb_set(operations,'{hardlink}','true') WHERE id=ANY($1::uuid[])",
    [[test.ingestStorageId, test.libraryStorageId]],
  );
  const input = await intake({
    operation: "hardlink",
    retention: { mode: "preserve" },
  });
  const item = await published(input.id),
    file = await test.ctx.files.getFile(item.fileId!);
  const source = path.join(test.ingestRoot, input.filename),
    destination = path.join(test.libraryRoot, file.relativePath);
  expect((await fs.stat(source)).ino).toBe((await fs.stat(destination)).ino);
  await test.ctx.files
    .getStorageService()
    .getAdapter(file.storageLocationId)
    .write(file.relativePath, Buffer.from("replacement"));
  expect(await fs.readFile(source)).toEqual(input.bytes);
  expect((await fs.stat(source)).ino).not.toBe(
    (await fs.stat(destination)).ino,
  );
});
it("reprocesses organization using verified checkpoints and preserves canonical identity", async () => {
  const input = await intake({
      operation: "copy",
      retention: { mode: "preserve" },
    }),
    parent = await published(input.id);
  await test.pool.query(
    "UPDATE books SET title='Current protected title' WHERE id=$1",
    [parent.workId],
  );
  const response = await test.app.inject({
    method: "POST",
    url: `/api/v1/ingest/items/${input.id}/reprocess`,
    headers: { cookie: test.cookie },
    payload: {
      operation: "organization",
      override: {
        titleTemplate: "{Title}",
        pathTemplate: "Reorganized",
        fileOperations: { organizeIntoLibrary: true, renameFiles: true },
      },
    },
  });
  expect(response.statusCode, response.body).toBe(202);
  let child: { id: string } | undefined;
  await until(async () => {
    const job = (
      await test.pool.query("SELECT status FROM job_runs WHERE id=$1", [
        response.json().data.runId,
      ])
    ).rows[0];
    if (job?.status === "failed") throw new Error("Reprocessing job failed");
    child = (
      await test.pool.query(
        "SELECT id FROM ingest_items WHERE parent_item_id=$1",
        [input.id],
      )
    ).rows[0];
    return !!child;
  });
  const result = await published(child!.id);
  expect(result.workId).toBe(parent.workId);
  expect(result.fileId).not.toBe(parent.fileId);
  expect(
    (
      await test.pool.query("SELECT title FROM books WHERE id=$1", [
        parent.workId,
      ])
    ).rows[0].title,
  ).toBe("Current protected title");
  const stages = (
    await test.pool.query(
      "SELECT stage FROM ingestion_stage_attempts WHERE item_id=$1",
      [child!.id],
    )
  ).rows.map((row) => row.stage);
  expect(new Set(stages)).toEqual(
    new Set(["organization", "storage", "publication"]),
  );
  expect((await test.ctx.files.getFile(result.fileId!)).relativePath).toMatch(
    /^Reorganized\/Current protected title/,
  );
  expect(await fs.readFile(path.join(test.ingestRoot, input.filename))).toEqual(
    input.bytes,
  );
  const repeat = await test.app.inject({
    method: "POST",
    url: `/api/v1/ingest/items/${input.id}/reprocess`,
    headers: { cookie: test.cookie },
    payload: {
      operation: "organization",
      override: {
        titleTemplate: "{Title}",
        pathTemplate: "Reorganized",
        fileOperations: { organizeIntoLibrary: true, renameFiles: true },
      },
    },
  });
  expect(repeat.statusCode, repeat.body).toBe(202);
  await until(
    async () =>
      (await test.ctx.jobs.getJob(repeat.json().data.runId))?.status ===
      "completed",
  );
  expect(
    (
      await test.pool.query(
        "SELECT count(*)::int n FROM ingest_items WHERE parent_item_id=$1",
        [input.id],
      )
    ).rows[0].n,
  ).toBe(1);
  const anonymous = await test.app.inject({
    method: "POST",
    url: `/api/v1/ingest/items/${input.id}/reprocess`,
    payload: { operation: "storage" },
  });
  expect(anonymous.statusCode).toBe(401);
});
it("converts a published source without replaying its unrelated stages", async () => {
  await test.ctx.processing.updatePolicy("books", {
    automaticGrouping: false,
    conversion: { enabled: false, target: null },
    storage: { operation: "copy", retention: { mode: "preserve" } },
  });
  const bytes = await buildConversionEpub("Reprocessing " + randomUUID(), 2);
  const filename = randomUUID() + ".epub";
  await fs.writeFile(path.join(test.ingestRoot, filename), bytes);
  const { item } = await test.ctx.ingest.reconcileFilesystemFile({
    ingestRootId: test.ingestRootId,
    storageLocationId: test.ingestStorageId,
    relativePath: filename,
    originalFilename: filename,
    size: bytes.length,
  });
  const parent = await published(item.id);
  const before = (
    await test.pool.query(
      "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=$1 AND stage<>'conversion'",
      [item.id],
    )
  ).rows[0].n;
  const response = await test.app.inject({
    method: "POST",
    url: `/api/v1/ingest/items/${item.id}/reprocess`,
    headers: { cookie: test.cookie },
    payload: {
      operation: "conversion",
      override: {
        conversion: {
          enabled: true,
          target: "epub-3.3",
          implementations: { epub: "feylore.convert.storyteller" },
          failurePolicy: "review",
        },
      },
    },
  });
  expect(response.statusCode, response.body).toBe(202);
  let child: { id: string } | undefined;
  await until(async () => {
    child = (
      await test.pool.query(
        "SELECT id FROM ingest_items WHERE parent_item_id=$1",
        [item.id],
      )
    ).rows[0];
    return !!child;
  });
  expect((await published(child!.id)).workId).toBe(parent.workId);
  expect(
    (
      await test.pool.query(
        "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=$1 AND stage<>'conversion'",
        [item.id],
      )
    ).rows[0].n,
  ).toBe(before);
});
// This case waits for multiple worker jobs. Allow the 50s polling window
// and the cleanup that restores the mount for subsequent tests.
it("preserves hash-disabled external identities, metadata and history across reassociation and missing observations", async () => {
  await test.pool.query(
    "UPDATE storage_locations SET kind='external',hash_enabled=false WHERE id=$1",
    [test.ingestStorageId],
  );
  await test.pool.query(
    "UPDATE libraries SET storage_location_id=$2,organization_policy=jsonb_set(coalesce(organization_policy,'{}'::jsonb),'{derivativeStorageLocationId}',to_jsonb($3::text)) WHERE id=$1",
    [test.libraryId, test.ingestStorageId, test.libraryStorageId],
  );
  try {
    const input = await intake(
        {
          operation: "reference",
          retention: { mode: "preserve" },
        },
        "epub",
        undefined,
        await buildConversionEpub("External reprocessing " + randomUUID(), 2),
      ),
      parent = await published(input.id);
    for (const [operation, reason] of [
      ["conversion", "policy_disabled"],
      ["organization", "reference_preserved"],
    ] as const) {
      const response = await test.app.inject({
        method: "POST",
        url: `/api/v1/ingest/items/${input.id}/reprocess`,
        headers: { cookie: test.cookie },
        payload: { operation },
      });
      expect(response.statusCode, response.body).toBe(202);
      await until(
        async () =>
          (await test.ctx.jobs.getJob(response.json().data.runId))?.status ===
          "completed",
      );
      expect(
        (
          await test.pool.query(
            "SELECT checkpoint->'result'->>'reason' reason FROM ingestion_stage_attempts WHERE item_id=$1 AND stage=$2 AND outcome='skipped' ORDER BY started_at DESC LIMIT 1",
            [input.id, operation],
          )
        ).rows[0].reason,
      ).toBe(reason);
    }
    const converted = await test.app.inject({
      method: "POST",
      url: `/api/v1/ingest/items/${input.id}/reprocess`,
      headers: { cookie: test.cookie },
      payload: {
        operation: "conversion",
        override: {
          conversion: {
            enabled: true,
            target: "epub-3.3",
            allowExternalDerivatives: true,
            implementations: { epub: "feylore.convert.storyteller" },
            failurePolicy: "review",
          },
        },
      },
    });
    expect(converted.statusCode, converted.body).toBe(202);
    let derivative: { id: string } | undefined;
    await until(async () => {
      derivative = (
        await test.pool.query(
          "SELECT id FROM ingest_items WHERE parent_item_id=$1",
          [input.id],
        )
      ).rows[0];
      return !!derivative;
    });
    const managed = await published(derivative!.id);
    expect(managed.workId).toBe(parent.workId);
    expect(
      (await test.ctx.files.getFile(managed.fileId!)).storageLocationId,
    ).toBe(test.libraryStorageId);
    expect(
      await fs.readFile(path.join(test.ingestRoot, input.filename)),
    ).toEqual(input.bytes);
    const originalFile = await test.ctx.files.getFile(parent.fileId!);
    expect(originalFile.checksum).toBeNull();
    const representation = (
      await test.pool.query(
        "SELECT representation_id FROM representation_files WHERE file_id=$1",
        [parent.fileId],
      )
    ).rows[0].representation_id;
    await test.pool.query(
      "INSERT INTO reading_progress(id,user_id,representation_id,work_type,work_id,locator_json) VALUES(gen_random_uuid(),$1,$2,'book',$3,$4)",
      [test.userId, representation, parent.workId, { progression: 0.6 }],
    );
    await test.pool.query(
      "UPDATE books SET title='Protected library title' WHERE id=$1",
      [parent.workId],
    );
    const renamed = randomUUID() + ".epub";
    await fs.rename(
      path.join(test.ingestRoot, input.filename),
      path.join(test.ingestRoot, renamed),
    );
    const { item } = await test.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: test.ingestRootId,
      storageLocationId: test.ingestStorageId,
      relativePath: renamed,
      originalFilename: renamed,
      size: input.bytes.length,
    });
    const moved = await published(item.id);
    expect(moved.terminalState).toBe("duplicate");
    expect(moved.fileId).toBe(parent.fileId);
    expect(moved.workId).toBe(parent.workId);
    await fs.unlink(path.join(test.ingestRoot, renamed));
    expect(
      (await test.ctx.files.reconcileExternalPage(test.ingestStorageId))
        .missing,
    ).toContain(parent.fileId);
    expect(
      (
        await test.pool.query("SELECT title FROM books WHERE id=$1", [
          parent.workId,
        ])
      ).rows[0].title,
    ).toBe("Protected library title");
    expect(
      (
        await test.pool.query(
          "SELECT locator_json FROM reading_progress WHERE representation_id=$1 AND user_id=$2",
          [representation, test.userId],
        )
      ).rows[0].locator_json,
    ).toEqual({ progression: 0.6 });
  } finally {
    await test.pool.query(
      "UPDATE storage_locations SET kind='managed',hash_enabled=true WHERE id=$1",
      [test.ingestStorageId],
    );
    await test.pool.query(
      "UPDATE libraries SET storage_location_id=$2 WHERE id=$1",
      [test.libraryId, test.libraryStorageId],
    );
  }
}, 60_000);
it("uses the shared presets through versioned named profiles and rejects unsafe combinations", async () => {
  const prior = await test.ctx.processing.getProfiles();
  try {
    for (const preset of STORAGE_POLICY_PRESETS) {
      const current = await test.ctx.processing.getProfiles();
      const profile = {
        id: "storage-" + preset.id,
        version: 1,
        name: "Storage " + preset.id,
        enabled: true,
        priority: 10000,
        formats: ["pdf"],
        modules: ["books"],
        mountIds: [test.ingestStorageId],
        overrides: { storage: preset.policy },
      };
      await test.ctx.processing.putProfiles({
        ...current,
        profiles: [profile],
      });
      const effective = await test.ctx.processing.resolveEffectivePolicy(
        "books",
        "pdf",
        test.ingestStorageId,
      );
      expect(effective.policy.storage).toEqual(preset.policy);
      expect(effective.profile).toEqual({ id: profile.id, version: 1 });
      expect(
        (
          await test.ctx.processing.resolveEffectivePolicy(
            "books",
            "epub",
            test.ingestStorageId,
          )
        ).profile,
      ).toBeNull();
    }
    expect(
      ingestionStoragePolicySchema.safeParse({
        operation: "reference",
        retention: { mode: "retire" },
      }).success,
    ).toBe(false);
    expect(
      ingestionStoragePolicySchema.safeParse({
        operation: "move",
        retention: { mode: "preserve" },
      }).success,
    ).toBe(false);
    expect(
      ingestionStoragePolicySchema.safeParse({
        operation: "copy",
        retention: { mode: "period" },
      }).success,
    ).toBe(false);
    const preview = await test.app.inject({
      method: "POST",
      url: "/api/v1/processing/destination-preview",
      headers: { cookie: test.cookie },
      payload: {
        moduleId: "books",
        libraryId: test.libraryId,
        filename: "movie.mp4",
      },
    });
    expect(preview.statusCode).toBe(422);
  } finally {
    const current = await test.ctx.processing.getProfiles();
    await test.ctx.processing.putProfiles({
      ...prior,
      revision: current.revision,
    });
  }
});
it("enforces mount operation controls through administration and storage adapters", async () => {
  const patch = async (operations: Record<string, boolean>) =>
    test.app.inject({
      method: "PATCH",
      url: `/api/v1/storage/locations/${test.libraryStorageId}`,
      headers: { cookie: test.cookie },
      payload: { operations },
    });
  const original = (
    await test.pool.query(
      "SELECT operations FROM storage_locations WHERE id=$1",
      [test.libraryStorageId],
    )
  ).rows[0].operations;
  try {
    const response = await patch({
      write: false,
      move: false,
      delete: false,
      hardlink: false,
    });
    expect(response.statusCode, response.body).toBe(200);
    await test.ctx.files.loadStorageLocations();
    expect(() =>
      test.ctx.files
        .getStorageService()
        .getAdapter(test.libraryStorageId)
        .assertWritable(),
    ).toThrow();
    const preview = await test.app.inject({
      method: "POST",
      url: "/api/v1/processing/destination-preview",
      headers: { cookie: test.cookie },
      payload: {
        moduleId: "books",
        libraryId: test.libraryId,
        filename: "restricted.epub",
        override: {
          storage: { operation: "copy", retention: { mode: "preserve" } },
        },
      },
    });
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json().data).toMatchObject({
      eligible: false,
      restrictions: ["destination_write_disabled"],
    });
    expect(
      (
        await patch({
          write: true,
          move: false,
          delete: false,
          hardlink: false,
        })
      ).statusCode,
    ).toBe(200);
    await test.ctx.files.loadStorageLocations();
    const adapter = test.ctx.files
      .getStorageService()
      .getAdapter(test.libraryStorageId);
    await expect(adapter.move("missing", "target")).rejects.toThrow();
    await expect(adapter.delete("missing")).rejects.toThrow();
  } finally {
    expect((await patch(original)).statusCode).toBe(200);
  }
});
