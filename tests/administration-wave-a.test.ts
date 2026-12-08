import { beforeAll, afterAll, it, expect, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { createDefaultPolicy } from "../src/shared/processing-policy.js";
import { processingPolicyToken } from "../src/server/modules/processing/policy-service.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { setTimeout as delay } from "node:timers/promises";
let test: IngestTestContext;
const roots: string[] = [];
beforeAll(async () => {
  test = await createIngestTestContext(
    "wave-a-" + randomUUID() + "@test.local",
    true,
  );
});
afterAll(async () => {
  if (test) {
    await destroyIngestTestContext(test);
    await fs.rm(test.ingestRoot, { recursive: true, force: true });
    await fs.rm(test.libraryRoot, { recursive: true, force: true });
  }
  for (const root of roots) await fs.rm(root, { recursive: true, force: true });
});
async function request(
  url: string,
  method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE" = "GET",
  payload?: unknown,
) {
  return test.app.inject({
    method,
    url: "/api/v1" + url,
    headers: { cookie: test.cookie, "content-type": "application/json" },
    ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
  });
}
it("preserves general settings, detects concurrent edits and retains Appearance and user themes", async () => {
  const current = (await request("/admin/system/configuration")).json();
  const before = (await request("/admin/system/appearance")).json().data;
  const saved = await request("/admin/system/configuration", "PATCH", {
    ...current.data,
    displayName: "Administration fixture",
    expectedToken: current.token,
  });
  expect(saved.statusCode).toBe(200);
  expect(
    (
      await request("/admin/system/configuration", "PATCH", {
        ...current.data,
        expectedToken: current.token,
      })
    ).statusCode,
  ).toBe(409);
  expect((await request("/admin/system/appearance")).json().data).toEqual(
    before,
  );
  expect(
    (await request("/admin/system/configuration")).json().data.displayName,
  ).toBe("Administration fixture");
});
it("previews module disablement, rejects stale impact and never deletes canonical records", async () => {
  const book = await test.ctx.books.createBook({
    title: "Disablement preservation",
  });
  const modules = (await request("/admin/system/modules")).json().data;
  const enabled = modules
    .filter((m: { enabled: boolean }) => m.enabled)
    .map((m: { id: string }) => m.id);
  const without = enabled.filter((id: string) => id !== "books");
  const impact = (
    await request("/admin/system/modules/preview", "POST", { enabled: without })
  ).json().data;
  expect(impact.disabled).toContain("books");
  expect(
    (
      await request("/admin/system/modules", "PATCH", {
        enabled: without,
        token: impact.token,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await request("/admin/system/modules", "PATCH", {
        enabled: without,
        token: impact.token,
      })
    ).statusCode,
  ).toBe(409);
  expect((await test.ctx.books.getBook(book)).title).toBe(
    "Disablement preservation",
  );
  const restore = (
    await request("/admin/system/modules/preview", "POST", { enabled })
  ).json().data;
  expect(
    (
      await request("/admin/system/modules", "PATCH", {
        enabled,
        token: restore.token,
      })
    ).statusCode,
  ).toBe(200);
});
it("registers only existing nonoverlapping roots, reports availability and removes only unused registration", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-admin-mount-"));
  roots.push(root);
  await fs.writeFile(path.join(root, "original.bin"), "preserve me");
  const created = await request("/storage/locations", "POST", {
    name: "External manager fixture",
    kind: "external",
    rootPath: root,
    hashEnabled: false,
  });
  expect(created.statusCode, created.body).toBe(200);
  const id = created.json().data.id;
  const detail = (await request(`/storage/locations/${id}/detail`)).json().data;
  expect(detail.health.exists).toBe(true);
  expect(detail.capacity.free).toBeGreaterThan(0);
  expect(detail.operations).toEqual({
    write: false,
    move: false,
    delete: false,
    hardlink: false,
  });
  expect(
    (
      await request("/storage/locations", "POST", {
        name: "Overlap",
        kind: "external",
        rootPath: root,
      })
    ).statusCode,
  ).toBe(422);
  expect(
    (
      await request("/storage/locations", "POST", {
        name: "Missing",
        kind: "external",
        rootPath: path.join(root, "missing"),
      })
    ).statusCode,
  ).toBe(422);
  expect(
    (
      await request(`/storage/locations/${id}`, "PATCH", {
        revision: detail.revision,
        externalManager: "External organizer",
        processingEnabled: false,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (
      await request(`/storage/locations/${id}`, "PATCH", {
        revision: detail.revision,
        name: "Stale",
      })
    ).statusCode,
  ).toBe(409);
  const impact = (await request(`/storage/locations/${id}/impact`)).json().data;
  expect(impact.canRemove).toBe(true);
  expect(
    (
      await request(`/storage/locations/${id}`, "DELETE", {
        token: impact.token,
      })
    ).statusCode,
  ).toBe(200);
  expect(await fs.readFile(path.join(root, "original.bin"), "utf8")).toBe(
    "preserve me",
  );
  const referenced = (
    await request(`/storage/locations/${test.libraryStorageId}/impact`)
  ).json().data;
  expect(referenced.canRemove).toBe(false);
  expect(
    (
      await request(`/storage/locations/${test.libraryStorageId}`, "DELETE", {
        token: referenced.token,
      })
    ).statusCode,
  ).toBe(422);
});
it("keeps unavailable mounts distinct from empty mounts and preserves inventory data", async () => {
  const root = path.join(test.ingestRoot, "absent-mount"),
    id = randomUUID();
  await test.pool.query(
    "INSERT INTO storage_locations(id,name,root_path,kind) VALUES($1,'Unavailable fixture',$2,'external')",
    [id, root],
  );
  const detail = (await request(`/storage/locations/${id}/detail`)).json().data;
  expect(detail.health.exists).toBe(false);
  expect(detail.capacity).toBeNull();
  expect(
    (await request("/storage/locations?limit=1&q=Unavailable")).json().data,
  ).toHaveLength(1);
});
it("disables new mount processing without removing readable files or library identities", async () => {
  const id = await test.ctx.books.createBook({
    title: "Mount disable preserves identity",
  });
  const file = await test.ctx.files.storeDerivedFile({
    storageLocationId: test.libraryStorageId,
    relativePath: "artwork/admin88.bin",
    data: Buffer.from("kept bytes"),
    mediaType: "application/octet-stream",
  });
  const detail = (
    await request(`/storage/locations/${test.libraryStorageId}/detail`)
  ).json().data;
  expect(
    (
      await request(`/storage/locations/${test.libraryStorageId}`, "PATCH", {
        revision: detail.revision,
        processingEnabled: false,
      })
    ).statusCode,
  ).toBe(200);
  await expect(
    test.ctx.jobs.enqueue("library.scan", {
      storageLocationId: test.libraryStorageId,
      userId: test.userId,
    }),
  ).rejects.toThrow("mount_processing_disabled");
  expect((await test.ctx.files.getFile(file)).id).toBe(file);
  expect((await test.ctx.books.getBook(id)).title).toBe(
    "Mount disable preserves identity",
  );
  expect(
    await fs.readFile(
      path.join(test.libraryRoot, "artwork/admin88.bin"),
      "utf8",
    ),
  ).toBe("kept bytes");
  const current = (
    await request(`/storage/locations/${test.libraryStorageId}/detail`)
  ).json().data;
  await request(`/storage/locations/${test.libraryStorageId}`, "PATCH", {
    revision: current.revision,
    processingEnabled: true,
  });
});
it("uses the authoritative timezone revision and stores browser-only upload limits", async () => {
  const current = (await request("/admin/system/timezone")).json().data;
  const saved = await request("/admin/system/timezone", "PUT", {
    revision: current.revision,
    timezone: "America/Los_Angeles",
  });
  expect(saved.statusCode, saved.body).toBe(200);
  expect(
    (
      await request("/admin/system/timezone", "PUT", {
        revision: current.revision,
        timezone: "UTC",
      })
    ).statusCode,
  ).toBe(409);
  const limits = (await request("/ingest/upload-limits")).json().data;
  expect(
    (await request("/ingest/upload-limits", "PUT", { maxUploadFiles: 23 }))
      .statusCode,
  ).toBe(200);
  expect(
    (await request("/ingest/upload-limits")).json().data.maxUploadFiles,
  ).toBe(23);
  expect(
    (await request("/ingest/upload-limits", "PUT", { maxUploadFiles: 0 }))
      .statusCode,
  ).toBe(400);
  await request("/ingest/upload-limits", "PUT", {
    maxUploadFiles: limits.maxUploadFiles,
  });
});
it("rejects ambiguous profile activation, preserves versions and validates operation compatibility", async () => {
  const current = (await request("/processing/profiles")).json().data;
  const profile = {
    id: "wave-a-profile",
    name: "Wave A EPUB",
    version: 1,
    enabled: true,
    priority: 701,
    formats: ["epub"],
    modules: ["books"],
    mountIds: [],
    overrides: {
      operationSelections: {
        "opf-metadata": { primary: "feylore.epub.opf", before: [], after: [] },
      },
    },
  };
  const saved = await request("/processing/profiles", "PUT", {
    ...current,
    profiles: [...current.profiles, profile],
  });
  expect(saved.statusCode, saved.body).toBe(200);
  expect(
    (
      await request("/processing/profiles", "PUT", {
        ...saved.json().data,
        profiles: [
          ...saved.json().data.profiles,
          { ...profile, id: "wave-a-ambiguous" },
        ],
      })
    ).statusCode,
  ).toBe(422);
  expect(
    (
      await request("/processing/profiles", "PUT", {
        ...saved.json().data,
        profiles: [{ ...profile, id: "wave-a-pdf", formats: ["pdf"] }],
      })
    ).statusCode,
  ).toBe(422);
  expect(
    (
      await request("/processing/policies/books", "PATCH", {
        mandatoryChecks: false,
      })
    ).statusCode,
  ).toBe(400);
  expect(
    (
      await request("/processing/policies/books", "PATCH", {
        operationSelections: {
          "opf-metadata": {
            primary: "feylore.epub.opf",
            before: ["feylore.epub.opf"],
            after: [],
          },
        },
      })
    ).statusCode,
  ).toBe(422);
  const defaults = (await request("/processing/policies"))
    .json()
    .data.find((p: { moduleId: string }) => p.moduleId === "books");
  const patched = await request("/processing/policies/books", "PATCH", {
    expectedToken: defaults.token,
    automaticGrouping: false,
  });
  expect(patched.statusCode, patched.body).toBe(200);
  expect(
    (
      await request("/processing/policies/books", "PATCH", {
        expectedToken: defaults.token,
        automaticGrouping: true,
      })
    ).statusCode,
  ).toBe(409);
  await request("/processing/policies/books", "PATCH", {
    expectedToken: patched.json().token,
    automaticGrouping: true,
  });
  await request("/processing/profiles", "PUT", {
    ...current,
    revision: saved.json().data.revision,
  });
});
it("executes configured registered replacements and ordered hooks in an actual ingestion run", async () => {
  const called: string[] = [];
  let release = () => {};
  let started = false;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const config = z.object({ label: z.string() }).strict();
  const shape = z
    .object({
      title: z.string(),
      authors: z.array(z.string()),
      subjects: z.array(z.string()),
    })
    .passthrough();
  for (const [id, position] of [
    ["wave-a.before", "before"],
    ["wave-a.primary", "primary"],
    ["wave-a.after", "after"],
  ] as const)
    test.ctx.ingest.capabilities.register({
      descriptor: {
        id,
        pluginId: "wave-a.fixture",
        implementationVersion: "1.0.0",
        contractVersion: 1,
        stage: "extraction",
        operation: "opf-metadata",
        modules: ["books"],
        formats: ["epub"],
        positions: [position],
        dependencies: position === "after" ? ["wave-a.primary"] : [],
        incompatibilities: [],
        permissions: [],
        resource: "library",
        cancellation: "cooperative",
        available: true,
        configuration: { label: id },
      },
      input: z.unknown(),
      output: shape,
      configuration: config,
      async execute(_input, configuration) {
        called.push((configuration as { label: string }).label);
        if (id === "wave-a.before") {
          started = true;
          await gate;
        }
        return { title: "Registered route fixture", authors: [], subjects: [] };
      },
    });
  const policy = await test.ctx.processing.getPolicy("books");
  await test.ctx.processing.updatePolicy(
    "books",
    {
      ...createDefaultPolicy("books"),
      storage: {
        operation: "copy",
        destinationStorageLocationId: test.libraryStorageId,
        retention: { mode: "preserve" },
      },
      operationSelections: {
        "opf-metadata": {
          primary: "wave-a.primary",
          before: ["wave-a.before"],
          after: ["wave-a.after"],
        },
      },
    },
    processingPolicyToken(policy),
  );
  const network = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("Remote requests forbidden"));
  try {
    const dry = await request(
      "/processing/effective?moduleId=books&filename=fixture.epub",
    );
    expect(dry.statusCode).toBe(200);
    expect(called).toEqual([]);
    expect(network).not.toHaveBeenCalled();
    const data = await buildMinimalEpub();
    await fs.writeFile(path.join(test.ingestRoot, "wave-a.epub"), data);
    const { item: input } = await test.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: test.ingestRootId,
      storageLocationId: test.ingestStorageId,
      relativePath: "wave-a.epub",
      originalFilename: "wave-a.epub",
      size: data.length,
    });
    for (let n = 0; n < 250 && !started; n++) await delay(100);
    expect(started).toBe(true);
    // Live configuration changes affect future intake, not this captured selection.
    await test.ctx.processing.updatePolicy("books", {
      operationSelections: {},
    });
    release();
    for (let n = 0; n < 250; n++) {
      const row = await test.ctx.ingest.items.getById(input.id);
      if (row?.status === "completed") break;
      await delay(100);
    }
    expect(called).toEqual(["wave-a.before", "wave-a.primary", "wave-a.after"]);
    expect(
      (
        await test.pool.query(
          "SELECT implementation FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='extraction' ORDER BY started_at DESC LIMIT 1",
          [input.id],
        )
      ).rows[0].implementation,
    ).toBe("wave-a.primary");
    expect((await test.ctx.ingest.items.getById(input.id))?.status).toBe(
      "completed",
    );
    expect(network).not.toHaveBeenCalled();
  } finally {
    release();
    network.mockRestore();
    await test.ctx.processing.updatePolicy("books", {
      operationSelections: {},
    });
  }
});
it("keeps administration mutations behind backend authorization", async () => {
  for (const url of [
    "/storage/locations/" + test.libraryStorageId + "/detail",
    "/admin/system/timezone",
  ])
    expect(
      (await test.app.inject({ method: "GET", url: "/api/v1" + url }))
        .statusCode,
    ).toBe(401);
});
