import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { buildMinimalEpub } from "./fixtures/epub/build-minimal-epub.js";
import {
  createIngestTestContext,
  destroyIngestTestContext,
  type IngestTestContext,
} from "./helpers/ingest-setup.js";

describe("authenticated ingestion identity resolution", () => {
  let test: IngestTestContext;

  beforeAll(async () => {
    test = await createIngestTestContext(
      `identity-${randomUUID()}@test.local`,
      true,
    );
  });

  afterAll(async () => {
    if (test) await destroyIngestTestContext(test);
  });

  it("confirms an owned Work, resumes ingestion, and creates a separate representation", async () => {
    const title = "Identity Review Work";
    async function ingest(filename: string, description: string) {
      const content = await buildMinimalEpub({
        title,
        authors: ["A. Writer"],
        description,
      });
      await fs.writeFile(path.join(test.ingestRoot, filename), content);
      const result = await test.ctx.ingest.reconcileFilesystemFile({
        ingestRootId: test.ingestRootId,
        storageLocationId: test.ingestStorageId,
        relativePath: filename,
        originalFilename: filename,
        size: content.length,
        checksum: createHash("sha256").update(content).digest("hex"),
      });
      return result.item;
    }
    async function waitForTerminal(id: string) {
      let item = await test.ctx.ingest.items.getById(id);
      for (let attempt = 0; attempt < 300; attempt++) {
        if (item?.status === "completed" || item?.terminalState) {
          // A terminal item is visible before its worker releases the lease.
          // Recovery correctly rejects mutations while that run still owns it.
          const active = await test.ctx.db.$client.query(
            "SELECT 1 FROM job_runs WHERE correlation_id=$1 AND type='ingest.process' AND status='running' AND lease_until>clock_timestamp()",
            [id],
          );
          if (active.rowCount === 0) return item;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
        item = await test.ctx.ingest.items.getById(id);
      }
      throw new Error(`Ingestion did not settle: ${id}`);
    }

    const first = await ingest("identity-first.epub", "First edition");
    const published = await waitForTerminal(first.id);
    expect(published?.publicationState).toBe("published");
    const workId = published!.workId!;

    const inaccessible = await test.ctx.books.createBook({
      title,
      authors: ["A. Writer"],
    });
    const second = await ingest("identity-second.epub", "Second edition");
    const review = await waitForTerminal(second.id);
    expect(review?.terminalState).toBe("needs_attention");
    expect(review?.error).toBe("Identity requires review");

    const candidates = await test.app.inject({
      method: "GET",
      url: `/api/v1/ingest/items/${second.id}/identity-candidates`,
      headers: { cookie: test.cookie },
    });
    expect(candidates.statusCode, candidates.body).toBe(200);
    expect(candidates.json().data).toEqual([
      expect.objectContaining({
        workId,
        workType: "book",
        title,
        authors: ["A. Writer"],
        ownedAs: "library",
      }),
    ]);

    const inaccessibleChoice = await test.app.inject({
      method: "POST",
      url: `/api/v1/ingest/items/${second.id}/identity-resolution`,
      headers: { cookie: test.cookie },
      payload: { workType: "book", workId: inaccessible },
    });
    expect(inaccessibleChoice.statusCode).toBe(404);

    const resolved = await test.app.inject({
      method: "POST",
      url: `/api/v1/ingest/items/${second.id}/identity-resolution`,
      headers: { cookie: test.cookie },
      payload: { workType: "book", workId },
    });
    expect(resolved.statusCode, resolved.body).toBe(202);

    const completed = await waitForTerminal(second.id);
    const attempts = await test.pool.query(
      "SELECT stage,outcome,reason,checkpoint->'reviewReason' review FROM ingestion_stage_attempts WHERE item_id=$1 ORDER BY started_at",
      [second.id],
    );
    expect(
      completed?.publicationState,
      JSON.stringify({
        state: completed?.error,
        attempts: attempts.rows.map(({ stage, outcome, reason, review }) => ({
          stage,
          outcome,
          reason,
          review,
        })),
      }),
    ).toBe("published");
    expect(completed?.workId).toBe(workId);
    expect(completed?.retryCount).toBe(1);
    const identity = (
      await test.pool.query(
        `SELECT i.identity_resolution,i.stage_log,
                count(DISTINCT e.id)::int expressions,
                count(DISTINCT m.id)::int manifestations,
                count(DISTINCT r.id)::int representations,
                count(DISTINCT f.id)::int files
         FROM ingest_items i
         JOIN creative_work_expressions e ON e.work_id=i.work_id AND e.work_type='book'
         JOIN creative_work_manifestations m ON m.expression_id=e.id
         JOIN representations r ON r.manifestation_id=m.id
         JOIN representation_files rf ON rf.representation_id=r.id
         JOIN files f ON f.id=rf.file_id
         WHERE i.id=$1 GROUP BY i.id`,
        [second.id],
      )
    ).rows[0];
    expect(identity.identity_resolution).toMatchObject({
      workType: "book",
      workId,
      confirmedByUserId: test.userId,
    });
    expect(identity.stage_log.at(-1)).toMatchObject({
      stage: "identity-resolution",
    });
    expect(identity).toMatchObject({
      expressions: 2,
      manifestations: 2,
      representations: 2,
      files: 2,
    });

    const repeated = await test.app.inject({
      method: "POST",
      url: `/api/v1/ingest/items/${second.id}/identity-resolution`,
      headers: { cookie: test.cookie },
      payload: { workType: "book", workId },
    });
    expect(repeated.statusCode).toBe(200);
    const altered = await test.app.inject({
      method: "POST",
      url: `/api/v1/ingest/items/${second.id}/identity-resolution`,
      headers: { cookie: test.cookie },
      payload: { workType: "book", workId: inaccessible },
    });
    expect(altered.statusCode).toBe(409);
    const unauthenticated = await test.app.inject({
      method: "GET",
      url: `/api/v1/ingest/items/${second.id}/identity-candidates`,
    });
    expect(unauthenticated.statusCode).toBe(401);
  });
});
