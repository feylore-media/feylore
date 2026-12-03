import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createPool, createDb } from "../src/server/db/client.js";
import { executionScope } from "../src/server/db/execution-fence.js";
import { IngestionStateService } from "../src/server/modules/ingest/state-service.js";

const url = process.env.FEYLORE_EXECUTION_TEST_URL;
if (!url || !new URL(url).pathname.includes("test")) throw new Error("Isolated PostgreSQL test URL required");
const pool = createPool(url);
const db = createDb(pool);
const state = new IngestionStateService(db);
const items = [randomUUID(),randomUUID()];
const storage = randomUUID(), run = randomUUID(), attempt = randomUUID();
let batch: string;
const owner = { runId:run, attemptId:attempt, correlationId:items[0]!, controller:new AbortController() };
beforeAll(async () => {
  await pool.query("INSERT INTO storage_locations(id,name,root_path) VALUES($1,'Test','unused')",[storage]);
  for (const id of items) await pool.query(`INSERT INTO ingest_items(id,source_kind,source_identity,source_path,
    source_storage_location_id,original_filename) VALUES($1::uuid,'upload',$1::text,'source.epub',$2,'source.epub')`,[id,storage]);
  await pool.query(`INSERT INTO job_runs(id,type,task_key,status,execution_id,lease_until)
    VALUES($1::uuid,'ingest.process',$1::text,'running',$2,now()+interval '5 minutes')`,[run,attempt]);
  await pool.query("INSERT INTO job_execution_attempts(id,run_id,worker_id) VALUES($1,$2,$3)",[attempt,run,randomUUID()]);
});
afterAll(async () => { await pool.end(); });

it("persists batch, group, policy, artifact and checkpoint across connection restart", async () => {
  batch = await state.createBatch(null,items);
  await state.group(batch,"multipart",items.map((itemId,position)=>({itemId,position})));
  await state.snapshotPolicy(items[0]!,{version:1,metadata:"embedded-only",retainSource:true});
  await executionScope.run(owner,async () => {
    const id = await state.startAttempt(items[0]!,"extraction","opf",{id:"feylore.epub.opf",version:"1.0",contractVersion:"1",configurationVersion:"1"});
    await state.artifact(items[0]!,{key:"source",owner:"source",lifecycle:"verified",storageId:storage,
      relativePath:"source.epub",checksum:"abc",size:100,evidence:{algorithm:"sha256"},attemptId:id});
    await state.checkpoint(id,"completed",{title:"Persisted"});
  });
  const restartedPool = createPool(url!);
  try {
    const recovered = await new IngestionStateService(createDb(restartedPool)).recover(items[0]!);
    expect(recovered.item.policy_snapshot.metadata).toBe("embedded-only");
    expect(recovered.attempts[0].checkpoint.title).toBe("Persisted");
    expect(recovered.attempts[0].implementation_version).toBe("1.0");
    expect(recovered.artifacts[0].owner).toBe("source");
    expect((await state.readBatch(batch)).items).toHaveLength(2);
  } finally { await restartedPool.end(); }
});

it("enforces concurrent operation uniqueness and rejects stale checkpoint owners", async () => {
  await executionScope.run(owner,async () => {
    const create = () => state.startAttempt(items[0]!,"organization","name",{id:"naming",version:"1",contractVersion:"1",configurationVersion:"1"});
    const results = await Promise.allSettled([create(),create()]);
    expect(results.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    const id = (results.find(result=>result.status==="fulfilled") as PromiseFulfilledResult<string>).value;
    await pool.query("UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",[run]);
    await expect(state.checkpoint(id,"completed",{})).rejects.toThrow();
  });
});

it("keeps independent state and retry on the same item", async () => {
  await state.statuses(items[1]!,{execution:"settled",publication:"unpublished",enrichment:"pending"});
  await state.retry(items[1]!,new Date());
  const recovered = await state.recover(items[1]!);
  expect(recovered.item.id).toBe(items[1]);
  expect(recovered.item.execution_state).toBe("waiting");
  expect(recovered.item.publication_state).toBe("unpublished");
  expect(recovered.item.enrichment_state).toBe("pending");
});

it("replays identical intent transitions and rejects conflicting reservations", async () => {
  const artifact = await state.artifact(items[1]!,{key:"verified",owner:"managed",lifecycle:"verified",
    storageId:storage,relativePath:"verified.epub",checksum:"verified",size:20,evidence:{algorithm:"sha256"}});
  await state.reserveTransfer(items[1]!,artifact,storage,"destination.epub","temporary.epub");
  await state.reserveTransfer(items[1]!,artifact,storage,"destination.epub","temporary.epub");
  await expect(state.reserveTransfer(items[1]!,artifact,storage,"other.epub","temporary.epub")).rejects.toThrow();
  await state.updateTransfer(items[1]!,"reserved","prepared",{size:20,checksum:"verified"});
  await state.updateTransfer(items[1]!,"reserved","prepared",{checksum:"verified",size:20});
  await expect(state.updateTransfer(items[1]!,"prepared","registered",{})).rejects.toThrow();
  await state.publicationIntent(items[1]!,artifact);
  await state.publicationIntent(items[1]!,artifact);
  const recovered = await state.recover(items[1]!);
  expect(recovered.transfer.state).toBe("prepared");
  expect(recovered.publication.state).toBe("pending");
});
