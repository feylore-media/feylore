import { fork, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import JSZip from "jszip";
import { beforeAll, afterAll, afterEach, expect, it } from "vitest";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { buildTaggedMp3 } from "./fixtures/audio/build-mp3.js";
import { IngestWatcher } from "../src/server/modules/ingest/watcher.js";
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
  throw new Error("Group acceptance timeout");
}
async function worker(boundary = "", environment: Record<string, string> = {}) {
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
        ...environment,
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
async function transportFixture(nested = false) {
  await ctx.pool.query(
    "UPDATE libraries SET content_type='audiobook' WHERE id=$1",
    [ctx.libraryId],
  );
  const title = "Transport " + randomUUID(),
    zip = new JSZip();
  const definition: GroupDefinition = {
    key: "archive",
    module: "audiobooks",
    title,
    artists: [],
    publication: "coordinated",
    members: [
      { name: "one.mp3", role: "content", disc: 1, track: 1, required: true },
      { name: "two.mp3", role: "content", disc: 2, track: 1, required: true },
      { name: "cover.png", role: "artwork", required: true },
    ],
  };
  if (nested) {
    definition.members[0].name = "Disc 1/01.mp3";
    definition.members[1].name = "Disc 2/01.mp3";
  }
  zip.file("album/feylore-ingest.json", JSON.stringify(definition));
  zip.file(
    "album/" + definition.members[0].name,
    buildTaggedMp3(title + " one", { album: title, disc: 1, track: 1 }),
  );
  zip.file(
    "album/" + definition.members[1].name,
    buildTaggedMp3(title + " two", { album: title, disc: 2, track: 1 }),
  );
  zip.file("album/cover.png", png);
  const full = path.join(ctx.ingestRoot, randomUUID() + ".zip"),
    bytes = await zip.generateAsync({
      type: "nodebuffer",
      compression: "DEFLATE",
    });
  await fs.writeFile(full, bytes);
  const arrival = await watcher.discover(full);
  return { title, full, bytes, id: arrival!.item.id };
}
async function finishTransport(
  f: Awaited<ReturnType<typeof transportFixture>>,
) {
  const parent = await settled(f.id);
  expect(parent.status, parent.error ?? "").toBe("completed");
  expect(parent.workId).toBeNull();
  const children = (
    await ctx.pool.query(
      "SELECT id FROM ingest_items WHERE parent_item_id=$1 ORDER BY id",
      [f.id],
    )
  ).rows;
  expect(children).toHaveLength(3);
  const items = [];
  for (const child of children) {
    const item = await settled(child.id);
    expect(item.publicationState, item.error ?? "").toBe("published");
    items.push(item);
    await cleanup(item.id);
  }
  expect(new Set(items.map((i) => i.workId)).size).toBe(1);
  await cleanup(f.id);
  expect(
    (
      await ctx.pool.query(
        "SELECT 1 FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%' AND lifecycle<>'retired'",
        [f.id],
      )
    ).rowCount,
  ).toBe(0);
  expect(await fs.readFile(f.full)).toEqual(f.bytes);
  expect(
    (
      await ctx.pool.query(
        "SELECT DISTINCT stage FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped')",
        [f.id],
      )
    ).rowCount,
  ).toBe(10);
  return items;
}
it("extracts bounded ZIP transport into ordinary grouped durable items and retains the original", async () => {
  await worker();
  const f = await transportFixture();
  await finishTransport(f);
});
it("publishes explicit nested archive disc members with repeated basenames", async () => {
  await worker();
  await finishTransport(await transportFixture(true));
});
it.each(["during-extraction", "after-publication"])(
  "recovers transport worker termination %s",
  async (boundary) => {
    const child = await worker(boundary),
      f = await transportFixture();
    let run: string | undefined;
    await until(async () => {
      const rows = (
        await ctx.pool.query(
          "SELECT id FROM job_runs WHERE correlation_id=$1 AND status='running'",
          [f.id],
        )
      ).rows;
      run = rows.find((r) => reached.has(r.id))?.id;
      return !!run;
    });
    await stop(child, true);
    await ctx.pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
      [run],
    );
    await worker();
    await finishTransport(f);
    expect(
      (
        await ctx.pool.query("SELECT 1 FROM audiobooks WHERE title=$1", [
          f.title,
        ])
      ).rowCount,
    ).toBe(1);
  },
);

it.each(["traversal", "nested-transport"])(
  "rejects %s ZIP inputs without independent publication or escaping staging",
  async (kind) => {
    await worker();
    const zip = new JSZip();
    zip.file(
      kind === "traversal" ? "../escaped.mp3" : "nested.zip",
      buildTaggedMp3("Unsafe " + randomUUID()),
    );
    const full = path.join(ctx.ingestRoot, randomUUID() + ".zip"),
      bytes = await zip.generateAsync({ type: "nodebuffer" });
    await fs.writeFile(full, bytes);
    const arrival = await watcher.discover(full),
      item = await settled(arrival!.item.id);
    expect(item.terminalState).toBe("unsupported");
    expect(item.workId).toBeNull();
    expect(
      (
        await ctx.pool.query(
          "SELECT 1 FROM ingest_items WHERE parent_item_id=$1",
          [item.id],
        )
      ).rowCount,
    ).toBe(0);
    await expect(
      fs.stat(path.join(ctx.libraryRoot, "escaped.mp3")),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(await fs.readFile(full)).toEqual(bytes);
  },
);
it.each(["rar", "7z"])(
  "records an explicit unavailable %s reader and retains the archive",
  async (extension) => {
    await worker("", {
      ARCHIVE_READER_PATH: path.join(ctx.ingestRoot, "missing-reader.exe"),
    });
    const full = path.join(ctx.ingestRoot, randomUUID() + "." + extension),
      bytes = Buffer.from("Unavailable reader fixture");
    await fs.writeFile(full, bytes);
    const arrival = await watcher.discover(full),
      item = await settled(arrival!.item.id);
    expect(item.terminalState).toBe("unsupported");
    expect(item.workId).toBeNull();
    expect(
      (
        await ctx.pool.query(
          "SELECT outcome,reason FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='validation'",
          [item.id],
        )
      ).rows,
    ).toEqual([{ outcome: "blocked", reason: "capability_unavailable" }]);
    expect(await fs.readFile(full)).toEqual(bytes);
  },
);

it("rechecks the original watched authority for every extracted member and recovers after explicit retry", async () => {
  const child = await worker("after-publication"),
    f = await transportFixture();
  await until(async () =>
    (
      await ctx.pool.query(
        "SELECT id FROM job_runs WHERE correlation_id=$1 AND status='running'",
        [f.id],
      )
    ).rows.some((r) => reached.has(r.id)),
  );
  await stop(child, true);
  await ctx.pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE correlation_id=$1 AND status='running'",
    [f.id],
  );
  await ctx.pool.query(
    "UPDATE ingest_roots SET owner_user_id=NULL WHERE id=$1",
    [ctx.ingestRootId],
  );
  await worker();
  await until(
    async () =>
      !!(
        await ctx.pool.query(
          "SELECT 1 FROM ingest_items WHERE parent_item_id=$1 AND terminal_state='needs_attention'",
          [f.id],
        )
      ).rowCount,
  );
  expect(
    (await ctx.pool.query("SELECT 1 FROM audiobooks WHERE title=$1", [f.title]))
      .rowCount,
  ).toBe(0);
  expect(
    (
      await ctx.pool.query(
        "SELECT 1 FROM ingestion_artifacts WHERE item_id=$1 AND lifecycle='verified'",
        [f.id],
      )
    ).rowCount,
  ).toBe(4);
  const group = (
    await ctx.pool.query(
      "SELECT DISTINCT gm.group_id FROM ingestion_group_members gm JOIN ingest_items i ON i.id=gm.item_id WHERE i.parent_item_id=$1",
      [f.id],
    )
  ).rows[0].group_id;
  await until(
    async () =>
      !(
        await ctx.pool.query(
          "SELECT 1 FROM job_runs j JOIN ingest_items i ON i.id=j.correlation_id WHERE i.parent_item_id=$1 AND j.status='running'",
          [f.id],
        )
      ).rowCount,
  );
  await ctx.pool.query("UPDATE ingest_roots SET owner_user_id=$2 WHERE id=$1", [
    ctx.ingestRootId,
    ctx.userId,
  ]);
  const retry = await ctx.app.inject({
    method: "POST",
    url: `/api/v1/ingest/groups/${group}/retry`,
    headers: { cookie: ctx.cookie },
    payload: {},
  });
  expect(retry.statusCode, retry.body).toBe(200);
  await finishTransport(f);
});
