import { expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  createIngestTestContext,
  destroyIngestTestContext,
} from "../helpers/ingest-setup.js";
import { ctcPolicySchema } from "../../src/shared/storyteller-ctc.js";

// Explicit Linux acceptance uses the public two-chapter Moby-Dick fixture.
const fixture = process.env.FEYLORE_CTC_ACCEPTANCE_FIXTURE;
it.runIf(Boolean(fixture))(
  "publishes a validated read-along through a durable Stage 07 job",
  async () => {
    if (!new URL(process.env.TEST_DATABASE_URL!).pathname.includes("test"))
      throw new Error("Isolated database required");
    const t = await createIngestTestContext(
      "ctc-" + randomUUID() + "@test.local",
      true,
    );
    try {
      const pipeline = t.ctx.ingest.getPipeline();
      const align = pipeline.align.bind(pipeline);
      vi.spyOn(pipeline, "align").mockImplementation(async (payload) => {
        try {
          await align(payload);
        } catch (error) {
          console.error("CTC acceptance", error);
          throw error;
        }
      });
      const mode =
        process.env.FEYLORE_CTC_ACCEPTANCE_MODE === "remote"
          ? "remote"
          : "precomputed";
      const policy = ctcPolicySchema.parse({ mode });
      await t.ctx.processing.updatePolicy("books", {
        automaticGrouping: false,
        readAlong: { enabled: true, ctc: policy },
      });
      const input = await fs.readFile(path.join(fixture!, "source.epub"));
      const filename = randomUUID() + ".epub";
      await fs.writeFile(path.join(t.ingestRoot, filename), input);
      const { item } = await t.ctx.ingest.reconcileFilesystemFile({
        ingestRootId: t.ingestRootId,
        storageLocationId: t.ingestStorageId,
        relativePath: filename,
        originalFilename: filename,
        size: input.length,
      });
      async function until(check: () => Promise<boolean>, timeout: number) {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          if (await check()) return;
          await delay(250);
        }
        throw new Error("CTC acceptance timed out");
      }
      await until(
        async () =>
          (await t.ctx.ingest.items.getById(item.id))?.publicationState ===
          "published",
        40000,
      );
      const audio = await fs.readFile(
        path.join(fixture!, "tracks", "0001.m4a"),
      );
      const checksum = (value: Buffer) =>
        createHash("sha256").update(value).digest("hex");
      const audioName = randomUUID() + ".m4a";
      await fs.writeFile(path.join(t.libraryRoot, audioName), audio);
      const rep = randomUUID(),
        manifestation = randomUUID(),
        expression = randomUUID(),
        fileId = randomUUID(),
        audioId = randomUUID().slice(0, 6);
      await t.pool.query(
        "INSERT INTO audiobooks(id,slug,slug_status,title) VALUES($1,$2,'canonical','Moby-Dick')",
        [audioId, "moby-" + rep],
      );
      await t.pool.query(
        "INSERT INTO creative_work_expressions(id,work_type,work_id) VALUES($1,'audiobook',$2)",
        [expression, audioId],
      );
      await t.pool.query(
        "INSERT INTO creative_work_manifestations(id,expression_id) VALUES($1,$2)",
        [manifestation, expression],
      );
      await t.pool.query(
        "INSERT INTO representations(id,manifestation_id,format,domain_module) VALUES($1,$2,'audio','audiobooks')",
        [rep, manifestation],
      );
      await t.pool.query(
        "INSERT INTO files(id,storage_location_id,relative_path,size,checksum) VALUES($1,$2,$3,$4,$5)",
        [fileId, t.libraryStorageId, audioName, audio.length, checksum(audio)],
      );
      await t.pool.query(
        "INSERT INTO representation_files(representation_id,file_id,role) VALUES($1,$2,'content')",
        [rep, fileId],
      );
      await t.pool.query(
        "INSERT INTO library_memberships(user_id,target_type,target_id) VALUES($1,'audiobook',$2)",
        [t.userId, audioId],
      );
      let importId;
      if (mode === "precomputed") {
        const mount = randomUUID();
        const root = path.join(t.libraryRoot, "acceptance-imports");
        importId = randomUUID();
        const directory = path.join(root, importId);
        await fs.mkdir(directory, { recursive: true });
        await fs.cp(path.join(fixture!, "work", "emissions"), directory, {
          recursive: true,
        });
        const emissions = await fs.readFile(
          path.join(directory, "0001.emissions"),
        );
        const identity = JSON.parse(
          await fs.readFile(path.join(directory, "0001.identity"), "utf8"),
        );
        await fs.writeFile(
          path.join(directory, "provenance.json"),
          JSON.stringify({
            model: "quartznet15x5",
            variant: identity.model,
            dtype: "fp32",
            language: "en",
            ghostStoryVersion: "0.3.5",
            modelPackageVersion: "1.0.0",
            representationId: rep,
            fileIds: [fileId],
            evidence: [
              {
                extension: "m4a",
                audioSha256: checksum(audio),
                emissionsSha256: checksum(emissions),
                identity,
              },
            ],
          }),
        );
        await t.pool.query(
          "INSERT INTO storage_locations(id,name,kind,root_path) VALUES($1,'Acceptance imports','read_only',$2)",
          [mount, root],
        );
        process.env.FEYLORE_CTC_IMPORT_STORAGE_ID = mount;
      }
      const headers = { cookie: t.cookie, origin: "http://localhost:5173" };
      const submit = await t.app.inject({
        method: "POST",
        url: "/api/v1/ingest/items/" + item.id + "/align",
        headers,
        payload: { audiobookRepresentationId: rep, importId },
      });
      expect(submit.statusCode, submit.body).toBe(200);
      const runId = submit.json().data.runId;
      await until(async () => {
        const run = await t.ctx.jobs.getJob(runId);
        if (run?.status === "failed")
          throw new Error(
            "Alignment job failed: " +
              JSON.stringify({ outcome: run.outcome, error: run.error }),
          );
        return run?.status === "completed";
      }, 300000);
      await until(
        async () =>
          Boolean(
            (
              await t.pool.query(
                "SELECT 1 FROM ingest_items WHERE parent_item_id=$1 AND publication_state='published'",
                [item.id],
              )
            ).rowCount,
          ),
        60000,
      );
      expect(await fs.readFile(path.join(t.ingestRoot, filename))).toEqual(
        input,
      );
      expect(
        checksum(await fs.readFile(path.join(t.libraryRoot, audioName))),
      ).toBe(checksum(audio));
      const canonical = await t.pool.query(
        "SELECT count(DISTINCT work_id)::int works,count(DISTINCT file_id)::int files FROM ingest_items WHERE id=$1 OR parent_item_id=$1",
        [item.id],
      );
      expect(canonical.rows[0]).toEqual({ works: 1, files: 2 });
      const artifacts = await t.pool.query(
        "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'alignment:emissions:%' AND lifecycle='verified'",
        [item.id],
      );
      expect(artifacts.rowCount).toBe(1);
      const replay = await t.ctx.jobs.enqueue(
        "ingest.align",
        {
          ingestItemId: item.id,
          audiobookRepresentationId: rep,
          userId: t.userId,
          policy,
          importId,
        },
        { correlationId: item.id },
      );
      await until(
        async () => (await t.ctx.jobs.getJob(replay))?.status === "completed",
        30000,
      );
      expect(
        (
          await t.pool.query(
            "SELECT count(*)::int n FROM ingest_items WHERE parent_item_id=$1",
            [item.id],
          )
        ).rows[0].n,
      ).toBe(1);
    } finally {
      await destroyIngestTestContext(t);
    }
  },
  420000,
);
