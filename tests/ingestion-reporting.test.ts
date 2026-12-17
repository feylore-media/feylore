import { beforeAll, afterAll, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import { IngestionReportingService } from "../src/server/modules/ingest/reporting.js";
import {
  IngestionReportNotificationSource,
  deliverIngestionReports,
} from "../src/server/modules/notifications/sources/ingestion-report.js";
import { IngestionStateService } from "../src/server/modules/ingest/state-service.js";
import { ingestionReportCsv } from "../src/shared/ingestion-reporting.js";

let test: IngestTestContext, reports: IngestionReportingService, liveId: string;
const batch = randomUUID(),
  ids = Array.from({ length: 9 }, () => randomUUID());
beforeAll(async () => {
  test = await createIngestTestContext(
    `reports-${randomUUID()}@test.local`,
    true,
  );
  reports = new IngestionReportingService(test.ctx.db);
  await test.pool.query(
    "INSERT INTO ingestion_batches(id,owner_id,discovery_closed) VALUES($1,$2,true)",
    [batch, test.userId],
  );
  const states = [
    "completed",
    "completed_deferred",
    "partial",
    "needs_attention",
    "duplicate",
    "unsupported",
    "failed",
    "cancelled",
    "completed",
  ];
  for (const [n, id] of ids.entries()) {
    const outcome = states[n];
    await test.pool.query(
      `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,submitted_by_user_id,target_library_id,batch_id,status,execution_state,publication_state,enrichment_state,terminal_state,error,completed_at,policy_snapshot)
      VALUES($1::uuid,'upload',$1::text,'private/source.epub',$2,$3,$4,$5,$6,'completed','settled',$7,$8,$9,$10,now(),$11)`,
      [
        id,
        test.ingestStorageId,
        n === 8 ? '=HYPERLINK("bad")' : `fixture-${n}.epub`,
        test.userId,
        test.libraryId,
        batch,
        ["completed", "completed_deferred", "partial"].includes(outcome!)
          ? "published"
          : "unpublished",
        outcome === "completed_deferred" ? "pending" : "none",
        [
          "needs_attention",
          "duplicate",
          "unsupported",
          "failed",
          "cancelled",
        ].includes(outcome!)
          ? outcome === "cancelled"
            ? "needs_attention"
            : outcome
          : null,
        outcome === "cancelled" ? "cancel_requested" : null,
        {
          module: "books",
          metadata: "embedded-only",
          processing: {},
          credentials: { apiKey: "never-export" },
        },
      ],
    );
  }
  await stage(ids[0]!, "conversion", "skipped", "policy_disabled");
  await stage(ids[2]!, "conversion", "skipped", "converter_unavailable", {
    result: { outcome: "fallback" },
  });
  await stage(ids[3]!, "identification", "needs-review", "identity_ambiguous");
  await stage(ids[6]!, "publication", "failed", "stage_failed", {
    timing: { failureClass: "internal_failure" },
  });
});
afterAll(async () => {
  if (!test) return;
  await destroyIngestTestContext(test);
  await fs.rm(test.ingestRoot, { recursive: true, force: true });
  await fs.rm(test.libraryRoot, { recursive: true, force: true });
});
async function stage(
  id: string,
  name: string,
  outcome: string,
  reason: string,
  checkpoint: unknown = {},
) {
  await test.pool.query(
    `INSERT INTO ingestion_stage_attempts(id,item_id,operation_key,stage,implementation,implementation_version,contract_version,configuration_version,outcome,reason,checkpoint,finished_at)
    VALUES(gen_random_uuid(),$1,gen_random_uuid()::text,$2,'test','1','1','1',$3,$4,$5,now())`,
    [id, name, outcome, reason, checkpoint],
  );
}
const get = (url: string, cookie = test.cookie) =>
  test.app.inject({ method: "GET", url, headers: { cookie } });
it("projects all outcomes and policy skips without conflating fallback failures", async () => {
  const r = await reports.batch(batch, test.userId, { limit: 100 });
  expect(r.complete).toBe(true);
  expect(r.total).toBe(9);
  expect(r.deferred).toBe(1);
  expect(r.items.map((i) => i.outcome).sort()).toEqual(
    [
      "completed",
      "completed",
      "completed_deferred",
      "partial",
      "needs_attention",
      "duplicate",
      "unsupported",
      "failed",
      "cancelled",
    ].sort(),
  );
  expect(r.items.find((i) => i.id === ids[0])?.stages[0]).toMatchObject({
    outcome: "skipped",
    reason: "policy_disabled",
  });
  expect(r.items.find((i) => i.id === ids[2])?.stages[0]).toMatchObject({
    outcome: "failed",
    reason: "converter_unavailable",
  });
  expect(r.outcomes).toMatchObject({
    partial: 1,
    completed: 2,
    needs_attention: 1,
  });
  expect(r.exceptions).toContainEqual({
    reason: "identity_ambiguous",
    count: 1,
  });
  const identityReview = (
    await reports.items(test.userId, {
      itemId: ids[3],
      canRetry: true,
      canResolveIdentity: true,
    })
  ).items[0]!;
  expect(identityReview.availableActions).toContain("resolve_identity");
  expect(identityReview.availableActions).not.toContain("retry");
  expect(r.items.find((i) => i.id === ids[6])?.issue).toMatchObject({
    code: "stage_failed",
    failureClass: "internal_failure",
    causeUndetermined: false,
  });
});
it("uses the latest attempt per stage when projecting failure classifications", async () => {
  await stage(ids[6]!, "publication", "completed", "registered");
  await test.pool.query(
    "UPDATE ingestion_stage_attempts SET started_at=now()+interval '1 second',finished_at=now()+interval '1 second' WHERE item_id=$1 AND stage='publication' AND outcome='completed'",
    [ids[6]],
  );
  const item = (
    await reports.items(test.userId, { itemId: ids[6], canRetry: true })
  ).items[0]!;
  expect(item.issue?.failureClass).toBeNull();
  expect(item.issue?.causeUndetermined).toBe(true);
});
it("serves dedicated owner-scoped activity with separate status dimensions", async () => {
  const response = await get("/api/v1/ingest/activity?status=all&limit=100");
  expect(response.statusCode).toBe(200);
  const activity = response.json().data.items as Array<Record<string, unknown>>;
  const available = activity.find((item) => item.id === ids[0]);
  const blocked = activity.find((item) => item.id === ids[3]);
  expect(available).toMatchObject({
    userStatus: "available",
    executionState: "settled",
    issueResolution: "none",
    mediaAvailable: true,
    playbackCompatibility: "unknown",
  });
  expect(blocked).toMatchObject({
    userStatus: "needs_attention",
    issueResolution: "open",
    mediaAvailable: false,
  });
  expect(
    (await get("/api/v1/ingest/activity?limit=10", "invalid")).statusCode,
  ).toBe(401);
  const availablePage = await get(
    "/api/v1/ingest/activity?status=available&limit=1",
  );
  expect(availablePage.statusCode).toBe(200);
  expect(availablePage.json().data.items).toHaveLength(1);
  expect(availablePage.json().data.items[0].mediaAvailable).toBe(true);
  expect(availablePage.json().data.nextCursor).toBeTruthy();
  const nextPage = await get(
    `/api/v1/ingest/activity?status=available&limit=1&cursor=${availablePage.json().data.nextCursor}`,
  );
  expect(nextPage.json().data.items[0].id).not.toBe(
    availablePage.json().data.items[0].id,
  );
  const issuePage = await get(
    "/api/v1/ingest/activity?status=issues&limit=100",
  );
  expect(issuePage.statusCode).toBe(200);
  expect(
    issuePage
      .json()
      .data.items.some((item: { id: string }) => item.id === ids[3]),
  ).toBe(true);
});
it("settles independently of deferred enrichment and optional derived publication", async () => {
  const child = randomUUID();
  const artifact = randomUUID();
  await test.pool.query(
    `INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,checksum,size,evidence)
    VALUES($1,$2,'alignment:test','temporary','verified',$3,'optional.epub','test',1,'{}')`,
    [artifact, ids[0], test.ingestStorageId],
  );
  await test.pool.query(
    `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,submitted_by_user_id,batch_id,parent_item_id,source_artifact_id,policy_snapshot)
    VALUES($1::uuid,'derived',$1::text,'optional.epub',$2,'optional.epub',$3,$4,$5,$6,'{"enhancedFrom":{}}')`,
    [child, test.ingestStorageId, test.userId, batch, ids[0], artifact],
  );
  const r = await reports.batch(batch, test.userId);
  expect(r.complete).toBe(true);
  expect(r.total).toBe(10);
  expect(r.settled).toBe(9);
  expect(
    (await new IngestionStateService(test.ctx.db).readBatch(batch)).complete,
  ).toBe(true);
  expect(r.items.find((i) => i.id === ids[0])?.outcome).toBe(
    "completed_deferred",
  );
  await test.pool.query(
    "UPDATE ingest_items SET enrichment_state='completed' WHERE id=$1",
    [ids[1]],
  );
  expect(
    (await reports.items(test.userId, { itemId: ids[1] })).items[0]?.outcome,
  ).toBe("completed");
});
it("bounds report/export pages, preserves tie ordering, and excludes internal evidence", async () => {
  await test.pool.query(
    "UPDATE ingest_items SET created_at=(SELECT min(created_at) FROM ingest_items WHERE batch_id=$1) WHERE batch_id=$1",
    [batch],
  );
  const first = await get(`/api/v1/ingest/reports/${batch}?limit=3`);
  expect(first.statusCode).toBe(200);
  const r = first.json().data;
  expect(r.items).toHaveLength(3);
  expect(r.nextCursor).toBeTruthy();
  const next = await get(
    `/api/v1/ingest/reports/${batch}?limit=3&cursor=${r.nextCursor}`,
  );
  expect(
    next
      .json()
      .data.items.every(
        (i: { id: string }) =>
          !r.items.some((p: { id: string }) => p.id === i.id),
      ),
  ).toBe(true);
  const exported = await get(
    `/api/v1/ingest/reports/${batch}/export?limit=3&format=json`,
  );
  expect(exported.headers["x-next-cursor"]).toBeTruthy();
  expect(exported.body).not.toMatch(
    /never-export|private\/source|source_identity|checkpoint|root_path/,
  );
  const csv = ingestionReportCsv(
    (await reports.batch(batch, test.userId, { limit: 100 })).items,
  );
  expect(csv).toContain("'=HYPERLINK");
  expect(
    (await get(`/api/v1/ingest/reports/${batch}?limit=101`)).statusCode,
  ).toBe(400);
});
it("requires ownership on reports, exports, legacy items, retry and bulk acknowledgement", async () => {
  const other = await createIngestTestContext(
    `other-${randomUUID()}@test.local`,
    false,
  );
  try {
    const curatorRole = await other.pool.query(
      "SELECT id FROM roles WHERE name='curator' LIMIT 1",
    );
    await other.pool.query("DELETE FROM user_roles WHERE user_id=$1", [
      other.userId,
    ]);
    await other.pool.query(
      "INSERT INTO user_roles(user_id,role_id) VALUES($1,$2)",
      [other.userId, curatorRole.rows[0]!.id],
    );
    for (const url of [
      `/api/v1/ingest/reports/${batch}`,
      `/api/v1/ingest/reports/${batch}/export`,
      `/api/v1/ingest/items/${ids[0]}`,
      `/api/v1/ingest/batches/${batch}`,
    ])
      expect((await get(url, other.cookie)).statusCode, url).toBe(404);
    expect(
      (await get(`/api/v1/ingest/items/${ids[0]}/destinations`, other.cookie))
        .statusCode,
    ).toBe(403);
    expect(
      (await get(`/api/v1/ingest/items/${ids[0]}/diagnostics`, other.cookie))
        .statusCode,
    ).toBe(403);
    const systemActivity = await get(
      "/api/v1/ingest/activity?limit=100",
      other.cookie,
    );
    expect(systemActivity.statusCode).toBe(200);
    const visibleOtherItem = systemActivity
      .json()
      .data.items.find((item: { id: string }) => item.id === ids[0]);
    expect(visibleOtherItem).toMatchObject({
      id: ids[0],
      mediaAvailable: true,
    });
    expect(visibleOtherItem.availableActions).toEqual([]);
    const visibleReport = await get(
      `/api/v1/ingest/items/${ids[0]}/report`,
      other.cookie,
    );
    expect(visibleReport.statusCode).toBe(200);
    expect(visibleReport.json().data).toMatchObject({
      id: ids[0],
      workType: null,
      workId: null,
      mediaUrl: null,
      policy: {
        destinationStorageId: null,
        derivativeStorageId: null,
      },
      availableActions: [],
    });
    expect(
      (await get(`/api/v1/ingest/items/${ids[0]}/attempts`, other.cookie))
        .statusCode,
    ).toBe(200);
    expect((await get(`/api/v1/ingest/reports/${batch}`, "")).statusCode).toBe(
      401,
    );
    expect(
      (
        await test.app.inject({
          method: "POST",
          url: `/api/v1/ingest/items/${ids[6]}/retry`,
          headers: { cookie: other.cookie },
          payload: {},
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await test.app.inject({
          method: "POST",
          url: `/api/v1/ingest/items/${ids[0]}/cancel`,
          headers: { cookie: other.cookie },
          payload: {},
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await test.app.inject({
          method: "POST",
          url: "/api/v1/ingest/exceptions/acknowledge",
          headers: { cookie: other.cookie },
          payload: { ids: [ids[2]], action: "dismiss" },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (await get("/api/v1/ingest/items", other.cookie)).json().data,
    ).toEqual([]);
  } finally {
    await destroyIngestTestContext(other);
    await fs.rm(other.ingestRoot, { recursive: true, force: true });
    await fs.rm(other.libraryRoot, { recursive: true, force: true });
  }
});
it("acknowledges partials without changing failures and reopens changed evidence", async () => {
  const result = await test.app.inject({
    method: "POST",
    url: "/api/v1/ingest/exceptions/acknowledge",
    headers: { cookie: test.cookie },
    payload: { ids: [ids[2]], action: "accept_partial" },
  });
  expect(result.statusCode).toBe(200);
  const item = (await reports.items(test.userId, { itemId: ids[2] })).items[0]!;
  expect(item.outcome).toBe("partial");
  expect(item.acknowledged).toBe(true);
  await test.pool.query(
    "UPDATE ingest_items SET enrichment_state='completed' WHERE id=$1",
    [ids[2]],
  );
  expect(
    (await reports.items(test.userId, { itemId: ids[2] })).items[0]
      ?.acknowledged,
  ).toBe(true);
  expect(
    (await reports.batch(batch, test.userId)).exceptions.some(
      (e) => e.reason === "converter_unavailable",
    ),
  ).toBe(false);
  await stage(ids[2]!, "conversion", "failed", "conversion_failed_again");
  expect(
    (await reports.items(test.userId, { itemId: ids[2] })).items[0]
      ?.acknowledged,
  ).toBe(false);
  await expect(
    reports.acknowledge(ids[0]!, test.userId, "accept_partial"),
  ).rejects.toThrow("No applicable exception");
});
it("deduplicates concurrent batch summaries and keeps reports after dismissal", async () => {
  await Promise.all([
    deliverIngestionReports(test.ctx.db, test.ctx.notifications),
    deliverIngestionReports(test.ctx.db, test.ctx.notifications),
  ]);
  const rows = await test.pool.query(
    "SELECT id FROM notifications WHERE subject_id=$1 AND type='ingestion.report'",
    [batch],
  );
  expect(rows.rows).toHaveLength(1);
  await test.ctx.notifications.hideBySubject("ingestion_batch", batch);
  await deliverIngestionReports(test.ctx.db, test.ctx.notifications);
  expect(
    (
      await test.pool.query(
        "SELECT id FROM notifications WHERE subject_id=$1",
        [batch],
      )
    ).rows,
  ).toHaveLength(1);
  expect((await reports.batch(batch, test.userId)).total).toBe(10);
});
it("groups early intervention and honors policies, preferences and revoked permission", async () => {
  const state = new IngestionStateService(test.ctx.db);
  const earlyBatch = randomUUID(),
    earlyItem = randomUUID();
  await test.pool.query(
    "INSERT INTO ingestion_batches(id,owner_id) VALUES($1,$2)",
    [earlyBatch, test.userId],
  );
  await test.pool.query(
    `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,submitted_by_user_id,batch_id,terminal_state,policy_snapshot)
    VALUES($1::uuid,'upload',$1::text,'early.epub',$2,'early.epub',$3,$4,'needs_attention','{"processing":{}}')`,
    [earlyItem, test.ingestStorageId, test.userId, earlyBatch],
  );
  const source = new IngestionReportNotificationSource(test.ctx.db),
    event = {
      id: randomUUID(),
      type: source.eventType,
      occurredAt: new Date().toISOString(),
      payload: { batchId: earlyBatch },
    };
  const drafts = await source.resolve(event);
  expect(drafts).toHaveLength(1);
  expect(drafts[0]?.dedupeKey).toBe(`ingestion:${earlyBatch}:intervention`);
  const roles = (
    await test.pool.query(
      "DELETE FROM user_roles WHERE user_id=$1 RETURNING role_id",
      [test.userId],
    )
  ).rows;
  try {
    expect(await source.resolve(event)).toEqual([]);
  } finally {
    for (const role of roles)
      await test.pool.query(
        "INSERT INTO user_roles(user_id,role_id) VALUES($1,$2)",
        [test.userId, role.role_id],
      );
  }
  await test.ctx.notifications.setSettings(test.userId, {
    preferences: [{ type: "ingestion.report", enabled: false }],
  });
  expect(await test.ctx.notifications.deliverDraft(drafts[0]!)).toBe(0);
  await test.ctx.notifications.setSettings(test.userId, {
    preferences: [{ type: "ingestion.report", enabled: true }],
  });
  await test.pool.query(
    `UPDATE ingest_items SET policy_snapshot=jsonb_set(policy_snapshot,'{processing}','{"reporting":{"settledSummary":false,"interventionSummary":false}}') WHERE batch_id=$1`,
    [earlyBatch],
  );
  expect(await source.resolve(event)).toEqual([]);
  await state.closeBatch(earlyBatch);
});
it("delivers one grouped intervention if optional enrichment fails after the settled summary", async () => {
  const deferredBatch = randomUUID(),
    item = randomUUID();
  await test.pool.query(
    "INSERT INTO ingestion_batches(id,owner_id,discovery_closed) VALUES($1,$2,true)",
    [deferredBatch, test.userId],
  );
  await test.pool.query(
    `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,original_filename,submitted_by_user_id,batch_id,status,execution_state,enrichment_state)
    VALUES($1::uuid,'upload',$1::text,'deferred.epub',$2,'deferred.epub',$3,$4,'completed','settled','pending')`,
    [item, test.ingestStorageId, test.userId, deferredBatch],
  );
  await deliverIngestionReports(test.ctx.db, test.ctx.notifications);
  await test.pool.query(
    "UPDATE ingest_items SET enrichment_state='failed' WHERE id=$1",
    [item],
  );
  await deliverIngestionReports(test.ctx.db, test.ctx.notifications);
  await deliverIngestionReports(test.ctx.db, test.ctx.notifications);
  expect(
    (
      await test.pool.query(
        "SELECT dedupe_key FROM notifications WHERE subject_id=$1 ORDER BY dedupe_key",
        [deferredBatch],
      )
    ).rows,
  ).toEqual([
    { dedupe_key: `ingestion:${deferredBatch}:intervention` },
    { dedupe_key: `ingestion:${deferredBatch}:settled` },
  ]);
});
it("publishes a real item incrementally, reports destinations and preserves duplicate outcomes", async () => {
  await test.ctx.processing.updatePolicy("books", {
    automaticGrouping: false,
    conversion: { enabled: false, target: null },
  });
  const bytes = await buildMinimalEpub({ title: "Reporting " + randomUUID() });
  async function ingest() {
    const filename = randomUUID() + ".epub";
    await fs.writeFile(path.join(test.ingestRoot, filename), bytes);
    return (
      await test.ctx.ingest.reconcileFilesystemFile({
        ingestRootId: test.ingestRootId,
        storageLocationId: test.ingestStorageId,
        relativePath: filename,
        originalFilename: filename,
        size: bytes.length,
      })
    ).item.id;
  }
  liveId = await ingest();
  async function wait(id: string) {
    for (let n = 0; n < 250; n++) {
      const item = await test.ctx.ingest.items.getById(id);
      if (item?.status === "completed" || item?.terminalState) return item;
      await delay(100);
    }
    throw new Error("Publication timed out");
  }
  expect((await wait(liveId))?.terminalState).toBeNull();
  const r = (await reports.items(test.userId, { itemId: liveId })).items[0]!;
  expect(r.outcome).toMatch(/^completed/);
  expect(r.representations).toHaveLength(1);
  expect(r.libraryId).toBe(test.libraryId);
  const destinations = await get(`/api/v1/ingest/items/${liveId}/destinations`);
  expect(destinations.statusCode).toBe(200);
  expect(destinations.json().data).toContainEqual({
    id: test.libraryStorageId,
    name: "Books Library",
  });
  const detail = await get(`/api/v1/ingest/items/${liveId}`);
  expect(detail.statusCode).toBe(200);
  expect(detail.json().data).not.toHaveProperty("sourcePath");
  expect(
    (await get(`/api/v1/ingest/items/${liveId}/attempts?limit=2`)).json().data,
  ).toHaveLength(2);
  expect(
    (
      await test.pool.query(
        "SELECT visibility,type FROM activity_events WHERE id=$1",
        [liveId],
      )
    ).rows,
  ).toEqual([{ visibility: "private", type: "library.published" }]);
  const duplicate = await ingest();
  expect((await wait(duplicate))?.terminalState).toBe("duplicate");
  expect(
    (await reports.items(test.userId, { itemId: duplicate })).items[0]?.outcome,
  ).toBe("duplicate");
});
