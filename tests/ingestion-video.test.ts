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
import {
  buildAvi,
  buildMov,
  buildMatroska,
} from "./fixtures/video/build-video.js";
import { inspectVideo } from "../src/server/modules/ingest/processors/video-input.js";
import type { GroupDefinition } from "../src/shared/ingestion-groups.js";

if (
  !process.env.FEYLORE_EXECUTION_TEST_URL ||
  !new URL(process.env.FEYLORE_EXECUTION_TEST_URL).pathname.includes("test")
)
  throw new Error("Isolated PostgreSQL required");
let ctx: IngestTestContext, watcher: IngestWatcher;
const workers: ChildProcess[] = [],
  reached = new Set<string>();
let fixtureColor = 80;
async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 280; i++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Video acceptance timeout");
}
async function worker(boundary = "") {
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
  return i;
}
async function moduleLibrary(module: "movies" | "tv") {
  await ctx.pool.query("UPDATE libraries SET content_type=$2 WHERE id=$1", [
    ctx.libraryId,
    module,
  ]);
}
async function arrive(name: string, bytes: Buffer) {
  const dir = randomUUID();
  await fs.mkdir(path.join(ctx.ingestRoot, dir));
  const full = path.join(ctx.ingestRoot, dir, name);
  await fs.writeFile(full, bytes);
  return { id: (await watcher.discover(full))!.item.id, full, bytes };
}
async function representation(id: string) {
  return (
    await ctx.pool.query(
      "SELECT r.id FROM representations r JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 AND r.format<>'companion' ORDER BY r.id LIMIT 1",
      [id],
    )
  ).rows[0].id as string;
}
async function groupFixture(module: "movies" | "tv", companions = true) {
  fixtureColor += 3;
  await moduleLibrary(module);
  const dir = randomUUID(),
    title = "Video " + randomUUID();
  await fs.mkdir(path.join(ctx.ingestRoot, dir));
  const definition: GroupDefinition = {
    key: "video",
    module,
    title,
    artists: [],
    publication: "coordinated",
    video:
      module === "tv"
        ? {
            showTitle: "Series " + randomUUID(),
            seasonNumber: 2,
            episodeNumbers: [4, 5],
          }
        : { releaseDate: "2026" },
    members: [
      { name: "second.avi", role: "content", track: 2, required: true },
      { name: "first.avi", role: "content", track: 1, required: true },
      ...(companions
        ? [
            { name: "cover.png", role: "artwork" as const, required: true },
            { name: "captions.srt", role: "subtitle" as const, required: true },
            { name: "info.nfo", role: "metadata" as const, required: true },
          ]
        : []),
    ],
  };
  await fs.writeFile(
    path.join(ctx.ingestRoot, dir, "feylore-ingest.json"),
    JSON.stringify(definition),
  );
  const files: { id: string; full: string; bytes: Buffer }[] = [];
  for (const m of definition.members) {
    const bytes =
      m.role === "content"
        ? buildAvi(m.track! + fixtureColor)
        : m.role === "artwork"
          ? Buffer.from(
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
              "base64",
            )
          : Buffer.from(
              m.role === "subtitle"
                ? "1\n00:00:00,000 --> 00:00:01,000\nFixture\n"
                : "<movie><title>Sidecar</title></movie>",
            );
    const full = path.join(ctx.ingestRoot, dir, m.name);
    await fs.writeFile(full, bytes);
    files.push({ id: (await watcher.discover(full))!.item.id, full, bytes });
  }
  return { definition, files, title };
}
beforeAll(async () => {
  ctx = await createIngestTestContext("video-" + randomUUID() + "@test.local");
  watcher = new IngestWatcher(ctx.ctx.ingest, ctx.ctx.db, ctx.ctx.files);
});
afterEach(async () => {
  for (const w of workers) await stop(w);
  workers.length = 0;
});
afterAll(async () => {
  await watcher?.stop();
  await destroyIngestTestContext(ctx);
});

it.each(["movies", "tv"] as const)(
  "publishes ordered multipart %s with authorized companions and ten durable stages",
  async (module) => {
    await worker();
    const f = await groupFixture(module),
      items = await Promise.all(
        f.files.map(async (file) => {
          const i = await settled(file.id);
          expect(await fs.readFile(file.full)).toEqual(file.bytes);
          return i;
        }),
      );
    expect(new Set(items.map((i) => i.workId)).size).toBe(1);
    for (const item of items) {
      await until(
        async () =>
          !!(
            await ctx.pool.query(
              "SELECT item_id FROM ingestion_transfer_intents WHERE item_id=$1 AND cleanup_state='completed' AND retirement_state='retained'",
              [item.id],
            )
          ).rowCount,
      );
    }
    const rep = await representation(items[0].workId!),
      manifest = await ctx.ctx.playback.getPlaybackManifest(ctx.userId, rep);
    expect(manifest.mediaKind).toBe("video");
    expect(manifest.sources.map((s) => s.fileId)).toEqual([
      items[1].fileId,
      items[0].fileId,
    ]);
    expect(manifest.sources[0]).toMatchObject({
      durationSeconds: 2,
      mimeType: "video/x-msvideo",
    });
    expect(manifest.companions?.map((c) => c.role).sort()).toEqual([
      "artwork",
      "metadata",
      "subtitle",
    ]);
    for (const item of items) {
      const attempts = (
        await ctx.pool.query(
          "SELECT stage,outcome,implementation,implementation_version FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
          [item.id],
        )
      ).rows;
      expect(new Set(attempts.map((a) => a.stage)).size).toBe(10);
      expect(
        attempts
          .filter((a) => ["conversion", "enhancement"].includes(a.stage))
          .every((a) => a.outcome === "skipped"),
      ).toBe(true);
    }
    expect(
      (
        await ctx.pool.query(
          `SELECT cover_file_id FROM ${module === "movies" ? "movies" : "tv_episodes"} WHERE id=$1`,
          [items[0].workId],
        )
      ).rows[0].cover_file_id,
    ).toBe(items[2].fileId);
    expect(
      (
        await ctx.pool.query(
          `SELECT runtime_seconds FROM ${module === "movies" ? "movies" : "tv_episodes"} WHERE id=$1`,
          [items[0].workId],
        )
      ).rows[0].runtime_seconds,
    ).toBe(4);
    const response = await ctx.app.inject({
      method: "GET",
      url: `/api/v1/files/${items[3].fileId}/content`,
      headers: { cookie: ctx.cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Fixture");
    await expect(
      ctx.ctx.playback.getPlaybackManifest(randomUUID(), rep),
    ).rejects.toThrow("library");
    expect(
      (
        await ctx.app.inject({
          method: "GET",
          url: `/api/v1/files/${items[0].fileId}/content`,
        })
      ).statusCode,
    ).toBe(401);
    if (module === "tv") {
      const rows = (
        await ctx.pool.query(
          "SELECT ep.id,ep.episode_number FROM tv_episodes ep WHERE ep.show_id=(SELECT show_id FROM tv_episodes WHERE id=$1) ORDER BY episode_number",
          [items[0].workId],
        )
      ).rows;
      expect(rows.map((r) => r.episode_number)).toEqual([4, 5]);
      const secondary = await ctx.ctx.playback.getPlaybackManifest(
        ctx.userId,
        await representation(rows[1].id),
      );
      expect(secondary.sources.map((s) => s.fileId)).toEqual(
        manifest.sources.map((s) => s.fileId),
      );
    }
  },
);

it("publishes independently ready episodes and reconciles series/seasons without waiting for missing episodes", async () => {
  await moduleLibrary("tv");
  await worker();
  const show = "Series " + randomUUID();
  const a = await arrive(show + ".S01E01E02.Double.mov", buildMov(21)),
    first = await settled(a.id);
  const b = await arrive(show + ".S01E03.Third.avi", buildAvi(22));
  await settled(b.id);
  const c = await arrive(show + ".S02E01.Next.avi", buildAvi(23));
  await settled(c.id);
  const ep = (
    await ctx.pool.query("SELECT show_id FROM tv_episodes WHERE id=$1", [
      first.workId,
    ])
  ).rows[0];
  expect(
    (
      await ctx.pool.query(
        "SELECT season_number FROM tv_seasons WHERE show_id=$1 ORDER BY season_number",
        [ep.show_id],
      )
    ).rows.map((r) => r.season_number),
  ).toEqual([1, 2]);
  expect(
    (
      await ctx.pool.query("SELECT id FROM tv_episodes WHERE show_id=$1", [
        ep.show_id,
      ])
    ).rowCount,
  ).toBe(4);
  expect(
    (
      await ctx.pool.query(
        "SELECT user_id FROM library_memberships WHERE user_id=$1 AND target_type='show' AND target_id=$2",
        [ctx.userId, ep.show_id],
      )
    ).rowCount,
  ).toBe(1);
});

it.each(["movies", "tv"] as const)(
  "reconciles concurrent duplicate %s without duplicate canonical records or membership",
  async (module) => {
    await moduleLibrary(module);
    await worker();
    await worker();
    const name =
        module === "movies"
          ? "Movie " + randomUUID() + " (2026).avi"
          : "Series " + randomUUID() + ".S01E01.Pilot.avi",
      bytes = buildAvi(module === "movies" ? 31 : 32);
    const a = await arrive(name, bytes),
      b = await arrive(name, bytes),
      one = await settled(a.id),
      two = await settled(b.id);
    expect(two.workId).toBe(one.workId);
    expect(two.fileId).toBe(one.fileId);
    const links = (
      await ctx.pool.query(
        "SELECT rf.file_id FROM representation_files rf JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 AND rf.role='content'",
        [one.workId],
      )
    ).rows;
    expect(links).toHaveLength(1);
    expect(await fs.readFile(a.full)).toEqual(bytes);
    expect(await fs.readFile(b.full)).toEqual(bytes);
  },
);

it.each(["movies", "tv"] as const)(
  "recovers %s after verified transfer without canonical records before publication",
  async (module) => {
    await moduleLibrary(module);
    const child = await worker("after-finalization"),
      name =
        module === "movies"
          ? "Recover " + randomUUID() + " (2026).avi"
          : "Recover " + randomUUID() + ".S01E01.Pilot.avi",
      f = await arrive(name, buildAvi(module === "movies" ? 41 : 42));
    await until(
      async () =>
        !!(
          await ctx.pool.query(
            "SELECT id FROM job_runs WHERE correlation_id=$1 AND id=ANY($2::uuid[])",
            [f.id, [...reached]],
          )
        ).rowCount,
    );
    expect((await ctx.ctx.ingest.items.getById(f.id))!.workId).toBeNull();
    expect(
      (
        await ctx.pool.query(
          "SELECT work_id FROM ingestion_publication_intents WHERE item_id=$1",
          [f.id],
        )
      ).rows[0].work_id,
    ).toBeNull();
    const before = (
      await ctx.pool.query(
        "SELECT destination_path,evidence FROM ingestion_transfer_intents WHERE item_id=$1",
        [f.id],
      )
    ).rows[0];
    await stop(child, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
      [f.id],
    );
    await worker();
    const item = await settled(f.id);
    const after = (
      await ctx.pool.query(
        "SELECT destination_path,evidence FROM ingestion_transfer_intents WHERE item_id=$1",
        [f.id],
      )
    ).rows[0];
    expect(after.destination_path).toBe(before.destination_path);
    expect(after.evidence.temporaryIdentity).toEqual(
      before.evidence.temporaryIdentity,
    );
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
    expect(
      (
        await ctx.ctx.playback.getPlaybackManifest(
          ctx.userId,
          await representation(item.workId!),
        )
      ).sources,
    ).toHaveLength(1);
  },
);

it.each(["movies", "tv"] as const)(
  "rolls back interrupted %s publication and recovers the same durable item",
  async (module) => {
    await moduleLibrary(module);
    const child = await worker("during-publication"),
      name =
        module === "movies"
          ? "Atomic " + randomUUID() + " (2026).avi"
          : "Atomic " + randomUUID() + ".S01E01.Pilot.avi",
      f = await arrive(name, buildAvi(module === "movies" ? 51 : 52));
    await until(
      async () =>
        !!(
          await ctx.pool.query(
            "SELECT id FROM job_runs WHERE correlation_id=$1 AND id=ANY($2::uuid[])",
            [f.id, [...reached]],
          )
        ).rowCount,
    );
    expect((await ctx.ctx.ingest.items.getById(f.id))!.publicationState).toBe(
      "unpublished",
    );
    expect(
      (
        await ctx.pool.query(
          `SELECT id FROM ${module === "movies" ? "movies" : "tv_shows"} WHERE title LIKE $1`,
          [name.split(module === "movies" ? " (" : ".S")[0] + "%"],
        )
      ).rowCount,
    ).toBe(0);
    await stop(child, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
      [f.id],
    );
    await worker();
    const item = await settled(f.id);
    expect(item.id).toBe(f.id);
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
  },
);

it.each(["movies", "tv"] as const)(
  "reconciles committed %s publication after worker death without replaying transfer",
  async (module) => {
    await moduleLibrary(module);
    const child = await worker("after-publication"),
      name =
        module === "movies"
          ? "Committed " + randomUUID() + " (2026).avi"
          : "Committed " + randomUUID() + ".S01E01.Pilot.avi",
      f = await arrive(name, buildAvi(module === "movies" ? 61 : 62));
    await until(
      async () =>
        !!(
          await ctx.pool.query(
            "SELECT id FROM job_runs WHERE correlation_id=$1 AND id=ANY($2::uuid[])",
            [f.id, [...reached]],
          )
        ).rowCount,
    );
    const before = (await ctx.ctx.ingest.items.getById(f.id))!;
    expect(before.publicationState).toBe("published");
    await stop(child, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
      [f.id],
    );
    await worker();
    const item = await settled(f.id);
    expect(item.fileId).toBe(before.fileId);
    expect(item.workId).toBe(before.workId);
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
  },
);

it("admits only actual bounded video containers and rejects unsupported or malformed inputs", async () => {
  for (const ext of ["mp4", "mov", "m4v", "avi", "mkv", "webm"]) {
    const full = path.join(ctx.ingestRoot, randomUUID() + "." + ext);
    await fs.writeFile(
      full,
      ext === "avi"
        ? buildAvi()
        : ext === "mkv" || ext === "webm"
          ? buildMatroska(ext === "webm")
          : buildMov(),
    );
    const info = await inspectVideo(
      full,
      "fixture." + ext,
      "movies",
      new AbortController().signal,
    );
    expect(info).toMatchObject({
      format: "video",
      extension: ext,
      durationSeconds: 2,
    });
  }
  const full = path.join(ctx.ingestRoot, randomUUID() + ".mp4");
  await fs.writeFile(full, Buffer.from("not a video publication"));
  await expect(
    inspectVideo(full, "fixture.mp4", "movies", new AbortController().signal),
  ).rejects.toThrow();
});

it.each(["mkv", "webm"])(
  "preserves %s track details beyond the first 127 metadata bytes",
  async (ext) => {
    const title = "Long embedded title ".repeat(12).trim();
    const name = randomUUID() + "." + ext;
    const full = path.join(ctx.ingestRoot, name);
    await fs.writeFile(full, buildMatroska(ext === "webm", title));
    await expect(
      inspectVideo(full, name, "tv", new AbortController().signal),
    ).resolves.toMatchObject({
      embeddedTitle: title,
      durationSeconds: 2,
      width: 1,
      height: 1,
    });
  },
);

it.each(["mp4", "m4v", "mov", "mkv", "webm"])(
  "runs %s through the same ten stages without transcoding",
  async (ext) => {
    await moduleLibrary("movies");
    await worker();
    const name = "Container " + randomUUID() + " (2026)." + ext,
      bytes =
        ext === "mkv" || ext === "webm"
          ? buildMatroska(ext === "webm")
          : buildMov(70 + ["mp4", "m4v", "mov"].indexOf(ext));
    const f = await arrive(name, bytes),
      item = await settled(f.id),
      manifest = await ctx.ctx.playback.getPlaybackManifest(
        ctx.userId,
        await representation(item.workId!),
      );
    expect(manifest.mediaKind).toBe("video");
    expect(manifest.sources).toHaveLength(1);
    expect(await fs.readFile(f.full)).toEqual(bytes);
    const stages = (
      await ctx.pool.query(
        "SELECT stage,outcome FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
        [f.id],
      )
    ).rows;
    expect(new Set(stages.map((s) => s.stage)).size).toBe(10);
    expect(
      stages
        .filter((s) => s.outcome === "skipped")
        .map((s) => s.stage)
        .sort(),
    ).toEqual(["conversion", "enhancement"]);
  },
);

it.each(["movies", "tv"] as const)(
  "adds a late declared %s subtitle without replaying completed content",
  async (module) => {
    await worker();
    const f = await groupFixture(module, false);
    const items = await Promise.all(f.files.map((file) => settled(file.id)));
    const rep = await representation(items[0].workId!);
    const attempts = (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=ANY($1)",
        [f.files.map((file) => file.id)],
      )
    ).rows[0].n;
    const full = path.join(path.dirname(f.files[0].full), "late.vtt");
    f.definition.members.push({
      name: "late.vtt",
      role: "subtitle",
      required: false,
    });
    await fs.writeFile(
      path.join(path.dirname(full), "feylore-ingest.json"),
      JSON.stringify(f.definition),
    );
    await fs.writeFile(
      full,
      "WEBVTT\n\n00:00.000 --> 00:01.000\nLate subtitle\n",
    );
    const late = await settled((await watcher.discover(full))!.item.id);
    expect(late.workId).toBe(items[0].workId);
    const manifest = await ctx.ctx.playback.getPlaybackManifest(
      ctx.userId,
      rep,
    );
    expect(manifest.sources.map((s) => s.fileId)).toEqual([
      items[1].fileId,
      items[0].fileId,
    ]);
    expect(manifest.companions).toEqual([
      expect.objectContaining({ fileId: late.fileId, role: "subtitle" }),
    ]);
    expect(
      (
        await ctx.pool.query(
          "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=ANY($1)",
          [f.files.map((file) => file.id)],
        )
      ).rows[0].n,
    ).toBe(attempts);
  },
);

it.each(["movies", "tv"] as const)(
  "streams browser %s intake to the durable pipeline with explicit destination",
  async (module) => {
    await moduleLibrary(module);
    await worker();
    const boundary = "video-" + randomUUID(),
      name =
        module === "movies"
          ? "Browser " + randomUUID() + " (2026).avi"
          : "Browser " + randomUUID() + ".S01E02.Episode.avi",
      bytes = buildAvi(module === "movies" ? 101 : 102);
    const response = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/ingest/upload?targetLibraryId=${ctx.libraryId}`,
      headers: {
        cookie: ctx.cookie,
        "content-type": `multipart/form-data; boundary=${boundary}`,
      },
      payload: Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: video/x-msvideo\r\n\r\n`,
        ),
        bytes,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]),
    });
    expect(response.statusCode, response.body).toBe(202);
    const id = response.json().data.ingestItemIds[0],
      item = await settled(id);
    expect(item.policySnapshot?.module).toBe(module);
    expect(
      (
        await ctx.ctx.playback.getPlaybackManifest(
          ctx.userId,
          await representation(item.workId!),
        )
      ).mediaKind,
    ).toBe("video");
  },
);

it.each(["movies", "tv"] as const)(
  "routes indexed %s imports through owned watched authority and explicit destination",
  async (module) => {
    await moduleLibrary(module);
    await worker();
    const name =
        module === "movies"
          ? "Indexed " + randomUUID() + " (2026).avi"
          : "Indexed " + randomUUID() + ".S01E03.Episode.avi",
      bytes = buildAvi(module === "movies" ? 111 : 112);
    await fs.writeFile(path.join(ctx.ingestRoot, name), bytes);
    await ctx.ctx.files.loadStorageLocations();
    const fileId = await ctx.ctx.files.registerFileAtLocation({
      storageLocationId: ctx.ingestStorageId,
      relativePath: name,
      size: bytes.length,
      mediaType: "video/x-msvideo",
    });
    const invalid = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/${module}/import`,
      headers: { cookie: ctx.cookie },
      payload: { fileIds: [fileId] },
    });
    expect(invalid.statusCode).toBe(400);
    const response = await ctx.app.inject({
      method: "POST",
      url: `/api/v1/${module}/import`,
      headers: { cookie: ctx.cookie },
      payload: { fileIds: [fileId], targetLibraryId: ctx.libraryId },
    });
    expect(response.statusCode, response.body).toBe(202);
    const item = await settled(response.json().data.ingestItemIds[0]);
    expect(item.sourceIngestRootId).toBe(ctx.ingestRootId);
    expect(item.policySnapshot?.module).toBe(module);
    expect(await fs.readFile(path.join(ctx.ingestRoot, name))).toEqual(bytes);
  },
);

it("rejects revoked TV destination authority after transfer and preserves both source and verified destination", async () => {
  await moduleLibrary("tv");
  const child = await worker("after-finalization"),
    f = await arrive(
      "Revoked " + randomUUID() + ".S01E01.Pilot.avi",
      buildAvi(121),
    );
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT id FROM job_runs WHERE correlation_id=$1 AND id=ANY($2::uuid[])",
          [f.id, [...reached]],
        )
      ).rowCount,
  );
  await ctx.pool.query("UPDATE libraries SET enabled=false WHERE id=$1", [
    ctx.libraryId,
  ]);
  child.send("release");
  try {
    await until(
      async () => !!(await ctx.ctx.ingest.items.getById(f.id))?.terminalState,
    );
    const item = (await ctx.ctx.ingest.items.getById(f.id))!;
    expect(item.publicationState).toBe("unpublished");
    expect(item.workId).toBeNull();
    expect(await fs.readFile(f.full)).toEqual(f.bytes);
    const transfer = (
      await ctx.pool.query(
        "SELECT destination_path FROM ingestion_transfer_intents WHERE item_id=$1",
        [f.id],
      )
    ).rows[0];
    expect(
      await fs.readFile(path.join(ctx.libraryRoot, transfer.destination_path)),
    ).toEqual(f.bytes);
  } finally {
    await ctx.pool.query("UPDATE libraries SET enabled=true WHERE id=$1", [
      ctx.libraryId,
    ]);
  }
});

it.each(["movies", "tv"] as const)(
  "rolls back coordinated %s multipart publication on worker termination and recovers every member",
  async (module) => {
    const child = await worker("during-publication");
    const f = await groupFixture(module, false),
      ids = f.files.map((file) => file.id);
    await until(
      async () =>
        !!(
          await ctx.pool.query(
            "SELECT id FROM job_runs WHERE correlation_id=ANY($1::uuid[]) AND id=ANY($2::uuid[])",
            [ids, [...reached]],
          )
        ).rowCount,
    );
    expect(
      (
        await ctx.pool.query(
          "SELECT id FROM ingest_items WHERE id=ANY($1::uuid[]) AND publication_state='published'",
          [ids],
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await ctx.pool.query(
          `SELECT id FROM ${module === "movies" ? "movies" : "tv_shows"} WHERE title=$1`,
          [module === "movies" ? f.title : f.definition.video!.showTitle],
        )
      ).rowCount,
    ).toBe(0);
    await stop(child, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=ANY($1::uuid[]) AND status='running'",
      [ids],
    );
    await worker();
    const items = await Promise.all(ids.map(settled));
    expect(new Set(items.map((item) => item.workId)).size).toBe(1);
    const manifest = await ctx.ctx.playback.getPlaybackManifest(
      ctx.userId,
      await representation(items[0].workId!),
    );
    expect(manifest.sources.map((source) => source.fileId)).toEqual([
      items[1].fileId,
      items[0].fileId,
    ]);
    for (const file of f.files)
      expect(await fs.readFile(file.full)).toEqual(file.bytes);
    expect(
      (
        await ctx.pool.query(
          `SELECT id FROM ${module === "movies" ? "movies" : "tv_shows"} WHERE title=$1`,
          [module === "movies" ? f.title : f.definition.video!.showTitle],
        )
      ).rowCount,
    ).toBe(1);
  },
);
