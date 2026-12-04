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
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { registry, task } from "./helpers/execution-worker.js";
import { JobService } from "../src/server/modules/jobs/service.js";
import { groupBinding } from "../src/server/modules/ingest/group-service.js";
import { buildAvi } from "./fixtures/video/build-video.js";
import type { GroupDefinition } from "../src/shared/ingestion-groups.js";
import JSZip from "jszip";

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
  throw new Error("Automatic grouping acceptance timeout");
}
async function worker(boundary = "", recoverIntake = false) {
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
        FEYLORE_TEST_RECOVER_INTAKE: String(recoverIntake),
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

let producer: JobService;
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  "base64",
);
beforeAll(async () => {
  ctx = await createIngestTestContext(
    "automatic-" + randomUUID() + "@test.local",
  );
  watcher = new IngestWatcher(ctx.ctx.ingest, ctx.ctx.db, ctx.ctx.files);
  producer = new JobService(
    ctx.ctx.db,
    process.env.FEYLORE_EXECUTION_TEST_URL!,
    registry(),
  );
  await producer.start();
});
afterEach(async () => {
  for (const child of workers) await stop(child);
  workers.length = 0;
});
afterAll(async () => {
  await watcher?.stop();
  await producer?.stop();
  await destroyIngestTestContext(ctx);
});
async function moduleLibrary(module: GroupDefinition["module"]) {
  await ctx.pool.query(
    "UPDATE libraries SET content_type=$2,intended_domain=$3 WHERE id=$1",
    [
      ctx.libraryId,
      ["audiobooks", "podcasts"].includes(module)
        ? "audiobook"
        : ["ttrpg", "books", "comics"].includes(module)
          ? "book"
          : module,
      module === "books"
        ? "book"
        : module === "audiobooks"
          ? "audiobook"
          : module,
    ],
  );
}
async function directory(files: Record<string, Buffer>) {
  const base = path.join(ctx.ingestRoot, randomUUID());
  await fs.mkdir(base);
  for (const [name, bytes] of Object.entries(files)) {
    const full = path.join(base, ...name.split("/"));
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, bytes);
  }
  return { base, files };
}
async function discover(
  f: Awaited<ReturnType<typeof directory>>,
  name: string,
) {
  return (await watcher.discover(path.join(f.base, ...name.split("/"))))!.item
    .id;
}
async function all(
  f: Awaited<ReturnType<typeof directory>>,
  names = Object.keys(f.files),
) {
  return Promise.all(
    (await Promise.all(names.map((n) => discover(f, n)))).map(settled),
  );
}
async function content(workId: string) {
  return (
    await ctx.pool.query(
      "SELECT f.*,rf.sort_order,rf.role,r.id representation_id FROM files f JOIN representation_files rf ON rf.file_id=f.id JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 ORDER BY rf.sort_order,rf.role,f.id",
      [workId],
    )
  ).rows;
}
async function retained(f: Awaited<ReturnType<typeof directory>>) {
  for (const [name, bytes] of Object.entries(f.files))
    expect(await fs.readFile(path.join(f.base, ...name.split("/")))).toEqual(
      bytes,
    );
}
async function boundaryReached(ids: string[]) {
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT id FROM job_runs WHERE correlation_id=ANY($1::uuid[]) AND id=ANY($2::uuid[])",
          [ids, [...reached]],
        )
      ).rowCount,
  );
}
it("groups a Book with named cover and metadata while preserving embedded identity", async () => {
  await moduleLibrary("books");
  await worker();
  const title = "Embedded " + randomUUID();
  const f = await directory({
    "opaque.epub": await buildMinimalEpub({ title, authors: ["Book Author"] }),
    "opaque.png": png,
    "opaque.json": Buffer.from('{"notes":"Owned sidecar"}'),
  });
  const items = await all(f, ["opaque.png", "opaque.epub", "opaque.json"]);
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  const book = (
    await ctx.pool.query("SELECT title,cover_file_id FROM books WHERE id=$1", [
      items[0]!.workId,
    ])
  ).rows[0];
  expect(book.title).toBe(title);
  expect(book.cover_file_id).toBe(items[0]!.fileId);
  const files = await content(items[0]!.workId!);
  expect(new Set(files.map((f) => f.representation_id)).size).toBe(1);
  expect(files.map((f) => f.role).sort()).toEqual([
    "artwork",
    "content",
    "metadata",
  ]);
  expect(
    (await groupBinding(ctx.pool, items[0]!.id))!.definition.inference
      ?.strategy,
  ).toBe("publication.companions");
  await retained(f);
});
it("groups an audiobook using album identity, ordered nested discs and embedded chapters", async () => {
  await moduleLibrary("audiobooks");
  await worker();
  const title = "Audio " + randomUUID();
  const f = await directory({
    "CD2/01 - Second.mp3": buildTaggedMp3("Second", {
      album: title,
      artist: "Author",
      track: 1,
    }),
    "CD1/01 - First.mp3": buildTaggedMp3("First", {
      album: title,
      artist: "Author",
      track: 1,
      chapters: [{ title: "Opening", startSeconds: 0, endSeconds: 1 }],
    }),
    "folder.png": png,
  });
  const items = await all(f);
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  const files = (await content(items[0]!.workId!)).filter(
    (f) => f.role === "content",
  );
  expect(files).toHaveLength(2);
  expect(new Set(files.map((f) => f.representation_id)).size).toBe(1);
  const ordered = (
    await ctx.pool.query(
      "SELECT i.original_filename,gm.disc_number FROM ingestion_group_members gm JOIN ingest_items i ON i.id=gm.item_id WHERE gm.group_id=$1 AND gm.role='content' ORDER BY gm.disc_number,gm.track_number",
      [(await groupBinding(ctx.pool, items[0]!.id))!.id],
    )
  ).rows;
  expect(ordered.map((r) => r.disc_number)).toEqual([1, 2]);
  expect(
    (
      await ctx.pool.query("SELECT title FROM audiobooks WHERE id=$1", [
        items[0]!.workId,
      ])
    ).rows[0].title,
  ).toBe(title);
  expect(
    (
      await ctx.pool.query(
        "SELECT payload FROM file_technical_metadata WHERE file_id=ANY($1::uuid[])",
        [files.map((f) => f.id)],
      )
    ).rows.some((r) => r.payload.chapters?.[0]?.title === "Opening"),
  ).toBe(true);
  await retained(f);
});
it("groups audiobook tracks with a common embedded book title and author when no album tag exists", async () => {
  await moduleLibrary("audiobooks");
  await worker();
  const title = "Embedded book " + randomUUID();
  const f = await directory({
    "01.mp3": buildTaggedMp3(title, { artist: "Book Author", track: 1 }),
    "02.mp3": buildTaggedMp3(title, { artist: "Book Author", track: 2 }),
  });
  const items = await all(f);
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  expect(
    (await content(items[0]!.workId!)).filter((f) => f.role === "content"),
  ).toHaveLength(2);
  await retained(f);
});

it("publishes Music albums independently and attaches album-named artwork", async () => {
  await moduleLibrary("music");
  await worker();
  const a = "AlbumA " + randomUUID(),
    b = "AlbumB " + randomUUID();
  const f = await directory({
    "01 - A.mp3": buildTaggedMp3("A", {
      album: a,
      albumArtist: "Album Artist",
      artist: "Guest",
      track: 1,
      disc: 1,
    }),
    "02 - A.mp3": buildTaggedMp3("A2", {
      album: a,
      albumArtist: "Album Artist",
      artist: "Guest Two",
      track: 2,
      disc: 2,
    }),
    "01 - B.mp3": buildTaggedMp3("B", {
      album: b,
      albumArtist: "Other Artist",
      track: 1,
    }),
    [a + ".png"]: png,
  });
  const first = await settled(await discover(f, "02 - A.mp3"));
  expect(
    (
      await ctx.pool.query("SELECT title FROM albums WHERE id=$1", [
        first.workId,
      ])
    ).rows[0].title,
  ).toBe(a);
  const rest = await all(f, ["01 - A.mp3", "01 - B.mp3", a + ".png"]);
  expect(rest[0]!.workId).toBe(first.workId);
  expect(rest[1]!.workId).not.toBe(first.workId);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM music_tracks WHERE album_id=$1",
        [first.workId],
      )
    ).rows[0].n,
  ).toBe(2);
  expect(
    (
      await ctx.pool.query("SELECT cover_file_id FROM albums WHERE id=$1", [
        first.workId,
      ])
    ).rows[0].cover_file_id,
  ).toBe(rest[2]!.fileId);
  await retained(f);
});
it("groups movie parts with subtitles and artwork without merging a neighboring movie", async () => {
  await moduleLibrary("movies");
  await worker();
  const title = "Movie " + randomUUID();
  const base = title + " (2026)";
  const f = await directory({
    [base + ".Part2.avi"]: buildAvi(2),
    [base + ".Part1.avi"]: buildAvi(1),
    [base + ".en.srt"]: Buffer.from(
      "1\n00:00:00,000 --> 00:00:01,000\nSubtitle",
    ),
    [base + ".png"]: png,
    ["Other " + randomUUID() + " (2025).avi"]: buildAvi(3),
  });
  const names = Object.keys(f.files);
  const items = await all(f);
  expect(items[0]!.workId).toBe(items[1]!.workId);
  expect(items[2]!.workId).toBe(items[0]!.workId);
  expect(items[4]!.workId).not.toBe(items[0]!.workId);
  const rows = (await content(items[0]!.workId!)).filter(
    (f) => f.role === "content",
  );
  expect(rows).toHaveLength(2);
  expect(rows[0].sort_order).toBeLessThan(rows[1].sort_order);
  expect(
    (
      await ctx.pool.query("SELECT title FROM movies WHERE id=$1", [
        items[0]!.workId,
      ])
    ).rows[0].title,
  ).toBe(title);
  expect(names).toHaveLength(5);
  await retained(f);
});
it("groups TV per episode, including multipart episodes, without a season barrier", async () => {
  await moduleLibrary("tv");
  await worker();
  const show = "Show " + randomUUID();
  const f = await directory({
    [show + ".S01E01 - Opening.Part1.avi"]: buildAvi(1),
    [show + ".S01E01 - Opening.Part2.avi"]: buildAvi(2),
    [show + ".S01E02 - Next.avi"]: buildAvi(3),
    [show + ".S01E01 - Opening.en.srt"]: Buffer.from(
      "1\n00:00:00,000 --> 00:00:01,000\nSubtitle",
    ),
  });
  const names = Object.keys(f.files),
    second = await settled(await discover(f, names[2]!));
  expect(second.workType).toBe("tv_episode");
  const rest = await all(f, [names[0]!, names[1]!, names[3]!]);
  expect(rest[0]!.workId).toBe(rest[1]!.workId);
  expect(rest[0]!.workId).not.toBe(second.workId);
  const episodes = (
    await ctx.pool.query(
      "SELECT ep.show_id,s.season_number,ep.episode_number FROM tv_episodes ep JOIN tv_seasons s ON s.id=ep.season_id WHERE ep.id=ANY($1)",
      [[rest[0]!.workId, second.workId]],
    )
  ).rows;
  expect(new Set(episodes.map((e) => e.show_id)).size).toBe(1);
  expect(episodes.map((e) => e.episode_number).sort()).toEqual([1, 2]);
  await retained(f);
});
it("groups local Podcast episodes and show artwork while publishing ready episodes incrementally", async () => {
  await moduleLibrary("podcasts");
  await worker();
  const show = "Podcast " + randomUUID();
  const f = await directory({
    "first.mp3": buildTaggedMp3("First", { album: show, track: 1, year: 2026 }),
    "next.mp3": buildTaggedMp3("Next", { album: show, track: 2, year: 2026 }),
    "show.png": png,
  });
  const cover = await discover(f, "show.png"),
    second = await settled(await discover(f, "next.mp3"));
  expect(second.publicationState).toBe("published");
  const first = await settled(await discover(f, "first.mp3")),
    art = await settled(cover);
  const rows = (
    await ctx.pool.query(
      "SELECT ep.show_id,sh.cover_file_id,sh.local_owner_id FROM podcast_episodes ep JOIN podcast_shows sh ON sh.id=ep.show_id WHERE ep.id=ANY($1::uuid[])",
      [[first.workId, second.workId]],
    )
  ).rows;
  expect(new Set(rows.map((r) => r.show_id)).size).toBe(1);
  expect(
    rows.every(
      (r) => r.cover_file_id === art.fileId && r.local_owner_id === ctx.userId,
    ),
  ).toBe(true);
  await retained(f);
});
it("groups a TTRPG publication with named maps and nested associated assets", async () => {
  await moduleLibrary("ttrpg");
  await worker();
  const title = "Adventure " + randomUUID();
  const f = await directory({
    "Adventure.epub": await buildMinimalEpub({ title }),
    "Adventure - Map.pdf": Buffer.from("%PDF-1.4\nFixture map\n%%EOF"),
    "Adventure.assets/map.png": png,
    "Adventure.json": Buffer.from('{"notes":"TTRPG asset"}'),
  });
  const items = await all(f);
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  expect(
    (await content(items[0]!.workId!)).filter((r) => r.role === "asset"),
  ).toHaveLength(2);
  expect(
    (
      await ctx.pool.query(
        "SELECT resource_type FROM ttrpg_publication_contexts WHERE book_id=$1 AND user_id=$2",
        [items[0]!.workId, ctx.userId],
      )
    ).rows[0].resource_type,
  ).toBe("adventure");
  expect(
    (
      await ctx.pool.query("SELECT title FROM books WHERE id=$1", [
        items[0]!.workId,
      ])
    ).rows[0].title,
  ).toBe(title);
  await retained(f);
});
it("reviews an ambiguous optional cover without blocking unrelated valid publications", async () => {
  await moduleLibrary("books");
  await worker();
  const f = await directory({
    "one.epub": await buildMinimalEpub({
      title: "One " + randomUUID(),
      authors: ["One"],
    }),
    "two.epub": await buildMinimalEpub({
      title: "Two " + randomUUID(),
      authors: ["Two"],
    }),
    "cover.png": png,
  });
  const cover = await discover(f, "cover.png");
  const review = (await ctx.ctx.ingest.items.getById(cover))!;
  expect(review.terminalState).toBe("needs_attention");
  expect(review.error).toBe(
    "automatic_grouping:unmatched_or_ambiguous_companion",
  );
  const items = await all(f, ["one.epub", "two.epub"]);
  expect(items[0]!.workId).not.toBe(items[1]!.workId);
  expect(await groupBinding(ctx.pool, cover)).toBeUndefined();
  await retained(f);
});
it("reconciles a companion discovered before its primary and repeated discovery remains idempotent", async () => {
  await moduleLibrary("books");
  await worker();
  const f = await directory({ "late.png": png });
  const cover = await discover(f, "late.png");
  expect((await ctx.ctx.ingest.items.getById(cover))!.terminalState).toBe(
    "needs_attention",
  );
  const bytes = await buildMinimalEpub({ title: "Late " + randomUUID() });
  await fs.writeFile(path.join(f.base, "late.epub"), bytes);
  f.files["late.epub"] = bytes;
  const primary = await settled(await discover(f, "late.epub")),
    associated = await settled(cover);
  expect(associated.workId).toBe(primary.workId);
  expect(
    (await watcher.discover(path.join(f.base, "late.png")))!.enqueued,
  ).toBe(false);
  expect((await ctx.ctx.ingest.items.getById(cover))!.retryCount).toBe(1);
  await retained(f);
});
it("appends late earlier audiobook discs without replaying completed members", async () => {
  await moduleLibrary("audiobooks");
  await worker();
  const title = "Late audio " + randomUUID();
  const f = await directory({
    "CD2/02 - Later.mp3": buildTaggedMp3("Later", {
      album: title,
      artist: "Author",
      track: 2,
    }),
  });
  const first = await settled(await discover(f, "CD2/02 - Later.mp3"));
  const before = (
    await ctx.pool.query(
      "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=$1",
      [first.id],
    )
  ).rows[0].n;
  const bytes = buildTaggedMp3("Earlier", {
    album: title,
    artist: "Author",
    track: 1,
  });
  await fs.mkdir(path.join(f.base, "CD1"));
  await fs.writeFile(path.join(f.base, "CD1/01 - Earlier.mp3"), bytes);
  f.files["CD1/01 - Earlier.mp3"] = bytes;
  const late = await settled(await discover(f, "CD1/01 - Earlier.mp3"));
  expect(late.workId).toBe(first.workId);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=$1",
        [first.id],
      )
    ).rows[0].n,
  ).toBe(before);
  const files = (await content(first.workId!)).filter(
    (r) => r.role === "content",
  );
  expect(files).toHaveLength(2);
  expect(files[0].id).toBe(late.fileId);
  await retained(f);
});
it("reconciles concurrent byte duplicates through the existing publication boundary", async () => {
  await moduleLibrary("books");
  await worker();
  const bytes = await buildMinimalEpub({ title: "Duplicate " + randomUUID() });
  const f = await directory({ "copy1.epub": bytes, "copy2.epub": bytes });
  const items = await all(f);
  expect(items[0]!.workId).toBe(items[1]!.workId);
  expect(items[0]!.fileId).toBe(items[1]!.fileId);
  expect(
    (await content(items[0]!.workId!)).filter((r) => r.role === "content"),
  ).toHaveLength(1);
  await retained(f);
});
it("does not merge numbered tracks on directory adjacency and accepts an explicit correction", async () => {
  await moduleLibrary("audiobooks");
  await worker();
  const f = await directory({
    "01 - First.mp3": buildTaggedMp3("Chapter 1", { track: 1 }),
    "02 - Second.mp3": buildTaggedMp3("Chapter 2", { track: 2 }),
  });
  const ids = await Promise.all(
    Object.keys(f.files).map((n) => discover(f, n)),
  );
  for (const id of ids)
    expect((await ctx.ctx.ingest.items.getById(id))!.terminalState).toBe(
      "needs_attention",
    );
  const definition: GroupDefinition = {
    key: "corrected",
    module: "audiobooks",
    title: "Explicit " + randomUUID(),
    artists: ["Fixture Author"],
    publication: "coordinated",
    members: Object.keys(f.files).map((name, i) => ({
      name,
      role: "content",
      required: true,
      track: i + 1,
    })),
  };
  await fs.writeFile(
    path.join(f.base, "feylore-ingest.json"),
    JSON.stringify(definition),
  );
  const corrected = await all(f);
  expect(new Set(corrected.map((i) => i.workId)).size).toBe(1);
  expect(
    (await groupBinding(ctx.pool, corrected[0]!.id))!.definition.inference,
  ).toBeUndefined();
  await retained(f);
});
it("bounds discovery in a large flat directory while publishing an independently valid Book", async () => {
  await moduleLibrary("books");
  await worker();
  const f = await directory({
    "primary.epub": await buildMinimalEpub({
      title: "Bounded " + randomUUID(),
    }),
  });
  for (let i = 0; i < 257; i++)
    await fs.writeFile(path.join(f.base, "unknown" + i + ".txt"), "x");
  const item = await settled(await discover(f, "primary.epub"));
  const group = (await groupBinding(ctx.pool, item.id))!;
  expect(group.definition.members).toHaveLength(1);
  expect(group.definition.inference!.evidence).toContain(
    "bounded_partial_window",
  );
  await retained(f);
});
it("honors disabled automatic grouping in the persisted effective policy", async () => {
  await moduleLibrary("books");
  const previous = await ctx.ctx.processing.getPolicy("books");
  await ctx.ctx.processing.updatePolicy("books", { automaticGrouping: false });
  try {
    await worker();
    const f = await directory({
      "plain.epub": await buildMinimalEpub({
        title: "No automatic " + randomUUID(),
      }),
      "plain.png": png,
    });
    const primary = await settled(await discover(f, "plain.epub"));
    expect(await groupBinding(ctx.pool, primary.id)).toBeUndefined();
    expect(primary.policySnapshot!.processing).toMatchObject({
      automaticGrouping: false,
    });
    await retained(f);
  } finally {
    await ctx.ctx.processing.updatePolicy("books", {
      automaticGrouping: previous.automaticGrouping ?? true,
    });
  }
});
it("recovers interrupted inferred group publication without duplicate canonical records", async () => {
  await moduleLibrary("audiobooks");
  const child = await worker("during-publication");
  const title = "Recovery " + randomUUID();
  const f = await directory({
    "01.mp3": buildTaggedMp3("Opening", {
      album: title,
      artist: "Author",
      track: 1,
    }),
    "02.mp3": buildTaggedMp3("Closing", {
      album: title,
      artist: "Author",
      track: 2,
    }),
  });
  const ids = await Promise.all(
    Object.keys(f.files).map((n) => discover(f, n)),
  );
  await boundaryReached(ids);
  expect(
    (await ctx.pool.query("SELECT id FROM audiobooks WHERE title=$1", [title]))
      .rowCount,
  ).toBe(0);
  await stop(child, true);
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=ANY($1::uuid[]) AND status='running'",
    [ids],
  );
  await worker();
  const items = await Promise.all(ids.map(settled));
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  expect(
    (await ctx.pool.query("SELECT id FROM audiobooks WHERE title=$1", [title]))
      .rowCount,
  ).toBe(1);
  await retained(f);
}, 30000);
it("restores the persisted inference plan after termination before member attachment", async () => {
  await moduleLibrary("books");
  const child = await worker("before-group-attach");
  const f = await directory({
    "primary.epub": await buildMinimalEpub({
      title: "Intake recovery " + randomUUID(),
    }),
    "primary.png": png,
  });
  const relative = path
    .relative(ctx.ingestRoot, path.join(f.base, "primary.epub"))
    .split(path.sep)
    .join("/");
  const run = await producer.enqueue(task, {
    mode: "watched-intake",
    watched: {
      ingestRootId: ctx.ingestRootId,
      storageLocationId: ctx.ingestStorageId,
      relativePath: relative,
      originalFilename: "primary.epub",
    },
  });
  await until(() => reached.has(run));
  const item = (
    await ctx.pool.query(
      "SELECT id FROM ingest_items WHERE source_storage_location_id=$1 AND source_path=$2",
      [ctx.ingestStorageId, relative],
    )
  ).rows[0];
  expect(
    (
      await ctx.pool.query(
        "SELECT evidence FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='intake-source'",
        [item.id],
      )
    ).rows[0].evidence.groupPlan.definition.inference.version,
  ).toBe(1);
  await stop(child, true);
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [run],
  );
  await worker("", true);
  const primary = await settled(item.id),
    cover = await settled(await discover(f, "primary.png"));
  expect(primary.workId).toBe(cover.workId);
  await retained(f);
}, 30000);

it("groups browser uploads by embedded album evidence and original names within the authorized upload batch", async () => {
  await moduleLibrary("audiobooks");
  await worker();
  const uploadId = randomUUID(),
    storageLocationId = (await ctx.ctx.ingest.getUploadStorageLocationId())!,
    title = "Upload " + randomUUID();
  const ids: string[] = [];
  for (const [filename, data] of [
    ["folder.png", png],
    [
      "01.mp3",
      buildTaggedMp3("First", { album: title, artist: "Author", track: 1 }),
    ],
    [
      "02.mp3",
      buildTaggedMp3("Second", { album: title, artist: "Author", track: 2 }),
    ],
  ] as const) {
    const stored = await ctx.ctx.ingest.storeUploadFile({
      uploadId,
      filename,
      data,
      storageLocationId,
    });
    const result = await ctx.ctx.ingest.reconcileUpload({
      uploadId,
      storageLocationId,
      relativePath: stored.relativePath,
      originalFilename: stored.safeName,
      size: stored.size,
      checksum: stored.checksum,
      userId: ctx.userId,
      targetLibraryId: ctx.libraryId,
    });
    ids.push(result.item.id);
  }
  const items = await Promise.all(ids.map(settled));
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  expect(
    (await content(items[0]!.workId!)).filter((f) => f.role === "content"),
  ).toHaveLength(2);
  expect((await groupBinding(ctx.pool, ids[0]!))!.role).toBe("artwork");
});

it("automatically groups owned ZIP contents through the ordinary child pipeline", async () => {
  await moduleLibrary("audiobooks");
  await worker();
  const title = "Transport " + randomUUID(),
    zip = new JSZip();
  zip.file(
    "Album/CD2/01.mp3",
    buildTaggedMp3("Second", { album: title, artist: "Author", track: 1 }),
  );
  zip.file(
    "Album/CD1/01.mp3",
    buildTaggedMp3("First", { album: title, artist: "Author", track: 1 }),
  );
  zip.file("Album/folder.png", png);
  const f = await directory({
    "album.zip": await zip.generateAsync({ type: "nodebuffer" }),
  });
  const id = await discover(f, "album.zip");
  await until(
    async () =>
      (await ctx.ctx.ingest.items.getById(id))?.status === "completed",
  );
  const children = (
    await ctx.pool.query(
      "SELECT id FROM ingest_items WHERE parent_item_id=$1 ORDER BY original_filename",
      [id],
    )
  ).rows;
  expect(children).toHaveLength(3);
  const items = await Promise.all(children.map((c) => settled(c.id)));
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  const group = (await groupBinding(ctx.pool, items[0]!.id))!;
  expect(
    group.definition.members
      .filter((m) => m.role === "content")
      .map((m) => m.disc),
  ).toEqual([1, 2]);
  await retained(f);
});

it("keeps explicit definitions authoritative even when embedded grouping evidence disagrees", async () => {
  await moduleLibrary("audiobooks");
  await worker();
  const title = "Declared " + randomUUID();
  const definition: GroupDefinition = {
    key: "explicit",
    module: "audiobooks",
    title,
    artists: ["Declared Author"],
    publication: "coordinated",
    members: [
      { name: "02.mp3", role: "content", required: true, track: 1 },
      { name: "01.mp3", role: "content", required: true, track: 2 },
    ],
  };
  const f = await directory({
    "01.mp3": buildTaggedMp3("First", {
      album: "Different Album",
      artist: "A",
      track: 1,
    }),
    "02.mp3": buildTaggedMp3("Second", {
      album: "Another Album",
      artist: "B",
      track: 2,
    }),
    "feylore-ingest.json": Buffer.from(JSON.stringify(definition)),
  });
  const items = await all(f, ["01.mp3", "02.mp3"]);
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  expect((await groupBinding(ctx.pool, items[0]!.id))!.definition).toEqual(
    definition,
  );
  expect(
    (
      await ctx.pool.query("SELECT title FROM audiobooks WHERE id=$1", [
        items[0]!.workId,
      ])
    ).rows[0].title,
  ).toBe(title);
  await retained(f);
});

it("rejects oversized automatic ZIP discovery instead of publishing an arbitrary truncated remainder", async () => {
  await moduleLibrary("audiobooks");
  await worker();
  const title = "Bounded archive " + randomUUID(),
    zip = new JSZip();
  for (let track = 1; track <= 129; track++)
    zip.file(
      `album/${String(track).padStart(3, "0")}.mp3`,
      buildTaggedMp3(title, { album: title, artist: "Author", track }),
    );
  const f = await directory({
    "bounded.zip": await zip.generateAsync({ type: "nodebuffer" }),
  });
  const id = await discover(f, "bounded.zip");
  await until(
    async () => !!(await ctx.ctx.ingest.items.getById(id))?.terminalState,
  );
  expect((await ctx.ctx.ingest.items.getById(id))!.publicationState).toBe(
    "unpublished",
  );
  expect(
    (
      await ctx.pool.query(
        "SELECT id FROM ingest_items WHERE parent_item_id=$1",
        [id],
      )
    ).rowCount,
  ).toBe(0);
  expect(
    (await ctx.pool.query("SELECT id FROM audiobooks WHERE title=$1", [title]))
      .rowCount,
  ).toBe(0);
  await retained(f);
});

it("does not block a valid primary when an inferred optional companion fails validation", async () => {
  await moduleLibrary("books");
  await worker();
  const f = await directory({
    "safe.epub": await buildMinimalEpub({ title: "Optional " + randomUUID() }),
    "safe.png": Buffer.from("invalid image"),
  });
  const bad = await discover(f, "safe.png");
  const primaryId = await discover(f, "safe.epub");
  await until(
    async () => !!(await ctx.ctx.ingest.items.getById(bad))?.terminalState,
  );
  const primary = await settled(primaryId);
  expect((await ctx.ctx.ingest.items.getById(bad))!.publicationState).toBe(
    "unpublished",
  );
  expect((await groupBinding(ctx.pool, primary.id))!.state).not.toBe(
    "needs-review",
  );
  await retained(f);
});

it("excludes an overlapping foreign destination scope before reading or grouping its nested members", async () => {
  await moduleLibrary("audiobooks");
  const title = "Authorized " + randomUUID();
  const f = await directory({
    "01.mp3": buildTaggedMp3("First", {
      album: title,
      artist: "Author",
      track: 1,
    }),
    "CD2/02.mp3": buildTaggedMp3("Foreign", {
      album: title,
      artist: "Author",
      track: 2,
    }),
  });
  const storage = randomUUID(),
    library = randomUUID(),
    root = randomUUID();
  await ctx.pool.query(
    "INSERT INTO storage_locations(id,name,kind,root_path) VALUES($1,'foreign','managed',$2)",
    [storage, path.join(f.base, "CD2")],
  );
  await ctx.pool.query(
    "INSERT INTO libraries(id,name,content_type,storage_location_id) VALUES($1,'foreign','audiobook',$2)",
    [library, ctx.libraryStorageId],
  );
  await ctx.pool.query(
    "INSERT INTO ingest_roots(id,name,storage_location_id,default_library_id,owner_user_id,enabled) VALUES($1,'foreign',$2,$3,$4,true)",
    [root, storage, library, ctx.userId],
  );
  try {
    await worker();
    const primary = await settled(await discover(f, "01.mp3"));
    expect(
      (await groupBinding(ctx.pool, primary.id))!.definition.members.map(
        (m) => m.name,
      ),
    ).toEqual(["01.mp3"]);
    await expect(discover(f, "CD2/02.mp3")).rejects.toThrow(
      "Conflicting watched ownership",
    );
    await expect(
      ctx.app.inject({
        method: "GET",
        url: `/api/v1/files/${primary.fileId}/content`,
      }),
    ).resolves.toMatchObject({ statusCode: 401 });
    expect(
      (
        await ctx.pool.query(
          "SELECT id FROM ingest_items WHERE source_storage_location_id=$1",
          [storage],
        )
      ).rowCount,
    ).toBe(0);
    await retained(f);
  } finally {
    await ctx.pool.query("DELETE FROM ingest_roots WHERE id=$1", [root]);
    await ctx.pool.query("DELETE FROM libraries WHERE id=$1", [library]);
    await ctx.pool.query("DELETE FROM storage_locations WHERE id=$1", [
      storage,
    ]);
  }
});

it("automatically groups reference-only media on a hash-disabled read-only mount without modifying sources", async () => {
  await moduleLibrary("books");
  await ctx.pool.query(
    "UPDATE storage_locations SET kind='read_only',hash_enabled=false WHERE id=$1",
    [ctx.ingestStorageId],
  );
  await ctx.pool.query(
    "UPDATE libraries SET storage_location_id=$2,organization_policy=$3 WHERE id=$1",
    [
      ctx.libraryId,
      ctx.ingestStorageId,
      { mode: "in_place", derivativeStorageLocationId: ctx.libraryStorageId },
    ],
  );
  try {
    await worker();
    const f = await directory({
      "external.epub": await buildMinimalEpub({
        title: "Reference " + randomUUID(),
      }),
      "external.png": png,
    });
    const items = await all(f);
    expect(new Set(items.map((i) => i.workId)).size).toBe(1);
    for (const item of items) {
      expect(item.policySnapshot).toMatchObject({
        storageMode: "reference",
        hashEnabled: false,
        retirement: "preserve",
      });
      expect(item.sourceChecksum).toBeNull();
      expect(
        (
          await ctx.pool.query(
            "SELECT checksum,storage_location_id FROM files WHERE id=$1",
            [item.fileId],
          )
        ).rows[0],
      ).toMatchObject({
        checksum: null,
        storage_location_id: ctx.ingestStorageId,
      });
    }
    expect(await discover(f, "external.epub")).toBe(items[0]!.id);
    await retained(f);
  } finally {
    await ctx.pool.query(
      "UPDATE storage_locations SET kind='managed',hash_enabled=true WHERE id=$1",
      [ctx.ingestStorageId],
    );
    await ctx.pool.query(
      "UPDATE libraries SET storage_location_id=$2,organization_policy=$3 WHERE id=$1",
      [
        ctx.libraryId,
        ctx.libraryStorageId,
        { mode: "managed", template: "{author}/{series}/{title}" },
      ],
    );
  }
});
