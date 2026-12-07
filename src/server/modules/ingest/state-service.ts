import { randomUUID } from "node:crypto";
import type { Database } from "../../db/client.js";
import { executionScope } from "../../db/execution-fence.js";
import { normalizeRelativePath } from "../../security/paths.js";
import {
  INGESTION_STAGES,
  type IngestionStage,
} from "../../../shared/ingestion-capabilities.js";
import { ConflictError } from "../../../shared/errors.js";

type Outcome =
  "completed" | "skipped" | "blocked" | "needs-review" | "failed" | "cancelled";

/** All queries use the execution-aware database pool, including transactional writes. */
export class IngestionStateService {
  constructor(private readonly db: Database) {}

  async reconcileCleanupDispatch() {
    // Repair dispatch without replaying already published media.
    await this.db.$client
      .query(`INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,payload)
      SELECT gen_random_uuid(),'ingest.cleanup',p.item_id::text,'cleanup:'||p.item_id::text,p.item_id,'library','bulk',
        jsonb_build_object('ingestItemId',p.item_id::text)
      FROM ingestion_publication_intents p LEFT JOIN ingestion_transfer_intents t ON t.item_id=p.item_id
      WHERE p.state='indexed' AND NOT EXISTS(SELECT 1 FROM ingest_items c WHERE c.parent_item_id=p.item_id AND (c.publication_state<>'published' OR c.status<>'completed')) AND (t.cleanup_state <> 'completed' OR t.retirement_state IN ('pending','quarantined')
        OR EXISTS(SELECT 1 FROM ingestion_artifacts a WHERE a.item_id=p.item_id AND a.artifact_key LIKE 'extract:%' AND a.lifecycle <> 'retired'))
        AND NOT EXISTS (SELECT 1 FROM job_runs j WHERE j.type='ingest.cleanup' AND j.operation_key='cleanup:'||p.item_id::text)
      ORDER BY p.created_at LIMIT 100 ON CONFLICT DO NOTHING`);
    return this.db.$client
      .query(`INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,payload)
      SELECT gen_random_uuid(),'ingest.cleanup',p.id::text,'cleanup:'||p.id::text,p.id,'library','bulk',jsonb_build_object('ingestItemId',p.id::text)
      FROM ingest_items p WHERE p.status='completed'
      AND EXISTS(SELECT 1 FROM ingest_items c WHERE c.parent_item_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM ingest_items c WHERE c.parent_item_id=p.id AND (c.publication_state<>'published' OR c.status<>'completed'))
      AND EXISTS(SELECT 1 FROM ingestion_artifacts a WHERE a.item_id=p.id AND a.artifact_key LIKE 'extract:%' AND a.lifecycle<>'retired')
      AND NOT EXISTS(SELECT 1 FROM job_runs j WHERE j.type='ingest.cleanup' AND j.operation_key='cleanup:'||p.id::text)
      ORDER BY p.created_at LIMIT 100 ON CONFLICT DO NOTHING`);
  }

  async assignIntake(
    itemId: string,
    batchId: string,
    ownerId: string | null,
    policy: Record<string, unknown>,
  ) {
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT id FROM ingest_items WHERE id=$1 FOR UPDATE", [
        itemId,
      ]);
      await client.query(
        "INSERT INTO ingestion_batches(id,owner_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
        [batchId, ownerId],
      );
      const assigned = await client.query(
        `UPDATE ingest_items SET batch_id=$2,policy_snapshot=$3
        WHERE id=$1 AND (batch_id IS NULL OR batch_id=$2) AND policy_snapshot IS NULL RETURNING id`,
        [itemId, batchId, policy],
      );
      if (!assigned.rowCount) {
        const existing = await client.query(
          "SELECT batch_id,policy_snapshot FROM ingest_items WHERE id=$1",
          [itemId],
        );
        if (!existing.rows[0]?.batch_id || !existing.rows[0]?.policy_snapshot)
          throw new Error("Incomplete intake assignment");
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async createBatch(ownerId: string | null, itemIds: string[]) {
    const id = randomUUID();
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO ingestion_batches(id,owner_id) VALUES($1,$2)",
        [id, ownerId],
      );
      const result = await client.query(
        "UPDATE ingest_items SET batch_id=$1 WHERE id=ANY($2) AND batch_id IS NULL RETURNING id",
        [id, itemIds],
      );
      if (result.rowCount !== new Set(itemIds).size)
        throw new Error("Items missing or already batched");
      await client.query("COMMIT");
      return id;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async readBatch(id: string, cursor: string | null = null) {
    const batch = await this.db.$client.query(
      "SELECT * FROM ingestion_batches WHERE id=$1",
      [id],
    );
    const items = await this.db.$client.query(
      `SELECT id,execution_state,publication_state,enrichment_state FROM ingest_items WHERE batch_id=$1
      AND ($2::uuid IS NULL OR (created_at,id)>(SELECT created_at,id FROM ingest_items WHERE batch_id=$1 AND id=$2)) ORDER BY created_at,id LIMIT 101`,
      [id, cursor],
    );
    const progress = await this.db.$client.query(
      `SELECT count(*)::int total,
      count(*) FILTER(WHERE execution_state='settled')::int settled,
      count(*) FILTER(WHERE NOT (coalesce(policy_snapshot,'{}'::jsonb) ? 'convertedFrom' OR coalesce(policy_snapshot,'{}'::jsonb) ? 'enhancedFrom'))::int required_total,
      count(*) FILTER(WHERE NOT (coalesce(policy_snapshot,'{}'::jsonb) ? 'convertedFrom' OR coalesce(policy_snapshot,'{}'::jsonb) ? 'enhancedFrom') AND (execution_state='settled' OR terminal_state IS NOT NULL OR status='completed'))::int required_settled,
      count(*) FILTER(WHERE publication_state='published')::int published,
      count(*) FILTER(WHERE terminal_state IS NOT NULL AND terminal_state<>'duplicate')::int attention
      FROM ingest_items WHERE batch_id=$1`,
      [id],
    );
    const counts = progress.rows[0];
    return {
      batch: batch.rows[0],
      items: items.rows.slice(0, 100),
      nextCursor: items.rows.length > 100 ? items.rows[99].id : null,
      progress: counts,
      complete:
        !!batch.rows[0]?.discovery_closed &&
        counts.required_total === counts.required_settled,
    };
  }

  async controlBatch(id: string, state: "active" | "paused" | "cancelled") {
    const result = await this.db.$client.query(
      "UPDATE ingestion_batches SET control_state=$2 WHERE id=$1 AND (control_state<>'cancelled' OR $2='cancelled') RETURNING id",
      [id, state],
    );
    if (!result.rowCount)
      throw new ConflictError("Batch missing or already cancelled");
  }

  async pauseIngestion(paused: boolean) {
    await this.db.$client.query(
      "INSERT INTO system_settings(key,value) VALUES('ingestion.execution',$1) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
      [{ paused }],
    );
  }

  async closeBatch(id: string) {
    await this.db.$client.query(
      "UPDATE ingestion_batches SET discovery_closed=true WHERE id=$1",
      [id],
    );
  }

  async group(
    batchId: string,
    kind: string,
    members: { itemId: string; position: number }[],
  ) {
    const id = randomUUID();
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "INSERT INTO ingestion_groups(id,batch_id,kind) VALUES($1,$2,$3)",
        [id, batchId, kind],
      );
      for (const member of members) {
        const inserted = await client.query(
          `INSERT INTO ingestion_group_members(group_id,item_id,position)
          SELECT $1,id,$3 FROM ingest_items WHERE id=$2 AND batch_id=$4 RETURNING item_id`,
          [id, member.itemId, member.position, batchId],
        );
        if (!inserted.rowCount)
          throw new Error("Group member belongs to another batch");
      }
      await client.query("COMMIT");
      return id;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async statuses(
    itemId: string,
    state: {
      execution: "queued" | "running" | "waiting" | "settled";
      publication: "unpublished" | "pending" | "published";
      enrichment: "none" | "pending" | "completed" | "failed";
    },
  ) {
    await this.db.$client.query(
      `UPDATE ingest_items SET execution_state=$2,publication_state=$3,
      enrichment_state=$4 WHERE id=$1`,
      [itemId, state.execution, state.publication, state.enrichment],
    );
  }

  async retry(itemId: string, eligibleAt: Date) {
    await this.db.$client.query(
      `UPDATE ingest_items SET execution_state='waiting',retry_eligible_at=$2
      WHERE id=$1 AND publication_state <> 'published'`,
      [itemId, eligibleAt],
    );
  }

  async recoverAbandonedAttempts() {
    return this.db.$client.query(`UPDATE ingestion_stage_attempts a SET
      outcome=CASE WHEN j.cancel_requested_at IS NOT NULL OR j.status='cancelled' THEN 'cancelled' ELSE 'blocked' END,
      reason=CASE WHEN j.cancel_requested_at IS NOT NULL OR j.status='cancelled' THEN 'cancel_requested' ELSE 'execution_ownership_expired' END,
      finished_at=now() FROM job_runs j
      WHERE a.run_id=j.id AND a.outcome='running'
      AND (j.execution_id IS DISTINCT FROM a.execution_id OR j.lease_until <= now()
        OR j.status <> 'running') RETURNING a.id,a.item_id`);
  }

  async reserveTransfer(
    itemId: string,
    sourceArtifactId: string,
    storageId: string,
    destination: string,
    temporary: string,
  ) {
    normalizeRelativePath(destination);
    normalizeRelativePath(temporary);
    const result = await this.db.$client.query(
      `INSERT INTO ingestion_transfer_intents
      (item_id,source_artifact_id,destination_storage_id,destination_path,temporary_path,state)
      SELECT $1,id,$3,$4,$5,'reserved' FROM ingestion_artifacts WHERE id=$2 AND item_id=$1
      ON CONFLICT(item_id) DO NOTHING RETURNING item_id`,
      [itemId, sourceArtifactId, storageId, destination, temporary],
    );
    if (!result.rowCount) {
      const current = await this.db.$client.query(
        "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
        [itemId],
      );
      const row = current.rows[0];
      if (
        !row ||
        row.source_artifact_id !== sourceArtifactId ||
        row.destination_storage_id !== storageId ||
        row.destination_path !== destination ||
        row.temporary_path !== temporary
      )
        throw new Error("Transfer reservation conflict");
    }
  }

  async updateTransfer(
    itemId: string,
    expected: string,
    next: string,
    evidence: Record<string, unknown>,
  ) {
    const states = [
      "reserved",
      "prepared",
      "verified",
      "finalized",
      "registered",
      "cleanup-pending",
      "settled",
    ];
    if (
      states.indexOf(next) !== states.indexOf(expected) + 1 ||
      !states.includes(expected)
    )
      throw new Error("Invalid transfer transition");
    const result = await this.db.$client.query(
      `UPDATE ingestion_transfer_intents SET state=$3,evidence=$4
      WHERE item_id=$1 AND state=$2 RETURNING item_id`,
      [itemId, expected, next, evidence],
    );
    if (!result.rowCount) {
      const current = await this.db.$client.query(
        "SELECT 1 FROM ingestion_transfer_intents WHERE item_id=$1 AND state=$2 AND evidence=$3::jsonb",
        [itemId, next, evidence],
      );
      if (!current.rowCount) throw new Error("Transfer checkpoint changed");
    }
  }

  async updatePublication(
    itemId: string,
    expected: "pending" | "committed",
    next: "committed" | "indexed",
    work: { type: string; id: string; indexingRunId: string },
  ) {
    if (
      (expected === "pending" && next !== "committed") ||
      (expected === "committed" && next !== "indexed")
    )
      throw new Error("Invalid publication transition");
    const result = await this.db.$client.query(
      `UPDATE ingestion_publication_intents SET state=$3,
      work_type=$4,work_id=$5,indexing_run_id=$6 WHERE item_id=$1 AND state=$2 RETURNING item_id`,
      [itemId, expected, next, work.type, work.id, work.indexingRunId],
    );
    if (!result.rowCount) {
      const current = await this.db.$client.query(
        "SELECT * FROM ingestion_publication_intents WHERE item_id=$1",
        [itemId],
      );
      const row = current.rows[0];
      if (
        row?.state !== next ||
        row.work_type !== work.type ||
        row.work_id !== work.id ||
        row.indexing_run_id !== work.indexingRunId
      )
        throw new Error("Publication checkpoint changed");
    }
  }

  async publicationIntent(itemId: string, artifactId: string) {
    const result = await this.db.$client.query(
      `INSERT INTO ingestion_publication_intents(item_id,artifact_id,state)
      SELECT $1,id,'pending' FROM ingestion_artifacts WHERE id=$2 AND item_id=$1 AND lifecycle='verified'
      ON CONFLICT(item_id) DO NOTHING
      RETURNING item_id`,
      [itemId, artifactId],
    );
    if (!result.rowCount) {
      const current = await this.db.$client.query(
        "SELECT artifact_id FROM ingestion_publication_intents WHERE item_id=$1",
        [itemId],
      );
      if (current.rows[0]?.artifact_id !== artifactId)
        throw new Error("Publication requires this item's verified artifact");
    }
  }

  async snapshotPolicy(itemId: string, policy: Record<string, unknown>) {
    const result = await this.db.$client.query(
      "UPDATE ingest_items SET policy_snapshot=$2 WHERE id=$1 AND policy_snapshot IS NULL RETURNING id",
      [itemId, policy],
    );
    if (!result.rowCount)
      throw new Error("Policy already snapshotted or item missing");
  }

  async startAttempt(
    itemId: string,
    stage: IngestionStage,
    operationKey: string,
    implementation: {
      id: string;
      version: string;
      contractVersion: string;
      configurationVersion: string;
    },
  ) {
    if (!INGESTION_STAGES.includes(stage)) throw new Error("Unknown stage");
    const execution = executionScope.getStore();
    if (!execution)
      throw new Error("Stage writes require shared execution ownership");
    const id = randomUUID();
    await this.db.$client.query(
      `INSERT INTO ingestion_stage_attempts
      (id,item_id,stage,operation_key,implementation,implementation_version,contract_version,configuration_version,run_id,execution_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        id,
        itemId,
        stage,
        operationKey,
        implementation.id,
        implementation.version,
        implementation.contractVersion,
        implementation.configurationVersion,
        execution.runId,
        execution.attemptId,
      ],
    );
    return id;
  }

  async checkpoint(
    attemptId: string,
    outcome: Outcome,
    checkpoint: Record<string, unknown>,
    reason?: string,
  ) {
    const execution = executionScope.getStore();
    if (!execution) throw new Error("Checkpoint requires execution ownership");
    const result = await this.db.$client.query(
      `UPDATE ingestion_stage_attempts
      SET outcome=$3,checkpoint=$4,reason=$5,finished_at=now()
      WHERE id=$1 AND execution_id=$2 AND (outcome='running' OR (outcome=$3 AND checkpoint=$4::jsonb AND reason IS NOT DISTINCT FROM $5)) RETURNING id`,
      [attemptId, execution.attemptId, outcome, checkpoint, reason ?? null],
    );
    if (!result.rowCount)
      throw new Error("Attempt ownership lost or already settled");
  }

  async artifact(
    itemId: string,
    input: {
      key: string;
      owner: "source" | "temporary" | "managed" | "external";
      lifecycle: "observed" | "prepared" | "verified" | "retained" | "retired";
      storageId: string;
      relativePath: string;
      checksum?: string;
      size?: number;
      evidence: Record<string, unknown>;
      attemptId?: string;
    },
  ) {
    normalizeRelativePath(input.relativePath);
    const result = await this.db.$client.query(
      `INSERT INTO ingestion_artifacts
      (id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,checksum,size,evidence,producer_attempt_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
      ON CONFLICT(item_id,artifact_key) DO NOTHING RETURNING id`,
      [
        randomUUID(),
        itemId,
        input.key,
        input.owner,
        input.lifecycle,
        input.storageId,
        input.relativePath,
        input.checksum ?? null,
        input.size ?? null,
        input.evidence,
        input.attemptId ?? null,
      ],
    );
    if (result.rows[0]) return result.rows[0].id as string;
    const existing = await this.db.$client.query(
      `SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key=$2
      AND owner=$3 AND lifecycle=$4 AND storage_id=$5 AND relative_path=$6
      AND checksum IS NOT DISTINCT FROM $7 AND size IS NOT DISTINCT FROM $8 AND evidence=$9::jsonb`,
      [
        itemId,
        input.key,
        input.owner,
        input.lifecycle,
        input.storageId,
        input.relativePath,
        input.checksum ?? null,
        input.size ?? null,
        input.evidence,
      ],
    );
    if (!existing.rowCount)
      throw new Error("Artifact identity or evidence conflict");
    return existing.rows[0].id as string;
  }

  async recover(itemId: string) {
    const attempts = await this.db.$client.query(
      "SELECT * FROM ingestion_stage_attempts WHERE item_id=$1 ORDER BY started_at,id",
      [itemId],
    );
    const artifacts = await this.db.$client.query(
      "SELECT * FROM ingestion_artifacts WHERE item_id=$1",
      [itemId],
    );
    const item = await this.db.$client.query(
      "SELECT * FROM ingest_items WHERE id=$1",
      [itemId],
    );
    const transfer = await this.db.$client.query(
      "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1",
      [itemId],
    );
    const publication = await this.db.$client.query(
      "SELECT * FROM ingestion_publication_intents WHERE item_id=$1",
      [itemId],
    );
    return {
      item: item.rows[0],
      attempts: attempts.rows,
      artifacts: artifacts.rows,
      transfer: transfer.rows[0],
      publication: publication.rows[0],
    };
  }
}
