import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fork, type ChildProcess, execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";
import tar from "tar-stream";
import { gzipSync } from "node:zlib";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { openLibraryDataset } from "../src/providers/open-library/dataset.js";
import { JOB_TYPES } from "../src/server/modules/jobs/types.js";
import { datasetConfigSchema } from "../src/shared/metadata-datasets.js";
import { MetadataDatasetService } from "../src/server/modules/metadata/datasets.js";

vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "203.0.113.10", family: 4 }]),
}));
if (
  !process.env.TEST_DATABASE_URL ||
  !new URL(process.env.TEST_DATABASE_URL).pathname.includes("test")
)
  throw new Error("Isolated PostgreSQL required");
let test: IngestTestContext, root: string, service: MetadataDatasetService;
let canonicalId: string;
const children: ChildProcess[] = [];
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-dataset-"));
  test = await createIngestTestContext(`datasets-${randomUUID()}@test.local`);
  service = new MetadataDatasetService(
    test.ctx.db,
    test.ctx.metadataRegistry,
    path.join(root, ".metadata-datasets"),
  );
  test.ctx.metadataRegistry.datasets = service;
  for (const [provider, dataset] of [
    ["open-library", "catalog"],
    ["musicbrainz", "release"],
    ["musicbrainz", "recording"],
  ])
    await service.configure(provider!, dataset!, { minFreeBytes: 0 });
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
  await service.setRetrievalPolicy("musicbrainz", "local-cache-remote");
  const versions = (
    await test.pool.query(
      "SELECT v.id FROM metadata_dataset_versions v JOIN metadata_datasets d ON d.id=v.dataset_id WHERE d.provider_key IN ('open-library','musicbrainz')",
    )
  ).rows;
  for (const version of versions) await service.remove(version.id);
  await destroyIngestTestContext(test);
  for (const dir of [root, test.libraryRoot, test.ingestRoot])
    await fs.rm(dir, { recursive: true, force: true });
});
async function until(check: () => Promise<boolean>, timeout = 30000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(25);
  }
  throw new Error("Dataset acceptance timed out");
}

it.each(["range", "restart", "invalid-range", "truncated"] as const)(
  "recovers an interrupted dataset download with %s response",
  async (mode) => {
    const bytes = gzipSync(catalog("Resumed catalog")),
      cut = Math.floor(bytes.length / 2),
      etag = '"closure-snapshot"';
    const http = vi.fn(async (_url: unknown, options: RequestInit) => {
      if (options.method === "HEAD")
        return new Response(null, {
          headers: {
            "last-modified": "Wed, 02 Dec 2026 00:00:00 GMT",
            "content-length": String(bytes.length),
          },
        });
      let part = 0;
      return new Response(
        new ReadableStream({
          async pull(controller) {
            await delay(20);
            if (part++ === 0) controller.enqueue(bytes.subarray(0, cut));
            else controller.error(new Error("Fixture connection lost"));
          },
        }),
        { headers: { etag } },
      );
    });
    vi.stubGlobal("fetch", http);
    await service.configure("open-library", "catalog", {
      minFreeBytes: 0,
      mirror: "https://203.0.113.10/resume/",
    });
    const release = await service.check("open-library", "catalog");
    const id = await service.prepare("open-library", "catalog", {
      version: release.version,
      source: { kind: "download" },
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
    await expect(
      service.run(id, test.userId, new AbortController().signal),
    ).rejects.toThrow("Fixture connection lost");
    const partial = await state(id);
    expect(partial.status).toBe("failed");
    expect(
      (await fs.stat(path.join(root, ".metadata-datasets", partial.artifact)))
        .size,
    ).toBe(cut);
    const resumed = vi.fn(async (_url: unknown, options: RequestInit) => {
      expect(options.headers).toMatchObject({
        Range: `bytes=${cut}-`,
        "If-Range": etag,
      });
      return mode === "restart"
        ? new Response(bytes, { headers: { etag } })
        : new Response(
            bytes.subarray(
              cut,
              mode === "truncated" ? bytes.length - 1 : bytes.length,
            ),
            {
              status: 206,
              headers: {
                etag,
                "content-range": `bytes ${mode === "invalid-range" ? cut + 1 : cut}-${bytes.length - 1}/${bytes.length}`,
              },
            },
          );
    });
    vi.stubGlobal("fetch", resumed);
    if (mode === "invalid-range" || mode === "truncated") {
      await expect(
        service.run(id, test.userId, new AbortController().signal),
      ).rejects.toThrow(
        mode === "truncated"
          ? "Dataset resumed response ended before the declared total"
          : "Dataset resume response changed",
      );
      expect((await state(id)).status).toBe("failed");
    } else {
      await service.run(id, test.userId, new AbortController().signal);
      expect((await state(id)).status).toBe("active");
      expect((await state(id)).verification).toMatchObject({
        bytes: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }
    expect(resumed).toHaveBeenCalledTimes(1);
  },
);
function ol(type: string, id: string, value: Record<string, unknown>) {
  return [
    `/type/${type}`,
    id,
    "1",
    "2026-12-01T00:00:00",
    JSON.stringify({ key: id, ...value }),
  ].join("\t");
}
function catalog(title: string) {
  return (
    [
      ol("author", "/authors/OL1A", { name: "Dataset Author" }),
      ol("work", "/works/OL1W", {
        title,
        description: "Local description",
        authors: [{ author: { key: "/authors/OL1A" } }],
      }),
      ol("edition", "/books/OL1M", {
        title: `${title} edition`,
        works: [{ key: "/works/OL1W" }],
        authors: [{ key: "/authors/OL1A" }],
        isbn_13: ["9780140328721"],
        number_of_pages: 123,
        publishers: ["Local Publisher"],
        languages: [{ key: "/languages/eng" }],
      }),
    ].join("\n") + "\n"
  );
}
async function prepare(
  provider: string,
  dataset: string,
  name: string,
  data: Buffer | string,
  version = randomUUID(),
) {
  await fs.writeFile(path.join(test.ingestRoot, name), data);
  return service.prepare(provider, dataset, {
    version,
    source: {
      kind: "local",
      storageLocationId: test.ingestStorageId,
      relativePath: name,
    },
  });
}
async function state(id: string) {
  return (
    await test.pool.query(
      "SELECT * FROM metadata_dataset_versions WHERE id=$1",
      [id],
    )
  ).rows[0];
}
const lookup = (
  provider = "open-library",
  hints: Record<string, unknown> = { isbn13: "9780140328721" },
  retrievalPolicy:
    | "local-only"
    | "local-cache"
    | "local-cache-remote"
    | "embedded-only" = "local-only",
) =>
  test.ctx.metadataRegistry.lookup([provider], {
    mediaModule: provider === "musicbrainz" ? "music" : "books",
    hints,
    retrievalPolicy,
  });

it("imports an actual gzip catalog through pg-boss and performs offline joined lookup with provenance", async () => {
  const counters = (
    await test.pool.query(
      "SELECT window_requests,day_requests FROM metadata_provider_control WHERE upstream_id='open-library'",
    )
  ).rows;
  const id = await prepare(
    "open-library",
    "catalog",
    "catalog.txt.gz",
    gzipSync(catalog("First catalog")),
  );
  const network = vi.fn(() => {
    throw new Error("Offline fixture");
  });
  vi.stubGlobal("fetch", network);
  const job = await test.ctx.jobs.enqueue(JOB_TYPES.METADATA_DATASET_IMPORT, {
    versionId: id,
    userId: test.userId,
  });
  await until(
    async () => (await test.ctx.jobs.getJob(job))?.status === "completed",
  );
  expect((await state(id)).status).toBe("active");
  expect(await lookup()).toMatchObject([
    {
      outcome: "completed",
      result: {
        payload: {
          title: "First catalog",
          authors: ["Dataset Author"],
          pageCount: 123,
          $dataset: { versionId: id, upstreamId: "open-library" },
          $provider: { transport: "dataset" },
        },
      },
    },
  ]);
  expect(network).not.toHaveBeenCalled();
  expect(
    (
      await test.pool.query(
        "SELECT window_requests,day_requests FROM metadata_provider_control WHERE upstream_id='open-library'",
      )
    ).rows,
  ).toEqual(counters);
  expect(
    await fs.readFile(path.join(test.ingestRoot, "catalog.txt.gz")),
  ).toEqual(gzipSync(catalog("First catalog")));
  canonicalId = await test.ctx.books.createBook({
    title: "Preserved canonical title",
  });
  await test.ctx.metadata.setOverride({
    subjectType: "book",
    subjectId: canonicalId,
    field: "subtitle",
    value: null,
    userId: test.userId,
  });
  vi.spyOn(
    test.ctx.metadata,
    "getEnabledProviderKeysForModule",
  ).mockResolvedValue(["open-library"]);
  await test.ctx.metadata.refreshMetadata("book", canonicalId, {
    hints: { isbn13: "9780140328721" },
    retrievalPolicy: "local-only",
    userId: test.userId,
  });
  expect(
    (
      await test.pool.query(
        "SELECT payload FROM metadata_records WHERE subject_id=$1 AND provider_key='open-library'",
        [canonicalId],
      )
    ).rows[0].payload.$dataset.versionId,
  ).toBe(id);
  expect(network).not.toHaveBeenCalled();
});

it("preserves active data on failed update and replaces it atomically on successful update", async () => {
  const before = (await service.list("open-library"))[0]!.activeVersion;
  const bad = await prepare(
    "open-library",
    "catalog",
    "bad.txt",
    "invalid dump\n",
  );
  await expect(
    service.run(bad, test.userId, new AbortController().signal),
  ).rejects.toThrow();
  expect((await state(bad)).status).toBe("failed");
  expect((await service.list("open-library"))[0]!.activeVersion).toBe(before);
  expect((await lookup())[0]?.result?.payload.title).toBe("First catalog");
  const id = await prepare(
    "open-library",
    "catalog",
    "next.txt",
    catalog("Second catalog"),
  );
  await service.run(id, test.userId, new AbortController().signal);
  expect((await lookup())[0]?.result?.payload.title).toBe("Second catalog");
  expect((await state(before)).status).toBe("superseded");
  await service.remove(before);
  expect((await lookup())[0]?.result?.payload.title).toBe("Second catalog");
  expect((await test.ctx.books.getBook(canonicalId)).title).toBe(
    "Preserved canonical title",
  );
  expect(
    (await test.ctx.metadata.getOverrides("book", canonicalId))[0]?.value,
  ).toBeNull();
  expect(
    (
      await test.pool.query(
        "SELECT payload FROM metadata_records WHERE subject_id=$1 AND provider_key='open-library'",
        [canonicalId],
      )
    ).rows[0].payload.$dataset.versionId,
  ).toBe(before);
});

it("checkpoints cancellation, resumes the same import and cleans abandoned temporary artifacts", async () => {
  const lines = Array.from({ length: 240 }, (_, i) =>
    ol("edition", `/books/OL${100 + i}M`, { title: `Publication ${i}` }),
  ).join("\n");
  const id = await prepare("open-library", "catalog", "cancel.txt", lines);
  const controller = new AbortController(),
    parse = openLibraryDataset.parse;
  let count = 0;
  const spy = vi
    .spyOn(openLibraryDataset, "parse")
    .mockImplementation((line) => {
      if (++count === 101) controller.abort();
      return parse(line);
    });
  await expect(
    service.run(id, test.userId, controller.signal),
  ).rejects.toThrow();
  expect(await state(id)).toMatchObject({
    status: "cancelled",
    checkpoint: "100",
    records: "100",
  });
  spy.mockRestore();
  const resumed = vi.spyOn(openLibraryDataset, "parse");
  await service.run(id, test.userId, new AbortController().signal);
  expect(resumed).toHaveBeenCalledTimes(140);
  expect((await state(id)).records).toBe("240");
  const orphan = `${randomUUID()}.source`;
  await fs.writeFile(
    path.join(root, ".metadata-datasets", id, orphan),
    "partial",
  );
  await test.pool.query(
    "UPDATE metadata_dataset_versions SET updated_at=now()-interval '2 hours' WHERE id=$1",
    [id],
  );
  expect(await service.cleanup()).toBeGreaterThan(0);
  await expect(
    fs.stat(path.join(root, ".metadata-datasets", id, orphan)),
  ).rejects.toThrow();
});

it("checks official manifests, verifies checksums, uses configured mirrors and reports progress without activating failed downloads", async () => {
  const bytes = Buffer.from(
    JSON.stringify({
      id: "11111111-1111-4111-8111-111111111111",
      title: "Local release",
      "artist-credit": [{ name: "Local Artist" }],
      date: "2020-01-01",
      tags: [{ name: "supplementary omitted" }],
    }) + "\n",
  );
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const http = vi.fn(async (url: string | URL | Request) => {
    const target = String(url);
    if (target.endsWith("LATEST")) return new Response("20261202-001001\n");
    if (target.endsWith("SHA256SUMS"))
      return new Response(`${sha256}  release.tar.xz\n`);
    throw new Error("Unexpected download");
  });
  vi.stubGlobal("fetch", http);
  expect(await service.check("musicbrainz", "release")).toMatchObject({
    version: "20261202-001001",
    sha256,
  });
  await service.configure("musicbrainz", "release", {
    mirror: "https://203.0.113.10/mirror/",
    minFreeBytes: 0,
  });
  const id = await service.prepare("musicbrainz", "release", {
    version: "20261202-001001",
    source: { kind: "download" },
  });
  http.mockImplementation(async (url) => {
    expect(String(url)).toBe(
      "https://203.0.113.10/mirror/20261202-001001/release.tar.xz",
    );
    return new Response("corrupt");
  });
  await expect(
    service.run(id, test.userId, new AbortController().signal),
  ).rejects.toThrow("SHA-256");
  expect((await state(id)).status).toBe("failed");
  const local = await prepare("musicbrainz", "release", "release.jsonl", bytes);
  await service.run(local, test.userId, new AbortController().signal);
  const result = await lookup("musicbrainz", {
    musicbrainzReleaseId: "11111111-1111-4111-8111-111111111111",
  });
  expect(result).toMatchObject([
    {
      outcome: "completed",
      result: {
        payload: {
          title: "Local release",
          authors: ["Local Artist"],
          $dataset: { versionId: local },
        },
      },
    },
  ]);
  expect(JSON.stringify(result)).not.toContain("supplementary omitted");
});

it("reads a real MusicBrainz tar.xz using the bundled reader and rejects unsafe tar companions", async () => {
  const executable =
    process.env.ARCHIVE_READER_PATH ??
    (process.platform === "win32"
      ? path.resolve(".cache/archive-reader/windows/7z.exe")
      : "/usr/local/bin/7zz");
  process.env.ARCHIVE_READER_PATH = executable;
  const make = async (name: string, unsafe = false) => {
    const pack = tar.pack();
    pack.entry(
      { name: unsafe ? "../escape" : "mbdump/recording" },
      JSON.stringify({
        id: "22222222-2222-4222-8222-222222222222",
        title: "Local recording",
        length: 120000,
        "artist-credit": [{ name: "Recording Artist" }],
      }) + "\n",
    );
    pack.finalize();
    const chunks: Buffer[] = [];
    for await (const chunk of pack) chunks.push(chunk as Buffer);
    const filename = path.join(test.ingestRoot, `${name}.tar`);
    await fs.writeFile(filename, Buffer.concat(chunks));
    await promisify(execFile)(
      executable,
      ["a", "-txz", `${filename}.xz`, filename],
      { windowsHide: true },
    );
    return service.prepare("musicbrainz", "recording", {
      version: name,
      source: {
        kind: "local",
        storageLocationId: test.ingestStorageId,
        relativePath: `${name}.tar.xz`,
      },
    });
  };
  const unsafe = await make("unsafe", true);
  await expect(
    service.run(unsafe, test.userId, new AbortController().signal),
  ).rejects.toThrow("Unsafe");
  const id = await make("recording");
  await service.run(id, test.userId, new AbortController().signal);
  expect(
    await lookup("musicbrainz", {
      musicbrainzRecordingId: "22222222-2222-4222-8222-222222222222",
    }),
  ).toMatchObject([
    {
      outcome: "completed",
      result: { payload: { title: "Local recording", runtime: 120 } },
    },
  ]);
});

it("uses local then persistent cache then remote, never treating a local miss as authoritative no-match", async () => {
  const remote = vi.fn(async () => ({ payload: { title: "Remote fallback" } }));
  vi.spyOn(
    test.ctx.metadataRegistry.get("musicbrainz")!,
    "fetch",
  ).mockImplementation(remote);
  const hints = {
    musicbrainzReleaseId: "33333333-3333-4333-8333-333333333333",
  };
  expect(await lookup("musicbrainz", hints)).toMatchObject([
    { outcome: "unavailable", error: { reason: "local-miss" } },
  ]);
  expect(remote).not.toHaveBeenCalled();
  expect(
    (await lookup("musicbrainz", hints, "local-cache-remote"))[0]?.result
      ?.payload.title,
  ).toBe("Remote fallback");
  expect(
    (await lookup("musicbrainz", hints, "local-cache"))[0]?.result?.payload
      .title,
  ).toBe("Remote fallback");
  expect(remote).toHaveBeenCalledTimes(1);
  await service.setRetrievalPolicy("musicbrainz", "local-only");
  expect(await test.ctx.metadata.permitsRemoteArtwork("musicbrainz")).toBe(
    false,
  );
  expect(await test.ctx.metadata.permitsRemoteArtwork("open-library")).toBe(
    true,
  );
  expect(
    await lookup("musicbrainz", hints, "local-cache-remote"),
  ).toMatchObject([{ outcome: "unavailable" }]);
  expect(
    await lookup(
      "musicbrainz",
      { musicbrainzRecordingId: "22222222-2222-4222-8222-222222222222" },
      "embedded-only",
    ),
  ).toMatchObject([{ outcome: "unavailable", error: { reason: "policy" } }]);
  await service.remove(
    (await service.list("musicbrainz")).find((d) => d.id === "recording")!
      .activeVersion,
  );
  expect(
    await lookup("musicbrainz", {
      musicbrainzRecordingId: "22222222-2222-4222-8222-222222222222",
    }),
  ).toMatchObject([{ outcome: "unavailable" }]);
  expect(remote).toHaveBeenCalledTimes(1);
});

it("enforces dataset API authorization, safe paths and configured resource limits", async () => {
  expect(
    (
      await test.app.inject({
        method: "GET",
        url: "/api/v1/metadata/providers/open-library/datasets",
      })
    ).statusCode,
  ).toBe(401);
  const response = await test.app.inject({
    method: "GET",
    url: "/api/v1/metadata/providers/open-library/datasets",
    headers: { cookie: test.cookie },
  });
  expect(response.statusCode).toBe(200);
  expect(response.body).not.toContain("relativePath");
  await expect(
    service.configure("open-library", "catalog", {
      mirror: "http://localhost/data",
    }),
  ).rejects.toThrow();
  const id = await service.prepare("open-library", "catalog", {
    version: "unsafe-source",
    source: {
      kind: "local",
      storageLocationId: test.ingestStorageId,
      relativePath: "../escape",
    },
  });
  await expect(
    service.run(id, test.userId, new AbortController().signal),
  ).rejects.toThrow();
  await service.configure("open-library", "catalog", {
    minFreeBytes: 0,
    maxRecords: 1,
  });
  const limit = await prepare(
    "open-library",
    "catalog",
    "limit.txt",
    catalog("Quota"),
  );
  await expect(
    service.run(limit, test.userId, new AbortController().signal),
  ).rejects.toThrow("quota");
  await service.configure(
    "open-library",
    "catalog",
    datasetConfigSchema.parse({ minFreeBytes: 0 }),
  );
});

it("downloads and activates a checked official Open Library snapshot through a configured mirror", async () => {
  const modified = "Tue, 01 Dec 2026 00:00:00 GMT";
  const bytes = gzipSync(catalog("Downloaded catalog"));
  const http = vi.fn(async (_url: unknown, options: RequestInit) =>
    options.method === "HEAD"
      ? new Response(null, {
          headers: {
            "last-modified": modified,
            "content-length": String(bytes.length),
          },
        })
      : new Response(bytes),
  );
  vi.stubGlobal("fetch", http);
  await service.configure("open-library", "catalog", {
    minFreeBytes: 0,
    mirror: "https://203.0.113.10/ol/",
  });
  const release = await service.check("open-library", "catalog");
  expect((await service.list("open-library"))[0]!.updateAvailable).toBe(true);
  const id = await service.prepare("open-library", "catalog", {
    version: release.version,
    source: { kind: "download" },
  });
  await service.run(id, test.userId, new AbortController().signal);
  expect((await lookup())[0]?.result?.payload.title).toBe("Downloaded catalog");
  expect((await service.list("open-library"))[0]!.updateAvailable).toBe(false);
  expect((await state(id)).verification).toMatchObject({
    bytes: bytes.length,
    expectedSha256: null,
    format: "gzip",
  });
  expect(http).toHaveBeenLastCalledWith(
    "https://203.0.113.10/ol/ol_dump_latest.txt.gz",
    expect.any(Object),
  );
});

it("reconciles cancelled worker tasks and rejects imports when live administration authority is absent", async () => {
  const id = await prepare(
    "open-library",
    "catalog",
    "authority.txt",
    catalog("Unauthorized"),
  );
  await expect(
    service.run(id, randomUUID(), new AbortController().signal),
  ).rejects.toThrow("administration");
  expect((await state(id)).status).toBe("failed");
  expect((await lookup())[0]?.result?.payload.title).toBe("Downloaded catalog");
  const cancelled = await prepare(
    "open-library",
    "catalog",
    "task-cancel.txt",
    catalog("Cancelled task"),
  );
  const job = await test.ctx.jobs.enqueue(JOB_TYPES.METADATA_DATASET_IMPORT, {
    versionId: cancelled,
    userId: test.userId,
  });
  await test.pool.query(
    "UPDATE job_runs SET eligible_at=now()+interval '1 hour' WHERE id=$1",
    [job],
  );
  await service.trackJob(cancelled, job);
  await test.ctx.jobs.cancel(job);
  await service.reconcile();
  expect((await state(cancelled)).status).toBe("cancelled");
  const limit = await prepare(
    "open-library",
    "catalog",
    "space.txt",
    catalog("Disk shortage"),
  );
  const space = vi
    .spyOn(fs, "statfs")
    .mockResolvedValue({ bavail: 0, bsize: 4096 } as Awaited<
      ReturnType<typeof fs.statfs>
    >);
  await expect(
    service.run(limit, test.userId, new AbortController().signal),
  ).rejects.toThrow("disk space");
  space.mockRestore();
  expect((await lookup())[0]?.result?.payload.title).toBe("Downloaded catalog");
});

it("recovers a killed pg-boss worker from a durable import checkpoint without duplicate index records", async () => {
  await test.ctx.jobs.stop();
  const lines = Array.from({ length: 600 }, (_, i) =>
    ol("edition", `/books/OL${1000 + i}M`, { title: `Recovery ${i}` }),
  ).join("\n");
  const id = await prepare("open-library", "catalog", "recover.txt", lines);
  const worker = async () => {
    const child = fork(
      path.resolve("tests/helpers/metadata-dataset-worker.ts"),
      [],
      {
        execArgv: ["--import", "tsx"],
        env: { ...process.env, STORAGE_ROOT: root },
        stdio: ["ignore", "ignore", "inherit", "ipc"],
      },
    );
    children.push(child);
    let ready = false;
    child.on("message", () => {
      ready = true;
    });
    await until(async () => {
      if (child.exitCode !== null)
        throw new Error("Dataset child exited before ready");
      return ready;
    });
    return child;
  };
  const first = await worker();
  const job = await test.ctx.jobs.enqueue(JOB_TYPES.METADATA_DATASET_IMPORT, {
    versionId: id,
    userId: test.userId,
  });
  await until(async () => Number((await state(id)).checkpoint) >= 100);
  first.kill();
  await once(first, "exit");
  const checkpoint = Number((await state(id)).checkpoint);
  expect(checkpoint).toBeLessThan(600);
  await test.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [job],
  );
  const second = await worker();
  await until(async () => (await state(id)).status === "active");
  await until(
    async () => (await test.ctx.jobs.getJob(job))?.status === "completed",
  );
  expect((await state(id)).records).toBe("600");
  expect(
    (
      await test.pool.query(
        "SELECT count(*)::int AS count FROM metadata_dataset_records WHERE version_id=$1",
        [id],
      )
    ).rows[0].count,
  ).toBe(600);
  expect(
    await fs.readFile(path.join(test.ingestRoot, "recover.txt"), "utf8"),
  ).toBe(lines);
  second.send("stop");
  await once(second, "exit");
});
