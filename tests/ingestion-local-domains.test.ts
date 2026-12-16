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
import type { GroupDefinition } from "../src/shared/ingestion-groups.js";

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

async function moduleLibrary(module: "podcasts" | "ttrpg" | "books") {
  await ctx.pool.query(
    "UPDATE libraries SET content_type=$2,intended_domain=$3 WHERE id=$1",
    [
      ctx.libraryId,
      module === "podcasts" ? "audiobook" : "book",
      module === "books" ? "book" : module,
    ],
  );
}
async function arrive(name: string, bytes: Buffer) {
  const dir = randomUUID();
  await fs.mkdir(path.join(ctx.ingestRoot, dir));
  const full = path.join(ctx.ingestRoot, dir, name);
  await fs.writeFile(full, bytes);
  return { id: (await watcher.discover(full))!.item.id, full, bytes };
}
async function rep(workId: string) {
  return (
    await ctx.pool.query(
      "SELECT r.id FROM representations r JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 ORDER BY r.id LIMIT 1",
      [workId],
    )
  ).rows[0].id as string;
}
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  "base64",
);
async function groupFixture(
  module: "podcasts" | "ttrpg",
  resourceType: "core-rulebook" | "adventure" | "supplement" = "adventure",
  companions = true,
) {
  await moduleLibrary(module);
  const dir = randomUUID(),
    title = "Publication " + randomUUID();
  await fs.mkdir(path.join(ctx.ingestRoot, dir));
  const definition: GroupDefinition = {
    key: "local",
    module,
    title,
    artists: [],
    publication: "coordinated",
    ...(module === "podcasts"
      ? {
          podcast: {
            showTitle: "Show " + randomUUID(),
            episodeNumber: 7,
            seasonNumber: 2,
            publishedAt: "2026-05-01T12:00:00Z",
          },
        }
      : {
          ttrpg: {
            resourceType,
            system: "Fixture System",
            publisher: "Fixture Publisher",
            edition: "Second",
            tags: ["fixture"],
            series: "Fixture Series",
          },
        }),
    members: [
      {
        name: module === "podcasts" ? "episode.mp3" : "publication.epub",
        role: "content",
        required: true,
      },
      ...(companions
        ? [
            { name: "cover.png", role: "artwork" as const, required: true },
            {
              name: "metadata.json",
              role: "metadata" as const,
              required: true,
            },
            ...(module === "podcasts"
              ? [
                  {
                    name: "show.png",
                    role: "show-artwork" as const,
                    required: true,
                  },
                ]
              : [
                  { name: "map.png", role: "asset" as const, required: true },
                  {
                    name: "handout.pdf",
                    role: "asset" as const,
                    required: true,
                  },
                ]),
          ]
        : []),
    ],
  };
  await fs.writeFile(
    path.join(ctx.ingestRoot, dir, "feylore-ingest.json"),
    JSON.stringify(definition),
  );
  const files: { id: string; full: string; bytes: Buffer }[] = [];
  for (const member of definition.members) {
    const bytes =
      member.role === "content"
        ? module === "podcasts"
          ? buildTaggedMp3(title, {
              album: definition.podcast!.showTitle,
              track: 7,
              disc: 2,
              year: 2026,
            })
          : await buildMinimalEpub({ title, authors: ["Fixture Author"] })
        : member.name.endsWith(".png")
          ? png
          : member.name.endsWith(".pdf")
            ? Buffer.from("%PDF-1.4\n" + title + "\n%%EOF")
            : Buffer.from(JSON.stringify({ notes: "Companion " + title }));
    const full = path.join(ctx.ingestRoot, dir, member.name);
    await fs.writeFile(full, bytes);
    files.push({ id: (await watcher.discover(full))!.item.id, full, bytes });
  }
  return { definition, title, files };
}
beforeAll(async () => {
  ctx = await createIngestTestContext(
    "local-domains-" + randomUUID() + "@test.local",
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

it("publishes embedded local podcast metadata without a feed, protects access and prepares an authorized download", async () => {
  await moduleLibrary("podcasts");
  await worker();
  const show = "Local " + randomUUID(),
    title = "Episode " + randomUUID(),
    bytes = buildTaggedMp3(title, {
      album: show,
      track: 3,
      disc: 1,
      year: 2026,
    }),
    f = await arrive("local.mp3", bytes),
    item = await settled(f.id),
    representationId = await rep(item.workId!);
  const episode = (
    await ctx.pool.query(
      "SELECT ep.*,sh.slug show_slug,sh.local_owner_id FROM podcast_episodes ep JOIN podcast_shows sh ON sh.id=ep.show_id WHERE ep.id=$1",
      [item.workId],
    )
  ).rows[0];
  expect(episode).toMatchObject({
    title,
    episode_number: 3,
    season_number: 1,
    prepare_status: "ready",
    enclosure_url: null,
    local_owner_id: ctx.userId,
  });
  expect(episode.published_at.toISOString()).toBe("2026-01-01T00:00:00.000Z");
  expect(
    (
      await ctx.pool.query("SELECT id FROM podcast_feeds WHERE show_id=$1", [
        episode.show_id,
      ])
    ).rowCount,
  ).toBe(0);
  expect(
    (
      await ctx.pool.query(
        "SELECT user_id FROM podcast_subscriptions WHERE show_id=$1",
        [episode.show_id],
      )
    ).rowCount,
  ).toBe(0);
  expect(
    (
      await ctx.app.inject({
        method: "GET",
        url: `/api/v1/podcasts/${episode.show_slug}`,
        headers: { cookie: ctx.cookie },
      })
    ).statusCode,
  ).toBe(200);
  expect(
    await ctx.ctx.podcasts.ensureEpisodePrepared(item.workId!, ctx.userId),
  ).toMatchObject({ prepareStatus: "ready", representationId });
  expect(
    (await ctx.ctx.playback.getPlaybackManifest(ctx.userId, representationId))
      .sources[0].fileId,
  ).toBe(item.fileId);
  const download = await ctx.app.inject({
    method: "POST",
    url: "/api/v1/downloads",
    headers: { cookie: ctx.cookie },
    payload: { fileId: item.fileId, representationId },
  });
  expect(download.statusCode, download.body).toBe(201);
  await until(
    async () =>
      (await ctx.ctx.downloads.getById(download.json().data.id, ctx.userId))
        .status === "in_progress",
  );
  expect(
    (await ctx.ctx.downloads.getById(download.json().data.id, ctx.userId))
      .preparePayload?.urls,
  ).toContain(`/api/v1/files/${item.fileId}/content`);
  const other = await createIngestTestContext(
    "other-" + randomUUID() + "@test.local",
  );
  try {
    await expect(
      ctx.ctx.playback.getPlaybackManifest(other.userId, representationId),
    ).rejects.toThrow("library");
    await expect(
      ctx.ctx.files.requireLibraryAccess(other.userId, item.fileId!),
    ).rejects.toThrow("library");
    for (const url of [
      `/api/v1/podcasts/${episode.show_slug}`,
      `/api/v1/podcasts/${episode.show_slug}/episodes`,
      `/api/v1/podcasts/${episode.show_slug}/episodes/${episode.slug}`,
      `/api/v1/files/${item.fileId}/content`,
    ])
      expect(
        (
          await ctx.app.inject({
            method: "GET",
            url,
            headers: { cookie: other.cookie },
          })
        ).statusCode,
        url,
      ).toBe(403);
    expect(
      (
        await ctx.app.inject({
          method: "POST",
          url: "/api/v1/downloads",
          headers: { cookie: other.cookie },
          payload: { fileId: item.fileId, representationId },
        })
      ).statusCode,
    ).toBe(403);
    expect(
      JSON.stringify(
        (
          await ctx.app.inject({
            method: "GET",
            url: `/api/v1/search?q=${encodeURIComponent(title)}`,
            headers: { cookie: other.cookie },
          })
        ).json(),
      ),
    ).not.toContain(title);
  } finally {
    await destroyIngestTestContext(other);
  }
  expect(await fs.readFile(f.full)).toEqual(bytes);
});

it("publishes independently ready local episodes and orders the show without awaiting a feed or missing episodes", async () => {
  await moduleLibrary("podcasts");
  await worker();
  const show = "Incremental " + randomUUID();
  const first = await settled(
    (
      await arrive(
        "first.mp3",
        buildTaggedMp3("First " + randomUUID(), {
          album: show,
          track: 1,
          year: 2025,
        }),
      )
    ).id,
  );
  const next = await settled(
    (
      await arrive(
        "next.mp3",
        buildTaggedMp3("Next " + randomUUID(), {
          album: show.replace("Incremental ", "Incremental  "),
          track: 5,
          year: 2026,
        }),
      )
    ).id,
  );
  const rows = (
    await ctx.pool.query(
      "SELECT ep.id,ep.episode_number,ep.show_id,sh.slug FROM podcast_episodes ep JOIN podcast_shows sh ON sh.id=ep.show_id WHERE ep.id=ANY($1::uuid[])",
      [[first.workId, next.workId]],
    )
  ).rows;
  expect(new Set(rows.map((r) => r.show_id)).size).toBe(1);
  const list = await ctx.ctx.podcasts.listEpisodes(
    rows[0].slug,
    { limit: 50 },
    ctx.userId,
  );
  expect(list.items.map((i) => i.episodeNumber)).toEqual([5, 1]);
});

it.each(["podcasts", "ttrpg"] as const)(
  "publishes one logical %s group with owned companions and retained sources",
  async (module) => {
    await worker();
    const f = await groupFixture(module),
      items = await Promise.all(f.files.map((file) => settled(file.id)));
    expect(new Set(items.map((i) => i.workId)).size).toBe(1);
    for (const file of f.files)
      expect(await fs.readFile(file.full)).toEqual(file.bytes);
    for (const item of items) {
      const stages = (
        await ctx.pool.query(
          "SELECT stage,outcome FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
          [item.id],
        )
      ).rows;
      expect(new Set(stages.map((s) => s.stage)).size).toBe(10);
      expect(
        stages
          .filter((s) => ["conversion", "enhancement"].includes(s.stage))
          .every((s) => s.outcome === "skipped"),
      ).toBe(true);
    }
    if (module === "podcasts") {
      const ep = (
        await ctx.pool.query(
          "SELECT ep.cover_file_id,ep.published_at,sh.cover_file_id show_cover FROM podcast_episodes ep JOIN podcast_shows sh ON sh.id=ep.show_id WHERE ep.id=$1",
          [items[0].workId],
        )
      ).rows[0];
      expect(ep.cover_file_id).toBe(items[1].fileId);
      expect(ep.show_cover).toBe(items[3].fileId);
      expect(ep.published_at.toISOString()).toBe(
        f.definition.podcast!.publishedAt!.replace("Z", ".000Z"),
      );
      const checkpoint = (
        await ctx.pool.query(
          "SELECT checkpoint->'result' result FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='metadata' AND outcome='completed' ORDER BY started_at DESC LIMIT 1",
          [items[0].id],
        )
      ).rows[0].result;
      expect(checkpoint.publishedAt).toBe(f.definition.podcast!.publishedAt);
      expect(checkpoint.declaredFields).toContain("publishedAt");
      expect(
        (
          await ctx.ctx.playback.getPlaybackManifest(
            ctx.userId,
            await rep(items[0].workId!),
          )
        ).sources,
      ).toHaveLength(1);
    } else {
      await ctx.ctx.systemSettings.setEnabledFeatureModules([
        "achievements",
        "challenges",
        "ttrpg",
      ]);
      const result = await ctx.app.inject({
        method: "GET",
        url: "/api/v1/ttrpg/publications?system=fixture%20system&resourceType=adventure&edition=second&publisher=Fixture%20Publisher",
        headers: { cookie: ctx.cookie },
      });
      expect(result.statusCode, result.body).toBe(200);
      const publication = result
        .json()
        .data.items.find(
          (i: { bookId: string }) => i.bookId === items[0].workId,
        );
      expect(publication.metadata).toMatchObject({
        system: "Fixture System",
        publisher: "Fixture Publisher",
        edition: "Second",
        tags: ["fixture"],
      });
      const otherEdition = await ctx.app.inject({
        method: "GET",
        url: "/api/v1/ttrpg/publications?edition=First",
        headers: { cookie: ctx.cookie },
      });
      expect(otherEdition.json().data.items).not.toContainEqual(
        expect.objectContaining({ bookId: publication.bookId }),
      );
      expect(publication.href).toMatch(/^\/books\//);
      expect(items[0].workType).toBe("book");
      const files = (
        await ctx.pool.query(
          "SELECT rf.role,rf.file_id FROM representation_files rf JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1",
          [items[0].workId],
        )
      ).rows;
      expect(files.filter((r) => r.role === "asset")).toHaveLength(2);
      expect(
        (
          await ctx.app.inject({
            method: "GET",
            url: `/api/v1/files/${items[4].fileId}/content`,
            headers: { cookie: ctx.cookie },
          })
        ).statusCode,
      ).toBe(200);
    }
  },
);

it("adds TTRPG context to a byte-identical existing Book without another Work, representation or membership", async () => {
  await moduleLibrary("books");
  await worker();
  const bytes = await buildMinimalEpub({
      title: "Shared " + randomUUID(),
      authors: ["Fixture Author"],
    }),
    a = await arrive("book.epub", bytes),
    first = await settled(a.id),
    before = (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM representations r JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1",
        [first.workId],
      )
    ).rows[0].n;
  const destination = await ctx.ctx.libraries.create({
    name: "TTRPG context",
    contentType: "book",
    intendedDomain: "ttrpg",
    storageLocationId: ctx.libraryStorageId,
  });
  await ctx.pool.query(
    "UPDATE ingest_roots SET default_library_id=$2 WHERE id=$1",
    [ctx.ingestRootId, destination],
  );
  let second: Awaited<ReturnType<typeof settled>>;
  try {
    second = await settled((await arrive("classified.epub", bytes)).id);
  } finally {
    await ctx.pool.query(
      "UPDATE ingest_roots SET default_library_id=$2 WHERE id=$1",
      [ctx.ingestRootId, ctx.libraryId],
    );
  }
  expect(second.targetLibraryId).toBe(destination);
  expect(second.workId).toBe(first.workId);
  expect(second.fileId).toBe(first.fileId);
  expect(
    (
      await ctx.pool.query(
        "SELECT count(*)::int n FROM representations r JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1",
        [first.workId],
      )
    ).rows[0].n,
  ).toBe(before);
  expect(
    (
      await ctx.pool.query(
        "SELECT user_id FROM library_memberships WHERE user_id=$1 AND target_type='book' AND target_id=$2",
        [ctx.userId, first.workId],
      )
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await ctx.pool.query(
        "SELECT book_id FROM ttrpg_publication_contexts WHERE user_id=$1 AND book_id=$2",
        [ctx.userId, first.workId],
      )
    ).rowCount,
  ).toBe(1);
});

it.each(["podcasts", "ttrpg"] as const)(
  "reconciles concurrent %s duplicates without duplicate canonical publication",
  async (module) => {
    await moduleLibrary(module);
    await worker();
    await worker();
    const title = "Duplicate " + randomUUID(),
      bytes =
        module === "podcasts"
          ? buildTaggedMp3(title, {
              album: "Show " + randomUUID(),
              track: 1,
              year: 2026,
            })
          : await buildMinimalEpub({ title, authors: ["Fixture Author"] }),
      name = module === "podcasts" ? "episode.mp3" : "rules.epub";
    const a = await arrive(name, bytes),
      b = await arrive(name, bytes),
      first = await settled(a.id),
      second = await settled(b.id);
    expect(second.workId).toBe(first.workId);
    expect(second.fileId).toBe(first.fileId);
    expect(await fs.readFile(a.full)).toEqual(bytes);
    expect(await fs.readFile(b.full)).toEqual(bytes);
  },
);

for (const boundary of [
  "after-finalization",
  "during-publication",
  "after-publication",
])
  it.each(["podcasts", "ttrpg"] as const)(
    `recovers %s worker termination ${boundary} without duplicate canonical records`,
    async (module) => {
      await moduleLibrary(module);
      const child = await worker(boundary),
        title = "Recover " + randomUUID(),
        bytes =
          module === "podcasts"
            ? buildTaggedMp3(title, {
                album: "Show " + randomUUID(),
                track: 1,
                year: 2026,
              })
            : await buildMinimalEpub({ title, authors: ["Fixture Author"] }),
        f = await arrive(
          module === "podcasts" ? "episode.mp3" : "rules.epub",
          bytes,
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
      const paused = (await ctx.ctx.ingest.items.getById(f.id))!;
      expect(paused.publicationState).toBe(
        boundary === "after-publication" ? "published" : "unpublished",
      );
      await stop(child, true);
      await ctx.pool.query(
        "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
        [f.id],
      );
      await worker();
      const item = await settled(f.id);
      if (boundary === "after-publication") {
        expect(item.workId).toBe(paused.workId);
        expect(item.fileId).toBe(paused.fileId);
      }
      expect(await fs.readFile(f.full)).toEqual(bytes);
      expect(
        (
          await ctx.pool.query(
            `SELECT id FROM ${module === "podcasts" ? "podcast_episodes" : "books"} WHERE title=$1`,
            [title],
          )
        ).rowCount,
      ).toBe(1);
    },
  );

it("classifies rulebooks, adventures and supplements as independently usable existing Book identities", async () => {
  await worker();
  const published: Awaited<ReturnType<typeof settled>>[] = [];
  for (const resourceType of [
    "core-rulebook",
    "adventure",
    "supplement",
  ] as const) {
    const f = await groupFixture("ttrpg", resourceType, false);
    published.push(await settled(f.files[0].id));
  }
  expect(new Set(published.map((item) => item.workId)).size).toBe(3);
  await ctx.ctx.systemSettings.setEnabledFeatureModules([
    "achievements",
    "challenges",
    "ttrpg",
  ]);
  const list = await ctx.app.inject({
    method: "GET",
    url: "/api/v1/ttrpg/publications?resourceType=supplement&system=Fixture%20System",
    headers: { cookie: ctx.cookie },
  });
  expect(list.statusCode).toBe(200);
  expect(
    list
      .json()
      .data.items.some(
        (i: { bookId: string }) => i.bookId === published[2].workId,
      ),
  ).toBe(true);
});

it("publishes a standalone PDF in TTRPG without creating a new bibliographic domain and rejects private access", async () => {
  await moduleLibrary("ttrpg");
  await worker();
  const title = "PDF " + randomUUID(),
    bytes = Buffer.from("%PDF-1.4\n" + title + "\n%%EOF"),
    f = await arrive(title + ".pdf", bytes),
    item = await settled(f.id);
  expect(item.workType).toBe("book");
  expect(
    (
      await ctx.pool.query(
        "SELECT r.format,r.domain_module FROM representations r JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1",
        [item.workId],
      )
    ).rows[0],
  ).toMatchObject({ format: "pdf", domain_module: "books" });
  await expect(
    ctx.ctx.files.requireLibraryAccess(randomUUID(), item.fileId!),
  ).rejects.toThrow("membership");
  expect(
    (
      await ctx.pool.query(
        "SELECT book_id FROM ttrpg_publication_contexts WHERE user_id=$1 AND book_id=$2",
        [randomUUID(), item.workId],
      )
    ).rowCount,
  ).toBe(0);
  expect(await fs.readFile(f.full)).toEqual(bytes);
});

it("publishes an embedded local Podcast cover through the durable companion pipeline", async () => {
  await moduleLibrary("podcasts");
  await worker();
  const title = "Embedded " + randomUUID(),
    bytes = buildTaggedMp3(title, {
      album: "Show " + randomUUID(),
      track: 4,
      year: 2026,
      cover: png,
    }),
    f = await arrive("embedded.mp3", bytes),
    item = await settled(f.id);
  const ep = (
    await ctx.pool.query(
      "SELECT cover_file_id FROM podcast_episodes WHERE id=$1",
      [item.workId],
    )
  ).rows[0];
  expect(ep.cover_file_id).toBeTruthy();
  const child = (
    await ctx.pool.query(
      "SELECT i.id,i.publication_state,a.owner FROM ingest_items i JOIN ingestion_artifacts a ON a.id=i.source_artifact_id WHERE i.parent_item_id=$1",
      [f.id],
    )
  ).rows[0];
  expect(child).toMatchObject({
    publication_state: "published",
    owner: "temporary",
  });
  expect(
    (
      await ctx.ctx.playback.getPlaybackManifest(
        ctx.userId,
        await rep(item.workId!),
      )
    ).sources,
  ).toHaveLength(1);
  expect(await fs.readFile(f.full)).toEqual(bytes);
});

it.each(["podcasts", "ttrpg"] as const)(
  "adds late %s companions without repeating completed publication work",
  async (module) => {
    await worker();
    const f = await groupFixture(module, "adventure", false),
      first = await settled(f.files[0].id),
      before = (
        await ctx.pool.query(
          "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=$1",
          [first.id],
        )
      ).rows[0].n;
    f.definition.members.push({
      name: "late.png",
      role: module === "podcasts" ? "show-artwork" : "asset",
      required: false,
    });
    const full = path.join(path.dirname(f.files[0].full), "late.png");
    await fs.writeFile(
      path.join(path.dirname(full), "feylore-ingest.json"),
      JSON.stringify(f.definition),
    );
    await fs.writeFile(full, png);
    const late = await settled((await watcher.discover(full))!.item.id);
    expect(late.workId).toBe(first.workId);
    expect(
      (
        await ctx.pool.query(
          "SELECT count(*)::int n FROM ingestion_stage_attempts WHERE item_id=$1",
          [first.id],
        )
      ).rows[0].n,
    ).toBe(before);
    expect(await fs.readFile(f.files[0].full)).toEqual(f.files[0].bytes);
  },
);

it.each(["podcasts", "ttrpg"] as const)(
  "recovers coordinated %s publication atomically with every companion",
  async (module) => {
    const child = await worker("during-publication"),
      f = await groupFixture(module),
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
          `SELECT id FROM ${module === "podcasts" ? "podcast_episodes" : "books"} WHERE title=$1`,
          [f.title],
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
    expect(
      (
        await ctx.pool.query(
          `SELECT id FROM ${module === "podcasts" ? "podcast_episodes" : "books"} WHERE title=$1`,
          [f.title],
        )
      ).rowCount,
    ).toBe(1);
    for (const file of f.files)
      expect(await fs.readFile(file.full)).toEqual(file.bytes);
  },
);
