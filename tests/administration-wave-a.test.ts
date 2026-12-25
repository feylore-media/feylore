import { beforeAll, afterAll, it, expect } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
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
    headers: {
      cookie: test.cookie,
      ...(payload === undefined
        ? {}
        : { "content-type": "application/json" }),
    },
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
  const limits = (await request("/intake/upload-limits")).json().data;
  expect(
    (
      await request("/intake/upload-limits", "PUT", {
        maxFileBytes: limits.maxFileBytes,
        maxFilesPerRequest: 23,
      })
    ).statusCode,
  ).toBe(200);
  expect(
    (await request("/intake/upload-limits")).json().data.maxFilesPerRequest,
  ).toBe(23);
  expect(
    (
      await request("/intake/upload-limits", "PUT", {
        maxFileBytes: limits.maxFileBytes,
        maxFilesPerRequest: 0,
      })
    ).statusCode,
  ).toBe(400);
  await request("/intake/upload-limits", "PUT", limits);
});
it("manages custom intake presets without legacy pipeline profiles", async () => {
  const before = (await request("/intake/presets")).json().data;
  expect(before.some((p: { builtIn?: boolean }) => p.builtIn)).toBe(true);
  const created = await request("/intake/presets/wave-a-custom", "PUT", {
    name: "Wave A Custom Preset",
    description: "Test preset",
    options: {
      storageMode: "managed",
      duplicateHandling: "skip",
      metadataMode: "embedded-only",
      convertBeforeRegister: false,
      alignAfterRegister: false,
    },
  });
  expect(created.statusCode, created.body).toBe(200);
  const listed = (await request("/intake/presets")).json().data;
  expect(listed.some((p: { id: string }) => p.id === "wave-a-custom")).toBe(
    true,
  );
  expect(
    (await request("/intake/presets/wave-a-custom", "DELETE")).statusCode,
  ).toBe(200);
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
