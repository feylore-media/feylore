import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { beforeAll, afterAll, afterEach, expect, it } from "vitest";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { IngestWatcher } from "../src/server/modules/ingest/watcher.js";
import { buildAvi } from "./fixtures/video/build-video.js";
import type { GroupDefinition } from "../src/shared/ingestion-groups.js";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";

if (
  !process.env.FEYLORE_EXECUTION_TEST_URL ||
  !new URL(process.env.FEYLORE_EXECUTION_TEST_URL).pathname.includes("test")
)
  throw new Error("Isolated PostgreSQL required");
let ctx: IngestTestContext, watcher: IngestWatcher;
let shadowRoot: string | undefined;

async function assertUnpublishedDestination(relativePath: string) {
  if (!shadowRoot) {
    const library = randomUUID();
    shadowRoot = randomUUID();
    await ctx.pool.query(
      "INSERT INTO libraries(id,name,content_type,storage_location_id) VALUES($1,'Reservation observer','book',$2)",
      [library, ctx.ingestStorageId],
    );
    await ctx.pool.query(
      "INSERT INTO ingest_roots(id,name,storage_location_id,owner_user_id,default_library_id,enabled,recursive) VALUES($1,'Reservation observer',$2,$3,$4,true,true)",
      [shadowRoot, ctx.libraryStorageId, ctx.userId, library],
    );
  }
  expect(
    await watcher.discover(path.join(ctx.libraryRoot, relativePath)),
  ).toBeUndefined();
  await expect(
    ctx.ctx.ingest.reconcileFilesystemFile({
      ingestRootId: shadowRoot!,
      storageLocationId: ctx.libraryStorageId,
      relativePath,
      originalFilename: path.basename(relativePath),
    }),
  ).rejects.toThrow("Reserved destination is not eligible for intake");
  expect(
    await ctx.ctx.files.scanDiscovered(ctx.libraryStorageId, {
      relativePath,
      size: 1,
      mtime: new Date(),
    }),
  ).toBeUndefined();
  const inventory = randomUUID();
  await ctx.pool.query(
    "INSERT INTO files(id,storage_location_id,relative_path,size) VALUES($1,$2,$3,1)",
    [inventory, ctx.libraryStorageId, relativePath],
  );
  try {
    await expect(ctx.ctx.files.getFile(inventory)).rejects.toThrow(
      "awaiting verified publication",
    );
    await expect(ctx.ctx.files.getStream(inventory)).rejects.toThrow(
      "awaiting verified publication",
    );
    const response = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/files/${inventory}/content`,
      headers: { cookie: ctx.cookie },
    });
    expect(response.statusCode).toBe(404);
    expect(
      (
        await ctx.pool.query(
          "SELECT id FROM ingest_items WHERE source_storage_location_id=$1 AND source_path=$2",
          [ctx.libraryStorageId, relativePath],
        )
      ).rowCount,
    ).toBe(0);
  } finally {
    await ctx.pool.query("DELETE FROM files WHERE id=$1", [inventory]);
  }
}
const workers: ChildProcess[] = [],
  reached = new Set<string>();
async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 280; i++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Video acceptance timeout");
}
async function worker(
  boundary = "",
  noHardlinks = false,
  denySourceRead = false,
) {
  const child = fork(
    fileURLToPath(new URL("./helpers/execution-worker.ts", import.meta.url)),
    [],
    {
      execArgv: ["--import", "tsx"],
      stdio: ["ignore", "ignore", "inherit", "ipc"],
      env: {
        ...process.env,
        FEYLORE_EXECUTION_CHILD: "1",
        FEYLORE_TEST_INGEST_BUILTIN: "true",
        FEYLORE_TEST_BOUNDARY: boundary,
        FEYLORE_TEST_NO_HARDLINKS: String(noHardlinks),
        FEYLORE_TEST_DENY_SOURCE_READ: String(denySourceRead),
      },
    },
  );
  workers.push(child);
  let ready = false;
  child.on("message", (m: { event: string; id: string; message?: string }) => {
    if (m.event === "ready") ready = true;
    if (m.event === "boundary") reached.add(m.id);
    if (m.event === "pipeline-error") console.error(m.message);
  });
  await until(() => ready);
  return child;
}
async function stop(child: ChildProcess, kill = false) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (kill) child.kill();
  else child.send("stop");
  await until(() => child.exitCode !== null || child.signalCode !== null);
}
async function settled(id: string) {
  await until(async () => {
    const i = await ctx.ctx.ingest.items.getById(id);
    return i?.status === "completed" || !!i?.terminalState;
  });
  const i = (await ctx.ctx.ingest.items.getById(id))!;
  expect(i.publicationState, i.error ?? "").toBe("published");
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT id FROM job_runs WHERE operation_key=$1 AND type='ingest.cleanup' AND status='completed'",
          ["cleanup:" + id],
        )
      ).rowCount,
  );
  return i;
}

beforeAll(async () => {
  ctx = await createIngestTestContext(
    "storage-independence-" + randomUUID() + "@test.local",
  );
  watcher = new IngestWatcher(ctx.ctx.ingest, ctx.ctx.db, ctx.ctx.files);
});
afterEach(async () => {
  for (const child of workers) await stop(child);
  workers.length = 0;
});
afterAll(async () => {
  await watcher?.stop();
  await destroyIngestTestContext(ctx);
});
async function external(
  kind: "managed" | "external" | "read_only",
  hashEnabled = true,
) {
  await ctx.pool.query(
    "UPDATE storage_locations SET kind=$2,hash_enabled=$3 WHERE id=$1",
    [ctx.ingestStorageId, kind, hashEnabled],
  );
  await ctx.pool.query(
    "UPDATE libraries SET content_type='book',intended_domain='book',storage_location_id=$2,organization_policy=$3 WHERE id=$1",
    [
      ctx.libraryId,
      kind === "managed" ? ctx.libraryStorageId : ctx.ingestStorageId,
      {
        mode: kind === "managed" ? "managed" : "in_place",
        derivativeStorageLocationId: ctx.libraryStorageId,
      },
    ],
  );
}
async function arrive(name = "source.epub", bytes?: Buffer) {
  bytes ??= await buildMinimalEpub({ title: "External " + randomUUID() });
  const dir = randomUUID();
  await fs.mkdir(path.join(ctx.ingestRoot, dir));
  const full = path.join(ctx.ingestRoot, dir, name);
  await fs.writeFile(full, bytes);
  return { id: (await watcher.discover(full))!.item.id, full, bytes };
}
async function boundaryReached(id: string) {
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT id FROM job_runs WHERE correlation_id=$1 AND id=ANY($2::uuid[])",
          [id, [...reached]],
        )
      ).rowCount,
  );
}
async function restart(child: ChildProcess, id: string, noHardlinks = false) {
  await stop(child, true);
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
    [id],
  );
  return worker("", noHardlinks);
}
it.each(["external", "read_only"] as const)(
  "references %s media through ten stages without changing source",
  async (kind) => {
    await external(kind);
    await worker();
    const f = await arrive();
    const before = await fs.stat(f.full);
    const i = await settled(f.id);
    const file = (
      await ctx.pool.query("SELECT * FROM files WHERE id=$1", [i.fileId])
    ).rows[0];
    expect(file.storage_location_id).toBe(ctx.ingestStorageId);
    expect(file.source_evidence.identity.ino).toBe(String(before.ino));
    expect((await fs.stat(f.full)).mtimeMs).toBe(before.mtimeMs);
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
    expect(
      (
        await ctx.pool.query(
          "SELECT stage FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
          [f.id],
        )
      ).rows,
    ).toHaveLength(10);
    const t = (
      await ctx.pool.query(
        "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
        [f.id],
      )
    ).rows[0];
    expect(t.evidence.mode).toBe("reference");
    expect(t.retirement_state).toBe("retained");
    expect(t.cleanup_state).toBe("completed");
    const repeat = await watcher.discover(f.full);
    expect(repeat!.enqueued).toBe(false);
    expect(repeat!.item.id).toBe(f.id);
    const artifacts = (
      await ctx.pool.query(
        "SELECT storage_id FROM ingestion_artifacts WHERE item_id=$1 AND owner='temporary'",
        [f.id],
      )
    ).rows;
    expect(artifacts.length).toBeGreaterThan(0);
    expect(artifacts.every((a) => a.storage_id === ctx.libraryStorageId)).toBe(
      true,
    );
  },
);
it("publishes with hashing disabled and reassociates a renamed observation without duplicating canonical identity", async () => {
  await external("read_only", false);
  await worker();
  const f = await arrive();
  const first = await settled(f.id);
  expect(
    (
      await ctx.pool.query("SELECT checksum FROM files WHERE id=$1", [
        first.fileId,
      ])
    ).rows[0].checksum,
  ).toBeNull();
  expect((await ctx.ctx.ingest.items.getById(f.id))!.sourceChecksum).toBeNull();
  expect(
    (
      await ctx.pool.query(
        "SELECT checksum,evidence FROM ingestion_artifacts WHERE item_id=$1 AND owner='external'",
        [f.id],
      )
    ).rows[0],
  ).toMatchObject({
    checksum: null,
    evidence: { algorithm: "source-observation" },
  });
  const renamed = path.join(path.dirname(f.full), "renamed.epub");
  await fs.rename(f.full, renamed);
  const second = await settled((await watcher.discover(renamed))!.item.id);
  expect(second.workId).toBe(first.workId);
  expect(second.fileId).toBe(first.fileId);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM representation_files WHERE file_id=$1",
        [first.fileId],
      )
    ).rows[0].n,
  ).toBe(1);
  expect(
    (
      await ctx.pool.query("SELECT relative_path FROM files WHERE id=$1", [
        first.fileId,
      ])
    ).rows[0].relative_path,
  ).toContain("renamed.epub");
});
it("routes changed hash-disabled sources to review and preserves the prior representation", async () => {
  await external("external", false);
  await worker();
  const f = await arrive();
  const first = await settled(f.id);
  await fs.writeFile(
    f.full,
    await buildMinimalEpub({ title: "Changed " + randomUUID() }),
  );
  const next = (await watcher.discover(f.full))!;
  expect(next.item.id).not.toBe(first.id);
  await until(
    async () =>
      !!(await ctx.ctx.ingest.items.getById(next.item.id))?.terminalState,
  );
  expect(
    (await ctx.ctx.ingest.items.getById(next.item.id))!.terminalState,
  ).toBe("needs_attention");
  expect(
    (await ctx.pool.query("SELECT id FROM books WHERE id=$1", [first.workId]))
      .rowCount,
  ).toBe(1);
  expect(
    (await ctx.pool.query("SELECT id FROM files WHERE id=$1", [first.fileId]))
      .rowCount,
  ).toBe(1);
});
it.each([
  "before-final-copy",
  "partial-final-copy",
  "after-final-copy",
  "during-publication",
  "after-publication",
])(
  "recovers exclusive-copy finalization at %s with unsupported hardlinks",
  async (boundary) => {
    await external("managed");
    const child = await worker(boundary, true);
    const f = await arrive();
    await boundaryReached(f.id);
    const t = (
      await ctx.pool.query(
        "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
        [f.id],
      )
    ).rows[0];
    expect(t.evidence.finalization).toBe("exclusive-copy");
    if (
      ["before-final-copy", "partial-final-copy", "after-final-copy"].includes(
        boundary,
      )
    ) {
      expect(t.state).toBe("verified");
      await assertUnpublishedDestination(t.destination_path);
    }
    const beforeRestart = await fs.stat(
      path.join(ctx.libraryRoot, t.destination_path),
    );
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
    await restart(child, f.id, true);
    const i = await settled(f.id);
    const file = (
      await ctx.pool.query("SELECT * FROM files WHERE id=$1", [i.fileId])
    ).rows[0];
    expect(
      await fs.readFile(path.join(ctx.libraryRoot, file.relative_path)),
    ).toEqual(f.bytes);
    expect(
      (await fs.stat(path.join(ctx.libraryRoot, file.relative_path))).ino,
    ).toBe(Number(t.evidence.finalIdentity.ino));
    if (
      ["after-final-copy", "during-publication", "after-publication"].includes(
        boundary,
      )
    )
      expect(
        (await fs.stat(path.join(ctx.libraryRoot, file.relative_path))).mtimeMs,
      ).toBe(beforeRestart.mtimeMs);
    expect(
      (
        await ctx.pool.query(
          "SELECT count(*)::int n FROM library_memberships WHERE user_id=$1 AND target_id=$2",
          [ctx.userId, i.workId],
        )
      ).rows[0].n,
    ).toBe(1);
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
  },
  30000,
);

it.each(["audiobooks", "music", "movies", "tv", "podcasts", "ttrpg"] as const)(
  "references %s through its existing canonical publisher",
  async (module) => {
    await external("read_only", false);
    await ctx.pool.query(
      "UPDATE libraries SET content_type=$2,intended_domain=$3 WHERE id=$1",
      [
        ctx.libraryId,
        module === "audiobooks" || module === "podcasts"
          ? "audiobook"
          : module === "ttrpg"
            ? "book"
            : module,
        module === "audiobooks" ? "audiobook" : module,
      ],
    );
    await worker();
    const title = "External " + randomUUID();
    const name =
      module === "tv"
        ? title + ".S01E02.avi"
        : module === "movies"
          ? title + " (2026).avi"
          : module === "ttrpg"
            ? "publication.epub"
            : "track.mp3";
    const bytes =
      module === "movies" || module === "tv"
        ? buildAvi()
        : module === "ttrpg"
          ? await buildMinimalEpub({ title })
          : buildTaggedMp3(title, {
              album: "Collection " + randomUUID(),
              track: 2,
              disc: 1,
            });
    const f = await arrive(name, bytes),
      i = await settled(f.id);
    expect(i.workType).toBe(
      {
        audiobooks: "audiobook",
        music: "album",
        movies: "movie",
        tv: "tv_episode",
        podcasts: "podcast_episode",
        ttrpg: "book",
      }[module],
    );
    const file = (
      await ctx.pool.query("SELECT * FROM files WHERE id=$1", [i.fileId])
    ).rows[0];
    expect(file.storage_location_id).toBe(ctx.ingestStorageId);
    expect(file.checksum).toBeNull();
    expect(await fs.readFile(f.full)).toEqual(bytes);
  },
);
it("keeps missing and changed observations separate from canonical identities and user progress", async () => {
  await external("external", false);
  await worker();
  const f = await arrive();
  const i = await settled(f.id);
  const representation = (
    await ctx.pool.query(
      "SELECT representation_id FROM representation_files WHERE file_id=$1",
      [i.fileId],
    )
  ).rows[0].representation_id;
  const progress = randomUUID();
  await ctx.pool.query(
    "INSERT INTO reading_progress(id,user_id,representation_id,work_type,work_id,locator_json) VALUES($1,$2,$3,'book',$4,$5)",
    [progress, ctx.userId, representation, i.workId, { progression: 0.4 }],
  );
  await ctx.pool.query("UPDATE books SET title='User title' WHERE id=$1", [
    i.workId,
  ]);
  await fs.unlink(f.full);
  const report = await ctx.ctx.files.reconcileExternalPage(ctx.ingestStorageId);
  expect(report.missing).toContain(i.fileId);
  expect(
    (
      await ctx.pool.query("SELECT missing_at FROM files WHERE id=$1", [
        i.fileId,
      ])
    ).rows[0].missing_at,
  ).not.toBeNull();
  expect(
    (
      await ctx.pool.query(
        "SELECT locator_json FROM reading_progress WHERE id=$1",
        [progress],
      )
    ).rows[0].locator_json,
  ).toEqual({ progression: 0.4 });
  expect(
    (await ctx.pool.query("SELECT title FROM books WHERE id=$1", [i.workId]))
      .rows[0].title,
  ).toBe("User title");
  await expect(
    ctx.ctx.files.reconcileExternalPage(ctx.ingestStorageId, undefined, 257),
  ).rejects.toThrow("page size");
});
it.each(["after-finalization", "during-publication", "after-publication"])(
  "recovers external references after worker termination at %s",
  async (boundary) => {
    await external("read_only", false);
    const child = await worker(boundary);
    const f = await arrive();
    await boundaryReached(f.id);
    await restart(child, f.id);
    const i = await settled(f.id);
    expect(
      (
        await ctx.pool.query(
          "SELECT count(*)::int n FROM representation_files WHERE file_id=$1",
          [i.fileId],
        )
      ).rows[0].n,
    ).toBe(1);
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
  },
  30000,
);
it("rejects revoked derivative authorization before external publication", async () => {
  await external("read_only", false);
  const child = await worker("after-finalization");
  const f = await arrive();
  await boundaryReached(f.id);
  await stop(child, true);
  await ctx.pool.query(
    "UPDATE libraries SET organization_policy=organization_policy-'derivativeStorageLocationId' WHERE id=$1",
    [ctx.libraryId],
  );
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
    [f.id],
  );
  await worker();
  await until(
    async () => !!(await ctx.ctx.ingest.items.getById(f.id))?.terminalState,
  );
  const item = (await ctx.ctx.ingest.items.getById(f.id))!;
  expect(item.publicationState).toBe("unpublished");
  expect(item.terminalState).toBe("needs_attention");
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
});
it("never overwrites an unrelated replacement of an exclusive destination", async () => {
  await external("managed");
  const child = await worker("before-final-copy", true);
  const f = await arrive();
  await boundaryReached(f.id);
  const t = (
    await ctx.pool.query(
      "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
      [f.id],
    )
  ).rows[0];
  await stop(child, true);
  const full = path.join(ctx.libraryRoot, t.destination_path);
  await fs.unlink(full);
  await fs.writeFile(full, "unrelated destination");
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
    [f.id],
  );
  await worker("", true);
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT id FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome='failed'",
          [f.id],
        )
      ).rowCount,
  );
  expect((await ctx.ctx.ingest.items.getById(f.id))!.publicationState).toBe(
    "unpublished",
  );
  expect(await fs.readFile(full, "utf8")).toBe("unrelated destination");
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
});
it("recovers simulated final-copy disk exhaustion using its owned destination", async () => {
  await external("managed");
  const child = await worker("disk-full-final", true);
  const f = await arrive();
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          `SELECT 1 FROM ingest_items i JOIN job_runs j ON j.operation_key=i.dispatch_key::text
     WHERE i.id=$1 AND i.execution_state='waiting' AND i.error='storage_capacity_unavailable'
     AND i.retry_eligible_at>now() AND j.status='queued' AND j.outcome='transient'
     AND j.type='ingest.process' AND j.eligible_at>now()`,
          [f.id],
        )
      ).rowCount,
  );
  await stop(child);
  await ctx.pool.query(
    "UPDATE ingest_items SET retry_eligible_at=now() WHERE id=$1",
    [f.id],
  );
  await ctx.pool.query(
    "UPDATE job_runs SET eligible_at=now() WHERE operation_key=(SELECT dispatch_key::text FROM ingest_items WHERE id=$1) AND type='ingest.process'",
    [f.id],
  );
  await worker("", true);
  const i = await settled(f.id);
  const file = (
    await ctx.pool.query("SELECT * FROM files WHERE id=$1", [i.fileId])
  ).rows[0];
  expect(
    await fs.readFile(path.join(ctx.libraryRoot, file.relative_path)),
  ).toEqual(f.bytes);
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
});

it("publishes ordered external audiobook members and companions as one logical audiobook", async () => {
  await external("read_only", false);
  await ctx.pool.query(
    "UPDATE libraries SET content_type='audiobook',intended_domain='audiobook' WHERE id=$1",
    [ctx.libraryId],
  );
  await worker();
  const dir = path.join(ctx.ingestRoot, randomUUID());
  await fs.mkdir(dir);
  const title = "External grouped " + randomUUID();
  const definition: GroupDefinition = {
    key: "external",
    module: "audiobooks",
    title,
    artists: ["Fixture Author"],
    publication: "coordinated",
    members: [
      { name: "two.mp3", role: "content", required: true, disc: 2, track: 1 },
      { name: "one.mp3", role: "content", required: true, disc: 1, track: 1 },
      { name: "metadata.json", role: "metadata", required: true },
    ],
  };
  await fs.writeFile(
    path.join(dir, "feylore-ingest.json"),
    JSON.stringify(definition),
  );
  const ids: string[] = [];
  for (const member of definition.members) {
    const full = path.join(dir, member.name);
    await fs.writeFile(
      full,
      member.role === "content"
        ? buildTaggedMp3(title, {
            disc: member.disc,
            track: member.track,
            album: title,
          })
        : Buffer.from('{"notes":"External companion"}'),
    );
    ids.push((await watcher.discover(full))!.item.id);
  }
  const items = await Promise.all(ids.map(settled));
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  const ordered = (
    await ctx.pool.query(
      "SELECT f.relative_path FROM representation_files rf JOIN files f ON f.id=rf.file_id JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 AND rf.role='content' ORDER BY rf.sort_order",
      [items[0]!.workId],
    )
  ).rows;
  expect(ordered.map((r) => path.basename(r.relative_path))).toEqual([
    "one.mp3",
    "two.mp3",
  ]);
  expect((await fs.readdir(dir)).sort()).toEqual([
    "feylore-ingest.json",
    "metadata.json",
    "one.mp3",
    "two.mp3",
  ]);
});

it("uses a previously scanned external File without replacing canonical relationships", async () => {
  await external("read_only", false);
  await worker();
  const dir = path.join(ctx.ingestRoot, randomUUID());
  await fs.mkdir(dir);
  const full = path.join(dir, "scanned.epub");
  const bytes = await buildMinimalEpub({ title: "Scanned " + randomUUID() });
  await fs.writeFile(full, bytes);
  const existing = await ctx.ctx.files.scanDiscovered(ctx.ingestStorageId, {
    relativePath: path.relative(ctx.ingestRoot, full).split(path.sep).join("/"),
    size: bytes.length,
    mtime: (await fs.stat(full)).mtime,
  });
  const i = await settled((await watcher.discover(full))!.item.id);
  expect(i.fileId).toBe(existing);
});
it("keeps extracted Podcast artwork in the authorized managed derivative destination", async () => {
  await external("read_only", false);
  await ctx.pool.query(
    "UPDATE libraries SET content_type='audiobook',intended_domain='podcasts' WHERE id=$1",
    [ctx.libraryId],
  );
  await worker();
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
    "base64",
  );
  const f = await arrive(
    "cover.mp3",
    buildTaggedMp3("Artwork " + randomUUID(), {
      album: "Show " + randomUUID(),
      track: 1,
      cover: png,
    }),
  );
  const i = await settled(f.id);
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT ep.cover_file_id FROM podcast_episodes ep WHERE id=$1 AND cover_file_id IS NOT NULL",
          [i.workId],
        )
      ).rowCount,
  );
  const file = (
    await ctx.pool.query(
      "SELECT f.* FROM files f JOIN podcast_episodes ep ON ep.cover_file_id=f.id WHERE ep.id=$1",
      [i.workId],
    )
  ).rows[0];
  expect(file.storage_location_id).toBe(ctx.libraryStorageId);
  expect(
    await fs.readFile(path.join(ctx.libraryRoot, file.relative_path)),
  ).toEqual(png);
  expect(await fs.readdir(path.dirname(f.full))).toEqual(["cover.mp3"]);
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
});
it("rechecks simulated live source read permissions after reference storage and before publication", async () => {
  await external("read_only", false);
  const child = await worker("after-finalization");
  const f = await arrive();
  await boundaryReached(f.id);
  await stop(child, true);
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
    [f.id],
  );
  await worker("", false, true);
  await until(
    async () => !!(await ctx.ctx.ingest.items.getById(f.id))?.terminalState,
  );
  const item = (await ctx.ctx.ingest.items.getById(f.id))!;
  expect(item.publicationState).toBe("unpublished");
  expect(item.terminalState).toBe("needs_attention");
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
});
it("reviews a changed hash-disabled source after verified reference storage", async () => {
  await external("read_only", false);
  const child = await worker("after-finalization");
  const f = await arrive();
  await boundaryReached(f.id);
  await stop(child, true);
  await fs.writeFile(
    f.full,
    await buildMinimalEpub({ title: "Modified " + randomUUID() }),
  );
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
    [f.id],
  );
  await worker();
  await until(
    async () => !!(await ctx.ctx.ingest.items.getById(f.id))?.terminalState,
  );
  const item = (await ctx.ctx.ingest.items.getById(f.id))!;
  expect(item.publicationState).toBe("unpublished");
  expect(item.terminalState).toBe("needs_attention");
  expect(await fs.stat(f.full)).toBeDefined();
});

it("converges concurrent external discovery on one durable item and publication", async () => {
  await external("read_only", false);
  await worker();
  const dir = path.join(ctx.ingestRoot, randomUUID());
  await fs.mkdir(dir);
  const full = path.join(dir, "concurrent.epub");
  await fs.writeFile(
    full,
    await buildMinimalEpub({ title: "Concurrent " + randomUUID() }),
  );
  const results = await Promise.all([
    watcher.discover(full),
    watcher.discover(full),
  ]);
  expect(results[0]!.item.id).toBe(results[1]!.item.id);
  const i = await settled(results[0]!.item.id);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM library_memberships WHERE user_id=$1 AND target_id=$2",
        [ctx.userId, i.workId],
      )
    ).rows[0].n,
  ).toBe(1);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM representation_files WHERE file_id=$1",
        [i.fileId],
      )
    ).rows[0].n,
  ).toBe(1);
});
it("does not label identical bytes at a different hash-disabled path an exact duplicate", async () => {
  await external("read_only", false);
  await worker();
  const bytes = await buildMinimalEpub({
    title: "Unhashed " + randomUUID(),
    authors: ["Observation Author"],
  });
  const first = await arrive("first.epub", bytes);
  const published = await settled(first.id);
  const second = await arrive("second.epub", bytes);
  await until(
    async () =>
      !!(await ctx.ctx.ingest.items.getById(second.id))?.terminalState,
  );
  const reviewed = (await ctx.ctx.ingest.items.getById(second.id))!;
  expect(reviewed.terminalState).toBe("needs_attention");
  expect(reviewed.duplicateOfWorkId).toBeNull();
  expect(reviewed.publicationState).toBe("unpublished");
  expect(await fs.readFile(second.full)).toEqual(bytes);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM representation_files WHERE file_id=$1",
        [published.fileId],
      )
    ).rows[0].n,
  ).toBe(1);
});

it("rejects unverified managed copying from a hash-disabled external mount", async () => {
  await external("managed");
  await ctx.pool.query(
    "UPDATE storage_locations SET kind='external',hash_enabled=false WHERE id=$1",
    [ctx.ingestStorageId],
  );
  const dir = path.join(ctx.ingestRoot, randomUUID());
  await fs.mkdir(dir);
  const full = path.join(dir, "copy.epub");
  const bytes = await buildMinimalEpub({
    title: "Unsupported copy " + randomUUID(),
  });
  await fs.writeFile(full, bytes);
  await expect(watcher.discover(full)).rejects.toThrow(
    "Hash-disabled source requires reference-only ingestion",
  );
  const relative = path
    .relative(ctx.ingestRoot, full)
    .split(path.sep)
    .join("/");
  expect(
    (
      await ctx.pool.query(
        "SELECT id FROM ingest_items WHERE source_storage_location_id=$1 AND source_path=$2",
        [ctx.ingestStorageId, relative],
      )
    ).rowCount,
  ).toBe(0);
  expect(await fs.readFile(full)).toEqual(bytes);
});

it.each([
  "after-retirement-move",
  "before-retirement-delete",
  "after-retirement-delete",
])(
  "recovers explicit managed EPUB retirement with unsupported hardlinks at %s",
  async (boundary) => {
    await external("managed");
    const policy = await ctx.ctx.processing.getPolicy("books");
    await ctx.ctx.processing.updatePolicy("books", {
      sourceRetirement: "delete-after-publication",
      originalRetention: { ...policy.originalRetention, enabled: false },
    });
    try {
      const child = await worker(boundary, true);
      const f = await arrive();
      await boundaryReached(f.id);
      const transfer = (
        await ctx.pool.query(
          "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
          [f.id],
        )
      ).rows[0];
      expect(transfer.evidence.finalization).toBe("exclusive-copy");
      expect((await ctx.ctx.ingest.items.getById(f.id))!.publicationState).toBe(
        "published",
      );
      await restart(child, f.id, true);
      const i = await settled(f.id);
      const completed = (
        await ctx.pool.query(
          "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
          [f.id],
        )
      ).rows[0];
      expect(completed.retirement_state).toBe("retired");
      await expect(fs.stat(f.full)).rejects.toMatchObject({ code: "ENOENT" });
      expect(
        await fs.readFile(
          path.join(ctx.libraryRoot, completed.destination_path),
        ),
      ).toEqual(f.bytes);
      expect(
        (
          await ctx.pool.query(
            "SELECT count(*)::int n FROM library_memberships WHERE user_id=$1 AND target_id=$2",
            [ctx.userId, i.workId],
          )
        ).rows[0].n,
      ).toBe(1);
    } finally {
      await ctx.ctx.processing.updatePolicy("books", {
        sourceRetirement: policy.sourceRetirement,
        originalRetention: policy.originalRetention,
      });
    }
  },
  30000,
);
it("preserves configured managed derivative routing when processing policy changes", async () => {
  const target = (
    await ctx.pool.query(
      "SELECT id,organization_policy FROM libraries WHERE content_type='book' LIMIT 1",
    )
  ).rows[0];
  const configured = {
    ...target.organization_policy,
    derivativeStorageLocationId: ctx.libraryStorageId,
  };
  await ctx.pool.query(
    "UPDATE libraries SET organization_policy=$2 WHERE id=$1",
    [target.id, configured],
  );
  const policy = await ctx.ctx.processing.getPolicy("books");
  await ctx.ctx.processing.updatePolicy("books", {
    sourceRetirement: policy.sourceRetirement,
  });
  expect(
    (
      await ctx.pool.query(
        "SELECT organization_policy FROM libraries WHERE id=$1",
        [target.id],
      )
    ).rows[0].organization_policy.derivativeStorageLocationId,
  ).toBe(ctx.libraryStorageId);
});

it("enforces revoked source hash permission at execution despite an earlier managed policy snapshot", async () => {
  await external("managed");
  const f = await arrive();
  expect(
    (await ctx.ctx.ingest.items.getById(f.id))!.policySnapshot!.storageMode,
  ).toBe("managed");
  await ctx.pool.query(
    "UPDATE storage_locations SET kind='external',hash_enabled=false WHERE id=$1",
    [ctx.ingestStorageId],
  );
  await worker();
  await until(
    async () => !!(await ctx.ctx.ingest.items.getById(f.id))?.terminalState,
  );
  const item = (await ctx.ctx.ingest.items.getById(f.id))!;
  expect(item.publicationState).toBe("unpublished");
  expect(item.terminalState).toBe("needs_attention");
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
  expect(
    (
      await ctx.pool.query(
        "SELECT item_id FROM ingestion_transfer_intents WHERE item_id=$1",
        [f.id],
      )
    ).rowCount,
  ).toBe(0);
});
