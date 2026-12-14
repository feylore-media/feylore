import { fork, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { beforeAll, afterAll, expect, it } from "vitest";
import { createPool, createDb } from "../src/server/db/client.js";
import { seed } from "../src/server/db/seed.js";
import { JobService } from "../src/server/modules/jobs/service.js";
import { registry, task } from "./helpers/execution-worker.js";
import { createDefaultPolicy } from "../src/shared/processing-policy.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";

const url = process.env.FEYLORE_EXECUTION_TEST_URL;
if (!url || !new URL(url).pathname.includes("test"))
  throw new Error("Isolated PostgreSQL required");
const pool = createPool(url);
const jobs = new JobService(createDb(pool), url, registry());
const workers: ChildProcess[] = [];
const reached = new Set<string>();
const roots: string[] = [];
const fixtureItems: string[] = [];
async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 250; i++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Timed out waiting for recovery");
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
        FEYLORE_CRASH_WORKER: "false",
        FEYLORE_TEST_BOUNDARY: boundary,
      },
    },
  );
  workers.push(child);
  let ready = false;
  child.on(
    "message",
    (message: { event: string; id: string; message?: string }) => {
      if (message.event === "pipeline-error") console.error(message.message);
      if (message.event === "ready") ready = true;
      if (message.event === "boundary") reached.add(message.id);
    },
  );
  await until(() => ready);
  return child;
}
async function stop(child: ChildProcess, kill = false) {
  if (kill) child.kill();
  else child.send("stop");
  await until(() => child.exitCode !== null || child.signalCode !== null);
}
async function settled(id: string, status = "completed") {
  await until(async () => (await jobs.getJob(id))?.status === status);
}
async function fixture(retire = false) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "feylore-transfer-"));
  roots.push(root);
  await fs.mkdir(path.join(root, "source"));
  await fs.mkdir(path.join(root, "destination"));
  const source = randomUUID(),
    destination = randomUUID(),
    library = randomUUID(),
    itemId = randomUUID(),
    owner = randomUUID();
  const title = "Recovery " + itemId;
  fixtureItems.push(itemId);
  const bytes = await buildMinimalEpub({ title });
  const sourcePath = path.join(root, "source", "source.epub");
  await fs.writeFile(sourcePath, bytes);
  await pool.query(
    "INSERT INTO users(id,email,username,display_name,password_hash) VALUES($1::uuid,$2,$1::text,'Recovery','unused')",
    [owner, owner + "@test.local"],
  );
  await pool.query(
    "INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE name='admin'",
    [owner],
  );
  await pool.query(
    "INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Source',$2),($3,'Destination',$4)",
    [
      source,
      path.join(root, "source"),
      destination,
      path.join(root, "destination"),
    ],
  );
  await pool.query(
    "INSERT INTO libraries(id,name,content_type,storage_location_id) VALUES($1,'Books','book',$2)",
    [library, destination],
  );
  await pool.query(
    "INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,target_library_id,submitted_by_user_id,source_size,source_checksum,policy_snapshot) VALUES($1::uuid,'upload',$1::text,'source.epub',$2,'source.epub',$3,$4,$5,$6,$7)",
    [
      itemId,
      source,
      library,
      owner,
      bytes.length,
      createHash("sha256").update(bytes).digest("hex"),
      {
        metadata: "embedded-only",
        module: "books",
        authorization: {},
        retainOriginal: !retire,
        ...(retire ? { retirement: "delete-after-publication" } : {}),
        processing: createDefaultPolicy("books"),
      },
    ],
  );
  return { root, source, destination, itemId, owner, sourcePath, bytes, title };
}
async function transfer(itemId: string) {
  return (
    await pool.query(
      "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
      [itemId],
    )
  ).rows[0];
}
async function published(f: Awaited<ReturnType<typeof fixture>>) {
  const item = (
    await pool.query("SELECT * FROM ingest_items WHERE id=$1", [f.itemId])
  ).rows[0];
  expect(item.publication_state).toBe("published");
  expect(
    (await pool.query("SELECT id FROM books WHERE title=$1", [f.title]))
      .rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query(
        "SELECT * FROM library_memberships WHERE user_id=$1 AND target_id=$2",
        [f.owner, item.work_id],
      )
    ).rowCount,
  ).toBe(1);
  expect(
    (
      await pool.query("SELECT * FROM search_documents WHERE entity_id=$1", [
        item.work_id,
      ])
    ).rowCount,
  ).toBe(1);
  const t = await transfer(f.itemId);
  expect(
    await fs.readFile(path.join(f.root, "destination", t.destination_path)),
  ).toEqual(f.bytes);
  expect(
    (
      await pool.query(
        "SELECT id FROM job_runs WHERE type='ingest.cleanup' AND operation_key=$1",
        ["cleanup:" + f.itemId],
      )
    ).rowCount,
  ).toBe(1);
  return t;
}
beforeAll(async () => {
  await seed(createDb(pool));
  await jobs.start();
});
afterAll(async () => {
  for (const child of workers) if (child.connected) child.send("stop");
  await until(() =>
    workers.every(
      (child) => child.exitCode !== null || child.signalCode !== null,
    ),
  );
  await jobs.stop();
  await pool.query(
    "UPDATE job_runs SET status='cancelled',cancel_requested_at=now() WHERE type='ingest.cleanup' AND correlation_id=ANY($1) AND status='queued'",
    [fixtureItems],
  );
  const fixtures = await pool.query(
    "SELECT i.id,i.work_id,i.submitted_by_user_id,i.source_storage_location_id,i.target_library_id,l.storage_location_id FROM ingest_items i JOIN libraries l ON l.id=i.target_library_id WHERE i.id=ANY($1)",
    [fixtureItems],
  );
  for (const fixture of fixtures.rows) {
    await pool.query("DELETE FROM ingest_items WHERE id=$1", [fixture.id]);
    if (fixture.work_id) {
      await pool.query(
        "DELETE FROM creative_work_expressions WHERE work_type='book' AND work_id=$1",
        [fixture.work_id],
      );
      await pool.query(
        "DELETE FROM search_documents WHERE entity_type='book' AND entity_id=$1",
        [fixture.work_id],
      );
      await pool.query("DELETE FROM books WHERE id=$1", [fixture.work_id]);
    }
    await pool.query("DELETE FROM files WHERE storage_location_id=ANY($1)", [
      [fixture.source_storage_location_id, fixture.storage_location_id],
    ]);
    await pool.query("DELETE FROM libraries WHERE id=$1", [
      fixture.target_library_id,
    ]);
    await pool.query("DELETE FROM storage_locations WHERE id=ANY($1)", [
      [fixture.source_storage_location_id, fixture.storage_location_id],
    ]);
    await pool.query("DELETE FROM users WHERE id=$1", [
      fixture.submitted_by_user_id,
    ]);
  }
  await pool.end();
  for (const root of roots) await fs.rm(root, { recursive: true, force: true });
});

it.each([
  "partial-copy",
  "after-copy",
  "before-finalization",
  "after-finalization-link",
  "after-finalization",
  "during-publication",
  "after-publication",
])(
  "recovers actual worker termination at %s",
  async (boundary) => {
    const f = await fixture();
    const id = await jobs.enqueue(task, { mode: "pipeline", itemId: f.itemId });
    const first = await worker(boundary);
    await until(() => reached.has(id));
    const before = await transfer(f.itemId);
    const temporary = await fs.stat(
      path.join(f.root, "destination", before.temporary_path),
    );
    await stop(first, true);
    await pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
      [id],
    );
    const replacement = await worker();
    await settled(id);
    const t = await published(f);
    const destination = await fs.stat(
      path.join(f.root, "destination", t.destination_path),
    );
    expect(destination.ino).toBe(temporary.ino);
    if (boundary !== "partial-copy")
      expect(destination.mtimeMs).toBe(temporary.mtimeMs);
    expect(await fs.readFile(f.sourcePath)).toEqual(f.bytes);
    const cleanup = await jobs.enqueue(task, {
      mode: "cleanup",
      itemId: f.itemId,
    });
    await settled(cleanup);
    expect((await transfer(f.itemId)).cleanup_state).toBe("completed");
    expect((await transfer(f.itemId)).retirement_state).toBe("retained");
    expect(await fs.readFile(f.sourcePath)).toEqual(f.bytes);
    await stop(replacement);
  },
  30_000,
);

it.each([
  "after-retirement-move",
  "before-retirement-delete",
  "after-retirement-delete",
])(
  "recovers explicit source retirement at %s",
  async (boundary) => {
    const f = await fixture(true);
    const first = await worker();
    const importId = await jobs.enqueue(task, {
      mode: "pipeline",
      itemId: f.itemId,
    });
    await settled(importId);
    await stop(first);
    const cleanup = await jobs.enqueue(task, {
      mode: "cleanup",
      itemId: f.itemId,
    });
    const retiring = await worker(boundary);
    await until(() => reached.has(cleanup));
    await stop(retiring, true);
    await pool.query(
      "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
      [cleanup],
    );
    const replacement = await worker();
    await settled(cleanup);
    await published(f);
    expect((await transfer(f.itemId)).retirement_state).toBe("retired");
    await expect(fs.stat(f.sourcePath)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await stop(replacement);
  },
  30_000,
);

it("preserves published media when the import is cancelled after publication", async () => {
  const f = await fixture();
  const id = await jobs.enqueue(task, { mode: "pipeline", itemId: f.itemId });
  const child = await worker("after-publication");
  await until(() => reached.has(id));
  await jobs.cancel(id);
  child.send("release");
  await settled(id, "cancelled");
  await published(f);
  expect(await fs.readFile(f.sourcePath)).toEqual(f.bytes);
  await stop(child);
});

it("retains a recovery copy when the final name disappears during source retirement", async () => {
  const f = await fixture(true);
  const first = await worker();
  const importId = await jobs.enqueue(task, {
    mode: "pipeline",
    itemId: f.itemId,
  });
  await settled(importId);
  await stop(first);
  const cleanup = await jobs.enqueue(task, {
    mode: "cleanup",
    itemId: f.itemId,
  });
  const retiring = await worker("before-retirement-delete");
  await until(() => reached.has(cleanup));
  const t = await transfer(f.itemId);
  await fs.unlink(path.join(f.root, "destination", t.destination_path));
  retiring.send("release");
  await settled(cleanup);
  await published(f);
  expect((await transfer(f.itemId)).retirement_state).toBe("retired");
  await stop(retiring);
});

it.each(["changed-source", "revoked-source", "revoked-destination"])(
  "blocks destructive cleanup for %s",
  async (condition) => {
    const f = await fixture(true);
    const child = await worker();
    const id = await jobs.enqueue(task, { mode: "pipeline", itemId: f.itemId });
    await settled(id);
    if (condition === "changed-source")
      await fs.writeFile(f.sourcePath, "new source contents");
    else
      await pool.query(
        "UPDATE storage_locations SET kind='read_only' WHERE id=$1",
        [condition === "revoked-source" ? f.source : f.destination],
      );
    const cleanup = await jobs.enqueue(task, {
      mode: "cleanup",
      itemId: f.itemId,
    });
    await settled(cleanup, "failed");
    expect((await transfer(f.itemId)).retirement_state).not.toBe("retired");
    expect(await fs.readFile(f.sourcePath)).toEqual(
      condition === "changed-source"
        ? Buffer.from("new source contents")
        : f.bytes,
    );
    await published(f);
    await stop(child);
  },
);

it("preserves an unrelated file that appears at the reserved final name", async () => {
  const f = await fixture();
  const id = await jobs.enqueue(task, { mode: "pipeline", itemId: f.itemId });
  const first = await worker("before-finalization");
  await until(() => reached.has(id));
  const t = await transfer(f.itemId);
  const final = path.join(f.root, "destination", t.destination_path);
  await fs.mkdir(path.dirname(final), { recursive: true });
  await fs.writeFile(final, "unrelated media");
  await stop(first, true);
  await pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [id],
  );
  const replacement = await worker();
  await settled(id, "failed");
  expect(await fs.readFile(final, "utf8")).toBe("unrelated media");
  expect(await fs.readFile(f.sourcePath)).toEqual(f.bytes);
  expect(
    (await pool.query("SELECT id FROM books WHERE title=$1", [f.title]))
      .rowCount,
  ).toBe(0);
  await stop(replacement);
});

it("recovers a partial destination after disk exhaustion", async () => {
  const f = await fixture();
  const id = await jobs.enqueue(task, { mode: "pipeline", itemId: f.itemId });
  const first = await worker("disk-full");
  // Capacity failures defer the same run. Verify both clocks before
  // advancing them in the isolated database to simulate restored capacity.
  await until(
    async () =>
      !!(
        await pool.query(
          `SELECT 1 FROM job_runs j JOIN ingest_items i ON i.id=$2
     WHERE j.id=$1 AND j.status='queued' AND j.outcome='transient'
     AND j.eligible_at>now() AND i.execution_state='waiting'
     AND i.error='storage_capacity_unavailable' AND i.retry_eligible_at>now()`,
          [id, f.itemId],
        )
      ).rowCount,
  );
  await stop(first);
  const t = await transfer(f.itemId);
  expect(await fs.readFile(f.sourcePath)).toEqual(f.bytes);
  expect(
    (await pool.query("SELECT id FROM books WHERE title=$1", [f.title]))
      .rowCount,
  ).toBe(0);
  await pool.query(
    "UPDATE ingest_items SET retry_eligible_at=now() WHERE id=$1",
    [f.itemId],
  );
  await pool.query("UPDATE job_runs SET eligible_at=now() WHERE id=$1", [id]);
  const replacement = await worker();
  await settled(id);
  const completed = await published(f);
  expect(completed.temporary_path).toBe(t.temporary_path);
  await stop(replacement);
});

it("tracks and retains a file created before its inode checkpoint", async () => {
  const f = await fixture();
  const id = await jobs.enqueue(task, { mode: "pipeline", itemId: f.itemId });
  const first = await worker("after-temporary-create");
  await until(() => reached.has(id));
  const old = await transfer(f.itemId);
  await stop(first, true);
  await pool.query(
    "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
    [id],
  );
  const replacement = await worker();
  await settled(id);
  await published(f);
  expect(
    await fs.stat(path.join(f.root, "destination", old.temporary_path)),
  ).toBeTruthy();
  const cleanup = await jobs.enqueue(task, {
    mode: "cleanup",
    itemId: f.itemId,
  });
  await settled(cleanup, "failed");
  expect((await transfer(f.itemId)).cleanup_reason).toBe(
    "unconfirmed_temporary",
  );
  expect(await fs.readFile(f.sourcePath)).toEqual(f.bytes);
  await stop(replacement);
});

it("lets enrichment update the ingest item while cleanup waits for the work", async () => {
  const f = await fixture(true);
  const child = await worker();
  const enrichment = await pool.connect();
  try {
    await settled(
      await jobs.enqueue(task, { mode: "pipeline", itemId: f.itemId }),
    );
    let cleanup: string;
    await enrichment.query("BEGIN");
    try {
      const locked = await enrichment.query(
        "SELECT pg_backend_pid() AS pid FROM books WHERE title=$1 FOR UPDATE",
        [f.title],
      );
      cleanup = await jobs.enqueue(task, { mode: "cleanup", itemId: f.itemId });
      await until(
        async () =>
          !!(
            await pool.query(
              "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND $1=ANY(pg_blocking_pids(pid))",
              [locked.rows[0].pid],
            )
          ).rowCount,
      );
      // This is the second lock acquired by metadata enrichment. NOWAIT
      // makes the reversed order fail deterministically without a deadlock.
      await enrichment.query(
        "SELECT id FROM ingest_items WHERE id=$1 FOR NO KEY UPDATE NOWAIT",
        [f.itemId],
      );
      await enrichment.query("COMMIT");
    } catch (error) {
      await enrichment.query("ROLLBACK");
      throw error;
    }
    await settled(cleanup);
    expect((await transfer(f.itemId)).retirement_state).toBe("retired");
    await published(f);
  } finally {
    enrichment.release();
    await stop(child);
  }
});

it("requires live canonical registration before source retirement", async () => {
  const f = await fixture(true);
  const child = await worker();
  const id = await jobs.enqueue(task, { mode: "pipeline", itemId: f.itemId });
  await settled(id);
  await pool.query(
    "DELETE FROM representation_files WHERE file_id=(SELECT file_id FROM ingest_items WHERE id=$1)",
    [f.itemId],
  );
  const cleanup = await jobs.enqueue(task, {
    mode: "cleanup",
    itemId: f.itemId,
  });
  await settled(cleanup, "failed");
  expect((await transfer(f.itemId)).cleanup_reason).toBe(
    "publication_registration_changed",
  );
  expect(await fs.readFile(f.sourcePath)).toEqual(f.bytes);
  await stop(child);
});

it("retries failed file registration using the verified destination", async () => {
  const f = await fixture();
  await pool.query(
    "CREATE OR REPLACE FUNCTION test_reject_registration() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS(SELECT 1 FROM system_settings WHERE key='test.reject.registration' AND value->>'storageId'=NEW.storage_location_id::text) THEN RAISE EXCEPTION 'test registration rejection'; END IF; RETURN NEW; END $$",
  );
  await pool.query(
    "CREATE TRIGGER test_reject_registration BEFORE INSERT ON files FOR EACH ROW EXECUTE FUNCTION test_reject_registration()",
  );
  await pool.query(
    "INSERT INTO system_settings(key,value) VALUES('test.reject.registration',$1)",
    [{ storageId: f.destination }],
  );
  const id = await jobs.enqueue(task, { mode: "pipeline", itemId: f.itemId });
  const first = await worker();
  await settled(id, "failed");
  await stop(first);
  const t = await transfer(f.itemId);
  const original = await fs.stat(
    path.join(f.root, "destination", t.destination_path),
  );
  expect(
    (await pool.query("SELECT id FROM books WHERE title=$1", [f.title]))
      .rowCount,
  ).toBe(0);
  await pool.query(
    "DELETE FROM system_settings WHERE key='test.reject.registration'",
  );
  await pool.query("DROP TRIGGER test_reject_registration ON files");
  await pool.query("DROP FUNCTION test_reject_registration()");
  const retry = await jobs.enqueue(task, {
    mode: "pipeline",
    itemId: f.itemId,
  });
  const replacement = await worker();
  await settled(retry);
  const completed = await published(f);
  expect(
    (
      await fs.stat(
        path.join(f.root, "destination", completed.destination_path),
      )
    ).ino,
  ).toBe(original.ino);
  expect(
    (
      await fs.stat(
        path.join(f.root, "destination", completed.destination_path),
      )
    ).mtimeMs,
  ).toBe(original.mtimeMs);
  expect(await fs.readFile(f.sourcePath)).toEqual(f.bytes);
  await stop(replacement);
});
