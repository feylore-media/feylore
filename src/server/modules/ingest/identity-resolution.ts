import type { Database } from "../../db/client.js";
import { ConflictError, NotFoundError } from "../../../shared/errors.js";
import type { IngestIdentityCandidate } from "../../../shared/ingest.js";
import { generateId } from "../../security/crypto.js";

type IdentityWorkType = "book" | "audiobook";

interface ReviewItem {
  id: string;
  submitted_by_user_id: string;
  target_library_id: string | null;
  policy_snapshot: Record<string, unknown> | null;
  status: string;
  terminal_state: string | null;
  publication_state: string;
  identity_resolution: {
    workType: IdentityWorkType;
    workId: string;
    confirmedByUserId: string;
    confirmedAt: string;
  } | null;
  group_id: string | null;
}

export class IngestIdentityResolutionService {
  constructor(private readonly db: Database) {}

  async candidates(itemId: string, userId: string) {
    const item = await this.requireReviewItem(this.db.$client, itemId, userId);
    const module = item.policy_snapshot?.module;
    const workType: IdentityWorkType | null =
      module === "books"
        ? "book"
        : module === "audiobooks"
          ? "audiobook"
          : null;
    if (!workType) throw new NotFoundError("Identity review is unavailable");

    const extraction = await this.db.$client.query<{
      result: Record<string, unknown>;
    }>(
      `SELECT checkpoint->'result' AS result
       FROM ingestion_stage_attempts
       WHERE item_id=$1 AND stage='extraction' AND outcome='completed'
       ORDER BY started_at DESC LIMIT 1`,
      [itemId],
    );
    const title = extraction.rows[0]?.result?.title;
    if (typeof title !== "string" || !title.trim())
      throw new ConflictError(
        "Extracted title is unavailable for identity review",
      );

    return this.findCandidates(this.db.$client, userId, workType, title);
  }

  async resolve(
    itemId: string,
    userId: string,
    workType: IdentityWorkType,
    workId: string,
  ) {
    const client = await this.db.$client.connect();
    let result: ReviewItem;
    try {
      await client.query("BEGIN");
      const current = (
        await client.query<ReviewItem>(
          `SELECT id,submitted_by_user_id,target_library_id,policy_snapshot,status,
                  terminal_state,publication_state,identity_resolution,
                  (SELECT group_id FROM ingestion_group_members WHERE item_id=$1 LIMIT 1) AS group_id
           FROM ingest_items WHERE id=$1 AND submitted_by_user_id=$2 FOR UPDATE`,
          [itemId, userId],
        )
      ).rows[0];
      if (!current) throw new NotFoundError("Ingest item not found");
      if (current.identity_resolution) {
        if (
          current.identity_resolution.workType !== workType ||
          current.identity_resolution.workId !== workId
        )
          throw new ConflictError(
            "A different identity decision is already recorded",
          );
        await client.query("COMMIT");
        return current;
      }
      const item = await this.requireReviewItem(client, itemId, userId);
      const module = item.policy_snapshot?.module;
      const expected: IdentityWorkType | null =
        module === "books"
          ? "book"
          : module === "audiobooks"
            ? "audiobook"
            : null;
      if (!expected || expected !== workType)
        throw new NotFoundError("Identity candidate is not accessible");

      const extraction = await client.query<{
        result: Record<string, unknown>;
      }>(
        `SELECT checkpoint->'result' AS result
         FROM ingestion_stage_attempts
         WHERE item_id=$1 AND stage='extraction' AND outcome='completed'
         ORDER BY started_at DESC LIMIT 1`,
        [itemId],
      );
      const title = extraction.rows[0]?.result?.title;
      if (typeof title !== "string" || !title.trim())
        throw new ConflictError(
          "Extracted title is unavailable for identity review",
        );
      const candidates = await this.findCandidates(
        client,
        userId,
        workType,
        title,
      );
      const candidate = candidates.find((entry) => entry.workId === workId);
      if (!candidate)
        throw new NotFoundError("Identity candidate is not accessible");

      const confirmedAt = new Date().toISOString();
      const identityResolution = {
        workType,
        workId,
        confirmedByUserId: userId,
        confirmedAt,
      };
      const updated = await client.query<ReviewItem>(
        `UPDATE ingest_items
         SET identity_resolution=$2::jsonb,
             status='queued',terminal_state=NULL,error=NULL,progress=0,
             claimed_at=NULL,claimed_by_worker=NULL,file_lifecycle='discovered',
             dispatch_key=$3,retry_count=retry_count+1,execution_state='queued',
             stage_log=coalesce(stage_log,'[]'::jsonb) || jsonb_build_array(
               jsonb_build_object(
                 'stage','identity-resolution','at',$4::text,'message',$5::text
               )
             ),completed_at=NULL,updated_at=now()
         WHERE id=$1 AND submitted_by_user_id=$6
         RETURNING id,submitted_by_user_id,target_library_id,policy_snapshot,status,
                   terminal_state,publication_state,identity_resolution,
                   (SELECT group_id FROM ingestion_group_members WHERE item_id=$1 LIMIT 1) AS group_id`,
        [
          itemId,
          identityResolution,
          generateId(),
          confirmedAt,
          `User ${userId} confirmed ${workType} Work ${workId}`,
          userId,
        ],
      );
      if (!updated.rowCount)
        throw new ConflictError("Ingest item changed during review");
      result = updated.rows[0]!;
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async requireReviewItem(
    client: Pick<Database["$client"], "query">,
    itemId: string,
    userId: string,
    lock = false,
  ) {
    const item = (
      await client.query<ReviewItem & { identity_review: boolean }>(
        `SELECT i.id,i.submitted_by_user_id,i.target_library_id,i.policy_snapshot,
                i.status,i.terminal_state,i.publication_state,i.identity_resolution,
                (SELECT group_id FROM ingestion_group_members WHERE item_id=i.id LIMIT 1) AS group_id,
                EXISTS(
                  SELECT 1 FROM ingestion_stage_attempts a
                  WHERE a.item_id=i.id AND a.stage='identification'
                    AND a.outcome='needs-review' AND a.reason='identity_ambiguous'
                ) AS identity_review
         FROM ingest_items i
         WHERE i.id=$1 AND i.submitted_by_user_id=$2
           AND NOT EXISTS (
             SELECT 1 FROM job_runs j
             WHERE j.correlation_id=i.id AND j.type='ingest.process'
               AND j.status='running' AND j.lease_until>clock_timestamp()
           )
         ${lock ? "FOR UPDATE" : ""}`,
        [itemId, userId],
      )
    ).rows[0];
    if (
      !item ||
      item.status !== "completed" ||
      item.terminal_state !== "needs_attention" ||
      item.publication_state !== "unpublished" ||
      !item.identity_review
    )
      throw new NotFoundError("Identity review is not available for this item");
    return item;
  }

  private async findCandidates(
    client: Pick<Database["$client"], "query">,
    userId: string,
    workType: IdentityWorkType,
    title: string,
  ): Promise<IngestIdentityCandidate[]> {
    const table = workType === "book" ? "books" : "audiobooks";
    const authors = workType === "book" ? "book_authors" : "audiobook_authors";
    const authorKey = workType === "book" ? "book_id" : "audiobook_id";
    const result = await client.query<{
      work_id: string;
      title: string;
      authors: string[];
      owned_as: "library" | "physical";
    }>(
      `WITH owned AS (
         SELECT target_id AS work_id,'library'::text AS owned_as
         FROM library_memberships WHERE user_id=$1 AND target_type=$2
         UNION
         SELECT work_id,'physical'::text AS owned_as
         FROM physical_holdings WHERE user_id=$1 AND work_type='book' AND $2='book'
       )
       SELECT w.id AS work_id,w.title,
              coalesce((SELECT jsonb_agg(a.name ORDER BY a.sort_order)
                        FROM ${authors} a WHERE a.${authorKey}=w.id),'[]'::jsonb) AS authors,
              min(o.owned_as) AS owned_as
       FROM owned o JOIN ${table} w ON w.id=o.work_id
       WHERE lower(trim(w.title))=lower(trim($3))
       GROUP BY w.id,w.title ORDER BY w.title,w.id LIMIT 51`,
      [userId, workType, title],
    );
    return result.rows.slice(0, 50).map((row) => ({
      workId: row.work_id,
      workType,
      title: row.title,
      authors: row.authors ?? [],
      ownedAs: row.owned_as,
    }));
  }
}
