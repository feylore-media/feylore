import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { crc32, deflateSync } from "node:zlib";
import { beforeAll, afterAll, afterEach, expect, it } from "vitest";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import { IngestWatcher } from "../src/server/modules/ingest/watcher.js";
import { IngestionGroupService } from "../src/server/modules/ingest/group-service.js";
import type { GroupDefinition } from "../src/shared/ingestion-groups.js";
import { registry as executionRegistry } from "./helpers/execution-worker.js";

if (
  !process.env.FEYLORE_EXECUTION_TEST_URL ||
  !new URL(process.env.FEYLORE_EXECUTION_TEST_URL).pathname.includes("test")
)
  throw new Error("Isolated PostgreSQL required");
let ctx: IngestTestContext, watcher: IngestWatcher;
const workers: ChildProcess[] = [],
  reached = new Set<string>();
async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 280; i++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Group acceptance timeout");
}
async function worker(boundary = "", extraEnv: NodeJS.ProcessEnv = {}) {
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
        ...extraEnv,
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
  return (await ctx.ctx.ingest.items.getById(id))!;
}
async function cleanup(id: string) {
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT 1 FROM job_runs WHERE type='ingest.cleanup' AND operation_key=$1 AND status='completed'",
          ["cleanup:" + id],
        )
      ).rowCount,
  );
}
beforeAll(async () => {
  ctx = await createIngestTestContext("groups-" + randomUUID() + "@test.local");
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
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  "base64",
);
async function fixture(module: "audiobooks" | "music", companions = true) {
  await ctx.pool.query("UPDATE libraries SET content_type=$2 WHERE id=$1", [
    ctx.libraryId,
    module === "music" ? "music" : "audiobook",
  ]);
  const dir = randomUUID(),
    title = "Logical " + randomUUID();
  await fs.mkdir(path.join(ctx.ingestRoot, dir));
  const definition: GroupDefinition = {
    key: "declared",
    module,
    title,
    publication: "coordinated",
    artists: module === "music" ? ["Fixture Artist"] : [],
    members: [
      {
        name: "second.mp3",
        role: "content",
        disc: 2,
        track: 1,
        required: true,
      },
      { name: "first.mp3", role: "content", disc: 1, track: 1, required: true },
      { name: "cover.png", role: "artwork", required: true },
      { name: "metadata.json", role: "metadata", required: true },
    ],
  };
  if (!companions) definition.members = definition.members.slice(0, 2);
  await fs.writeFile(
    path.join(ctx.ingestRoot, dir, "feylore-ingest.json"),
    JSON.stringify(definition),
  );
  const files: { id: string; name: string; bytes: Buffer }[] = [];
  for (const member of definition.members) {
    const bytes =
      member.role === "content"
        ? buildTaggedMp3(member.name + " " + title, {
            album: title,
            artist: "Fixture Artist",
            disc: member.disc,
            track: member.track,
          })
        : member.role === "artwork"
          ? png
          : Buffer.from('{"source":"fixture"}');
    const full = path.join(ctx.ingestRoot, dir, member.name);
    await fs.writeFile(full, bytes);
    const result = await watcher.discover(full);
    files.push({ id: result!.item.id, name: member.name, bytes });
  }
  return { dir, title, definition, files };
}
it.each(["audiobooks", "music"] as const)(
  "publishes a declared %s group with ordered content, artwork and metadata",
  async (module) => {
    await worker();
    const f = await fixture(module);
    const items = await Promise.all(
      f.files.map(async (file) => {
        const item = await settled(file.id);
        expect(item.publicationState, item.error ?? "").toBe("published");
        await cleanup(file.id);
        expect(
          await fs.readFile(path.join(ctx.ingestRoot, f.dir, file.name)),
        ).toEqual(file.bytes);
        return item;
      }),
    );
    expect(new Set(items.map((i) => i.workId)).size).toBe(1);
    const work = items[0].workId,
      table = module === "music" ? "albums" : "audiobooks";
    expect(
      (
        await ctx.pool.query(
          `SELECT title,cover_file_id FROM ${table} WHERE id=$1`,
          [work],
        )
      ).rows[0],
    ).toMatchObject({ title: f.title, cover_file_id: items[2].fileId });
    const files = (
      await ctx.pool.query(
        "SELECT rf.role,rf.sort_order,r.id representation_id FROM representation_files rf JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 ORDER BY rf.sort_order",
        [work],
      )
    ).rows;
    expect(files.filter((row) => row.role === "content")).toHaveLength(2);
    expect(files.some((row) => row.role === "metadata")).toBe(true);
    if (module === "audiobooks") {
      expect(new Set(files.map((r) => r.representation_id)).size).toBe(1);
      const manifest = await ctx.ctx.playback.getPlaybackManifest(
        ctx.userId,
        files[0].representation_id,
      );
      expect(manifest.sources.map((s) => s.fileId)).toEqual([
        items[1].fileId,
        items[0].fileId,
      ]);
    } else {
      const tracks = (
        await ctx.pool.query(
          "SELECT disc_number,track_number FROM music_tracks WHERE album_id=$1 ORDER BY disc_number,track_number",
          [work],
        )
      ).rows;
      expect(tracks).toEqual([
        { disc_number: 1, track_number: 1 },
        { disc_number: 2, track_number: 1 },
      ]);
      const reps = [
        ...new Set(
          files
            .filter((r) => r.role === "content")
            .map((r) => r.representation_id),
        ),
      ];
      for (const rep of reps)
        expect(
          (await ctx.ctx.playback.getPlaybackManifest(ctx.userId, rep)).sources,
        ).toHaveLength(1);
      const assets = new Set(
        files
          .filter((r) => r.role !== "content")
          .map((r) => r.representation_id),
      );
      expect(assets.size).toBe(1);
      for (const rep of reps) expect(assets.has(rep)).toBe(false);
      await ctx.pool.query("DELETE FROM representations WHERE id=$1", [
        reps[0],
      ]);
      expect(
        await ctx.ctx.music.getPlaybackManifestsForAlbum(work!, ctx.userId),
      ).toHaveLength(1);
      const cover = await ctx.app.inject({
        method: "GET",
        url: `/api/v1/files/${items[2].fileId}/content`,
        headers: { cookie: ctx.cookie },
      });
      expect(cover.statusCode).toBe(200);
      expect(cover.rawPayload).toEqual(png);
    }
    expect(
      (
        await ctx.pool.query(
          "SELECT 1 FROM library_memberships WHERE user_id=$1 AND target_id=$2",
          [ctx.userId, work],
        )
      ).rowCount,
    ).toBe(1);
    for (const item of items)
      expect(
        (
          await ctx.pool.query(
            "SELECT DISTINCT stage FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
            [item.id],
          )
        ).rowCount,
      ).toBe(10);
  },
);

async function finish(f: Awaited<ReturnType<typeof fixture>>) {
  const items = [];
  for (const file of f.files) {
    const item = await settled(file.id);
    expect(item.publicationState, item.error ?? "").toBe("published");
    await cleanup(file.id);
    items.push(item);
  }
  return items;
}
it("adds an explicitly declared late companion without reprocessing completed media", async () => {
  await worker();
  const f = await fixture("audiobooks"),
    items = await finish(f);
  const attempts = (
    await ctx.pool.query(
      "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=ANY($1)",
      [f.files.map((v) => v.id)],
    )
  ).rows[0].n;
  const chunk = (name: string, data: Buffer) => {
    const h = Buffer.alloc(8);
    h.writeUInt32BE(data.length);
    h.write(name, 4);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc32(Buffer.concat([Buffer.from(name), data])));
    return Buffer.concat([h, data, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const bytes = Buffer.concat([
    png.subarray(0, 8),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(Buffer.from([0, 0, 255, 0, 255]))),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  f.definition.members.push({
    name: "late.png",
    role: "artwork",
    required: false,
  });
  await fs.writeFile(
    path.join(ctx.ingestRoot, f.dir, "feylore-ingest.json"),
    JSON.stringify(f.definition),
  );
  const file = path.join(ctx.ingestRoot, f.dir, "late.png");
  await fs.writeFile(file, bytes);
  const arrival = await watcher.discover(file),
    item = await settled(arrival!.item.id);
  expect(item.workId).toBe(items[0].workId);
  await cleanup(item.id);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=ANY($1)",
        [f.files.map((v) => v.id)],
      )
    ).rows[0].n,
  ).toBe(attempts);
  expect(
    (
      await ctx.pool.query("SELECT cover_file_id FROM audiobooks WHERE id=$1", [
        item.workId,
      ])
    ).rows[0].cover_file_id,
  ).toBe(items[2].fileId);
  expect(await fs.readFile(file)).toEqual(bytes);
});
it.each(["audiobooks", "music"] as const)(
  "reconciles simultaneously verified duplicate %s groups before coordinated publication",
  async (module) => {
    const f = await fixture(module, false);
    const table = module === "music" ? "albums" : "audiobooks";
    const copy = randomUUID();
    await fs.mkdir(path.join(ctx.ingestRoot, copy));
    await fs.writeFile(
      path.join(ctx.ingestRoot, copy, "feylore-ingest.json"),
      JSON.stringify(f.definition),
    );
    const duplicates: string[] = [];
    for (const file of f.files) {
      const full = path.join(ctx.ingestRoot, copy, file.name);
      await fs.writeFile(full, file.bytes);
      const result = await watcher.discover(full);
      duplicates.push(result!.item.id);
    }
    const first = await worker("group-member-waiting"),
      second = await worker("group-member-waiting");
    await until(
      async () =>
        (
          await ctx.pool.query(
            "SELECT id FROM job_runs WHERE correlation_id=ANY($1) AND status='running'",
            [[...duplicates, ...f.files.map((v) => v.id)]],
          )
        ).rows.filter((r) => reached.has(r.id)).length === 2,
    );
    expect(
      (await ctx.pool.query(`SELECT 1 FROM ${table} WHERE title=$1`, [f.title]))
        .rowCount,
    ).toBe(0);
    first.send("release");
    second.send("release");
    const original = await finish(f);
    for (const id of duplicates) {
      expect((await settled(id)).workId).toBe(original[0].workId);
      await cleanup(id);
    }
    expect(
      (await ctx.pool.query(`SELECT 1 FROM ${table} WHERE title=$1`, [f.title]))
        .rowCount,
    ).toBe(1);
    expect(
      (
        await ctx.pool.query(
          "SELECT 1 FROM ingestion_transfer_intents WHERE item_id=ANY($1) AND cleanup_state<>'completed'",
          [duplicates],
        )
      ).rowCount,
    ).toBe(0);
    if (module === "music")
      expect(
        (
          await ctx.pool.query("SELECT 1 FROM music_tracks WHERE album_id=$1", [
            original[0].workId,
          ])
        ).rowCount,
      ).toBe(2);
  },
);
it("rejects a shared chapter as proof of a different logical audiobook", async () => {
  await worker();
  const f = await fixture("audiobooks", false);
  await finish(f);
  const bad = randomUUID();
  await fs.mkdir(path.join(ctx.ingestRoot, bad));
  const def = { ...f.definition, members: f.definition.members.slice(0, 2) };
  await fs.writeFile(
    path.join(ctx.ingestRoot, bad, "feylore-ingest.json"),
    JSON.stringify(def),
  );
  const shared = path.join(ctx.ingestRoot, bad, "second.mp3");
  await fs.writeFile(shared, f.files[0].bytes);
  const a = await watcher.discover(shared);
  const changed = path.join(ctx.ingestRoot, bad, "first.mp3");
  await fs.writeFile(changed, buildTaggedMp3("Unrelated " + randomUUID()));
  await watcher.discover(changed);
  expect((await settled(a!.item.id)).publicationState).toBe("unpublished");
  expect(
    (await ctx.pool.query("SELECT 1 FROM audiobooks WHERE title=$1", [f.title]))
      .rowCount,
  ).toBe(1);
});
it.each(["after-finalization", "during-publication", "after-publication"])(
  "recovers group worker termination %s without duplicating the logical audiobook",
  async (boundary) => {
    const child = await worker(boundary),
      f = await fixture("audiobooks");
    let run: string | undefined;
    await until(async () => {
      const rows = (
        await ctx.pool.query(
          "SELECT id FROM job_runs WHERE type='ingest.process' AND correlation_id=ANY($1) AND status='running'",
          [f.files.map((v) => v.id)],
        )
      ).rows;
      run = rows.find((r) => reached.has(r.id))?.id;
      return !!run;
    });
    const visible = (
      await ctx.pool.query("SELECT 1 FROM audiobooks WHERE title=$1", [f.title])
    ).rowCount;
    expect(visible).toBe(boundary === "after-publication" ? 1 : 0);
    expect(
      (
        await ctx.pool.query(
          "SELECT 1 FROM ingest_items WHERE id=ANY($1) AND publication_state='published'",
          [f.files.map((v) => v.id)],
        )
      ).rowCount,
    ).toBe(boundary === "after-publication" ? 4 : 0);
    await stop(child, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
      [run],
    );
    await worker();
    const items = await finish(f);
    expect(new Set(items.map((i) => i.workId)).size).toBe(1);
    expect(
      (
        await ctx.pool.query("SELECT 1 FROM audiobooks WHERE title=$1", [
          f.title,
        ])
      ).rowCount,
    ).toBe(1);
    expect(
      (
        await ctx.pool.query(
          "SELECT 1 FROM representation_files WHERE file_id=ANY($1)",
          [items.map((i) => i.fileId)],
        )
      ).rowCount,
    ).toBe(4);
  },
  30_000,
);
it("requires explicit ownership for group reads and each late watched input", async () => {
  await worker();
  const f = await fixture("audiobooks");
  await finish(f);
  const id = (
    await ctx.pool.query(
      "SELECT group_id FROM ingestion_group_members WHERE item_id=$1",
      [f.files[0].id],
    )
  ).rows[0].group_id;
  await expect(
    new IngestionGroupService(ctx.ctx.db).read(id, randomUUID()),
  ).rejects.toMatchObject({ statusCode: 404 });
  await ctx.pool.query(
    "UPDATE ingest_roots SET owner_user_id=NULL WHERE id=$1",
    [ctx.ingestRootId],
  );
  try {
    await expect(
      watcher.discover(path.join(ctx.ingestRoot, f.dir, f.files[0].name)),
    ).rejects.toThrow("Explicit intake owner");
  } finally {
    await ctx.pool.query(
      "UPDATE ingest_roots SET owner_user_id=$2 WHERE id=$1",
      [ctx.ingestRootId, ctx.userId],
    );
  }
});
it("keeps unchanged grouped observations authoritative across overlapping watched roots", async () => {
  await worker();
  const f = await fixture("audiobooks", false),
    items = await finish(f),
    first = items[0];
  const before = (
    await ctx.pool.query(
      "SELECT group_id FROM ingestion_group_members WHERE item_id=$1",
      [first.id],
    )
  ).rows[0].group_id;
  const storage = randomUUID(),
    root = randomUUID();
  await ctx.pool.query(
    "INSERT INTO storage_locations(id,name,kind,root_path) VALUES($1,'Overlapping grouped intake','managed',$2)",
    [storage, path.join(ctx.ingestRoot, f.dir)],
  );
  await ctx.pool.query(
    "INSERT INTO ingest_roots(id,name,storage_location_id,owner_user_id,default_library_id,enabled,recursive) VALUES($1,'Overlapping grouped intake',$2,$3,$4,true,true)",
    [root, storage, ctx.userId, ctx.libraryId],
  );
  await ctx.ctx.files.loadStorageLocations();
  const repeated = await watcher.discover(
    path.join(ctx.ingestRoot, f.dir, f.files[0].name),
  );
  expect(repeated!.item.id).toBe(first.id);
  expect(repeated!.enqueued).toBe(false);
  const after = await ctx.ctx.ingest.items.getById(first.id);
  expect(after?.terminalState).toBeNull();
  expect(after?.publicationState).toBe("published");
  expect(
    (
      await ctx.pool.query(
        "SELECT group_id FROM ingestion_group_members WHERE item_id=$1",
        [first.id],
      )
    ).rows[0].group_id,
  ).toBe(before);
  expect(
    (
      await ctx.pool.query(
        "SELECT 1 FROM job_runs WHERE type='ingest.process' AND correlation_id=$1",
        [first.id],
      )
    ).rowCount,
  ).toBe(1);
});
it("publishes a standalone Music track without waiting for a declared album or discography", async () => {
  await ctx.pool.query(
    "UPDATE libraries SET content_type='music' WHERE id=$1",
    [ctx.libraryId],
  );
  await worker();
  const title = "Standalone " + randomUUID(),
    full = path.join(ctx.ingestRoot, randomUUID() + ".mp3"),
    bytes = buildTaggedMp3(title, { artist: "Standalone Artist" });
  await fs.writeFile(full, bytes);
  const arrival = await watcher.discover(full),
    item = await settled(arrival!.item.id);
  expect(item.workType).toBe("album");
  expect(item.publicationState, item.error ?? "").toBe("published");
  await cleanup(item.id);
  expect(
    (
      await ctx.pool.query("SELECT title FROM music_tracks WHERE album_id=$1", [
        item.workId,
      ])
    ).rows,
  ).toEqual([{ title }]);
  const response = await ctx.app.inject({
    method: "GET",
    url: `/api/v1/files/${item.fileId}/content`,
    headers: { cookie: ctx.cookie },
  });
  expect(response.statusCode).toBe(200);
  expect(response.rawPayload).toEqual(bytes);
  await expect(
    ctx.ctx.files.requireLibraryAccess(randomUUID(), item.fileId!),
  ).rejects.toThrow("Library membership required");
});

it("stabilizes browser groups and publishes incremental late tracks without replaying completed members", async () => {
  await ctx.pool.query(
    "UPDATE libraries SET content_type='music' WHERE id=$1",
    [ctx.libraryId],
  );
  await worker();
  const title = "Browser album " + randomUUID();
  const definition: GroupDefinition = {
    key: randomUUID(),
    module: "music",
    title,
    publication: "incremental",
    artists: ["Browser Artist"],
    members: [
      { name: "one.mp3", role: "content", track: 1, required: true },
      { name: "two.mp3", role: "content", track: 2, required: false },
    ],
  };
  const response = await ctx.app.inject({
    method: "POST",
    url: "/api/v1/ingest/groups",
    headers: { cookie: ctx.cookie },
    payload: { libraryId: ctx.libraryId, definition },
  });
  expect(response.statusCode).toBe(200);
  const group = response.json().data;
  const groupDestinations = await ctx.app.inject({
    method: "GET",
    url: `/api/v1/ingest/upload-destinations?filename=one.mp3&groupId=${group.id}`,
    headers: { cookie: ctx.cookie },
  });
  expect(groupDestinations.statusCode).toBe(200);
  expect(groupDestinations.json().data).toEqual([
    expect.objectContaining({ id: ctx.libraryId, module: "music" }),
  ]);
  const conflictingLibrary = await ctx.ctx.libraries.create({
    name: "Conflicting group destination " + randomUUID(),
    contentType: "music",
    storageLocationId: ctx.libraryStorageId,
  });
  const conflictBoundary = "conflict-" + randomUUID();
  const conflict = await ctx.app.inject({
    method: "POST",
    url: `/api/v1/ingest/upload?groupId=${group.id}&targetLibraryId=${conflictingLibrary}`,
    headers: {
      cookie: ctx.cookie,
      "content-type": `multipart/form-data; boundary=${conflictBoundary}`,
    },
    payload: `--${conflictBoundary}--\r\n`,
  });
  expect(conflict.statusCode).toBe(422);
  expect(conflict.json().error.code).toBe("UPLOAD_DESTINATION_INVALID");
  async function upload(name: string) {
    const boundary = "test-" + randomUUID(),
      bytes = buildTaggedMp3(name + title, {
        album: title,
        artist: "Browser Artist",
      });
    const result = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/ingest/upload?groupId=${group.id}`,
      headers: {
        cookie: ctx.cookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: audio/mpeg\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    expect(result.statusCode, result.body).toBe(202);
    return (
      await ctx.pool.query(
        "SELECT id FROM ingest_items WHERE batch_id=$1 AND original_filename=$2",
        [group.batch_id, name],
      )
    ).rows[0].id as string;
  }
  const first = await upload("one.mp3"),
    published = await settled(first);
  expect(published.publicationState, published.error ?? "").toBe("published");
  const before = (
    await ctx.pool.query(
      "SELECT count(*) n FROM ingestion_stage_attempts WHERE item_id=$1",
      [first],
    )
  ).rows[0].n;
  const second = await upload("two.mp3"),
    later = await settled(second);
  expect(later.publicationState, later.error ?? "").toBe("published");
  expect(later.workId).toBe(published.workId);
  expect(
    (
      await ctx.pool.query(
        "SELECT track_number FROM music_tracks WHERE album_id=$1 ORDER BY track_number",
        [later.workId],
      )
    ).rows,
  ).toEqual([{ track_number: 1 }, { track_number: 2 }]);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*) n FROM ingestion_stage_attempts WHERE item_id=$1",
        [first],
      )
    ).rows[0].n,
  ).toBe(before);
  await cleanup(first);
  await cleanup(second);
});

it("groups declared disc directories with repeated basenames without inferring neighboring files", async () => {
  await ctx.pool.query(
    "UPDATE libraries SET content_type='audiobook' WHERE id=$1",
    [ctx.libraryId],
  );
  await worker();
  const dir = randomUUID(),
    title = "Nested discs " + randomUUID(),
    members = [
      {
        name: "Disc 1/01.mp3",
        role: "content",
        disc: 1,
        track: 1,
        required: true,
      },
      {
        name: "Disc 2/01.mp3",
        role: "content",
        disc: 2,
        track: 1,
        required: true,
      },
    ];
  await fs.mkdir(path.join(ctx.ingestRoot, dir), { recursive: true });
  await fs.writeFile(
    path.join(ctx.ingestRoot, dir, "feylore-ingest.json"),
    JSON.stringify({ key: "book", module: "audiobooks", title, members }),
  );
  const ids: string[] = [];
  for (const m of members) {
    const full = path.join(ctx.ingestRoot, dir, m.name);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(
      full,
      buildTaggedMp3(title + m.disc, { disc: m.disc, track: 1 }),
    );
    ids.push((await watcher.discover(full))!.item.id);
  }
  const items = await Promise.all(ids.map(settled));
  for (const item of items) {
    expect(item.publicationState, item.error ?? "").toBe("published");
    await cleanup(item.id);
  }
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  const rep = (
    await ctx.pool.query(
      "SELECT representation_id FROM representation_files WHERE file_id=$1",
      [items[0].fileId],
    )
  ).rows[0].representation_id;
  expect(
    (await ctx.ctx.playback.getPlaybackManifest(ctx.userId, rep)).sources.map(
      (s) => s.fileId,
    ),
  ).toEqual(items.map((i) => i.fileId));
});

it("recovers a killed intake worker from its durable group request and corrects an unbound browser member explicitly", async () => {
  await ctx.pool.query(
    "UPDATE libraries SET content_type='audiobook' WHERE id=$1",
    [ctx.libraryId],
  );
  const title = "Browser discs " + randomUUID(),
    names = ["Disc 1/01.mp3", "Disc 2/01.mp3"];
  const response = await ctx.app.inject({
    method: "POST",
    url: "/api/v1/ingest/groups",
    headers: { cookie: ctx.cookie },
    payload: {
      libraryId: ctx.libraryId,
      definition: {
        key: randomUUID(),
        module: "audiobooks",
        title,
        members: names.map((name, i) => ({
          name,
          role: "content",
          disc: i + 1,
          track: 1,
          required: true,
        })),
      },
    },
  });
  expect(response.statusCode).toBe(200);
  const group = response.json().data,
    uploadId = randomUUID(),
    storage = await ctx.ctx.ingest.getUploadStorageLocationId();
  const stored = await ctx.ctx.ingest.storeUploadFile({
    uploadId,
    storageLocationId: storage!,
    filename: "01.mp3",
    data: buildTaggedMp3(title + " one"),
  });
  ctx.ctx.jobs.execution.registry.register(
    executionRegistry().get("test.execution"),
  );
  const child = await worker("before-group-attach");
  const run = await ctx.ctx.jobs.enqueue("test.execution", {
    mode: "intake",
    intake: {
      uploadId,
      storageLocationId: storage!,
      relativePath: stored.relativePath,
      originalFilename: stored.safeName,
      size: stored.size,
      checksum: stored.checksum,
      userId: ctx.userId,
      targetLibraryId: ctx.libraryId,
      groupId: group.id,
      memberName: names[0],
    },
  });
  await until(() => reached.has(run));
  const first = (
    await ctx.pool.query(
      "SELECT i.id,a.evidence FROM ingest_items i JOIN ingestion_artifacts a ON a.item_id=i.id AND a.artifact_key='intake-source' WHERE i.source_path=$1 AND i.source_storage_location_id=$2",
      [stored.relativePath, storage],
    )
  ).rows[0];
  expect(first.evidence.group).toEqual({ id: group.id, name: names[0] });
  expect(
    (
      await ctx.pool.query(
        "SELECT 1 FROM ingestion_group_members WHERE item_id=$1",
        [first.id],
      )
    ).rowCount,
  ).toBe(0);
  await stop(child, true);
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [run],
  );
  await worker("", { FEYLORE_TEST_RECOVER_INTAKE: "true" });
  await until(
    async () =>
      !!(await ctx.ctx.ingest.items.getById(first.id))?.policySnapshot,
  );
  const boundary = "nested-" + randomUUID(),
    bytes = buildTaggedMp3(title + " two");
  const invalid = await ctx.app.inject({
    method: "POST",
    url: `/api/v1/ingest/upload?groupId=${group.id}`,
    headers: {
      cookie: ctx.cookie,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="01.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
  expect(invalid.statusCode).toBe(403);
  expect(
    (
      await ctx.pool.query(
        "SELECT 1 FROM ingestion_artifacts WHERE artifact_key='intake-source' AND evidence->'group'->>'id'=$1 AND evidence->'group'->>'name'='01.mp3'",
        [group.id],
      )
    ).rowCount,
  ).toBe(0);
  const explicit = await ctx.app.inject({
    method: "POST",
    url: `/api/v1/ingest/upload?groupId=${group.id}&memberName=${encodeURIComponent(names[1]!)}`,
    headers: {
      cookie: ctx.cookie,
      "content-type": `multipart/form-data; boundary=${boundary}`,
    },
    payload: Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="01.mp3"\r\nContent-Type: audio/mpeg\r\n\r\n`,
      ),
      bytes,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]),
  });
  expect(explicit.statusCode, explicit.body).toBe(202);
  const explicitId = explicit.json().data.ingestItemIds[0] as string;
  const items = await Promise.all([first.id, explicitId].map(settled));
  for (const item of items) {
    expect(item.publicationState, item.error ?? "").toBe("published");
    await cleanup(item.id);
  }
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
}, 60_000);
