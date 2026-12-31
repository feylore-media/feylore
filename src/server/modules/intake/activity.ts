import { randomUUID } from "node:crypto";
import type { Database } from "../../db/client.js";
import type {
  ImportActivityEntry,
  IntakeModule,
  IntakeOutcome,
  IntakeSourceKind,
} from "../../../shared/intake.js";

export interface RecordImportActivityInput {
  userId: string | null;
  sourceKind: IntakeSourceKind;
  filename: string;
  module: IntakeModule | null;
  outcome: IntakeOutcome;
  workType?: string | null;
  workId?: string | null;
  representationId?: string | null;
  title?: string | null;
  reason?: string | null;
  processingStatus?: "none" | "queued" | "running" | "completed" | "failed";
}

export class ImportActivityService {
  constructor(private readonly db: Database) {}

  async record(input: RecordImportActivityInput): Promise<string> {
    const id = randomUUID();
    await this.db.$client.query(
      `INSERT INTO import_activity(
         id, user_id, source_kind, filename, module, outcome,
         work_type, work_id, representation_id, title, reason, processing_status
       ) VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        id,
        input.userId,
        input.sourceKind,
        input.filename,
        input.module,
        input.outcome,
        input.workType ?? null,
        input.workId ?? null,
        input.representationId ?? null,
        input.title ?? null,
        input.reason ?? null,
        input.processingStatus ?? "none",
      ],
    );
    return id;
  }

  async updateProcessingStatus(
    id: string,
    status: "none" | "queued" | "running" | "completed" | "failed",
    reason?: string | null,
  ): Promise<void> {
    await this.db.$client.query(
      `UPDATE import_activity
       SET processing_status = $2,
           reason = COALESCE($3, reason)
       WHERE id = $1`,
      [id, status, reason ?? null],
    );
  }

  async listForUser(
    userId: string,
    options: {
      limit?: number;
      outcome?: IntakeOutcome;
      module?: IntakeModule;
      includeAllUsers?: boolean;
    } = {},
  ): Promise<ImportActivityEntry[]> {
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
    const rows = (
      await this.db.$client.query<{
        id: string;
        user_id: string | null;
        source_kind: IntakeSourceKind;
        filename: string;
        module: IntakeModule | null;
        outcome: IntakeOutcome;
        work_type: string | null;
        work_id: string | null;
        representation_id: string | null;
        title: string | null;
        reason: string | null;
        processing_status:
          "none" | "queued" | "running" | "completed" | "failed";
        created_at: Date;
      }>(
        `SELECT id, user_id, source_kind, filename, module, outcome,
                work_type, work_id, representation_id, title, reason,
                processing_status, created_at
         FROM import_activity
         WHERE ($1::boolean OR user_id = $2)
           AND ($3::text IS NULL OR outcome = $3)
           AND ($4::text IS NULL OR module = $4)
         ORDER BY created_at DESC
         LIMIT $5`,
        [
          Boolean(options.includeAllUsers),
          userId,
          options.outcome ?? null,
          options.module ?? null,
          limit,
        ],
      )
    ).rows;

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      sourceKind: r.source_kind,
      filename: r.filename,
      module: r.module,
      outcome: r.outcome,
      workType: r.work_type,
      workId: r.work_id,
      representationId: r.representation_id,
      title: r.title,
      reason: r.reason,
      processingStatus: r.processing_status,
      createdAt: r.created_at.toISOString(),
    }));
  }

  async clearForUser(userId: string): Promise<number> {
    const res = await this.db.$client.query(
      "DELETE FROM import_activity WHERE user_id = $1",
      [userId],
    );
    return res.rowCount ?? 0;
  }

  async pruneOlderThanDays(days = 30): Promise<number> {
    const res = await this.db.$client.query(
      "DELETE FROM import_activity WHERE created_at < now() - make_interval(days => $1)",
      [days],
    );
    return res.rowCount ?? 0;
  }
}
