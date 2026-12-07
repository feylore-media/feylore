import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { executionScope } from "../../src/server/db/execution-fence.js";
import { expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { runBoundedProcessor } from "../../src/server/modules/jobs/processor-process.js";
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
    const workers: ChildProcess[] = [];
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
      const publication = await JSZip.loadAsync(
        await fs.readFile(path.join(fixture!, "source.epub")),
      );
      const lastChapter = publication.file("chapter_002.xhtml")!;
      publication.file(
        "chapter_002.xhtml",
        (await lastChapter.async("string")).replace(
          "</body>",
          "<p id='unread-acceptance'>An additional unread passage remains in the publication.</p></body>",
        ),
      );
      const input = await publication.generateAsync({ type: "nodebuffer" });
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
      await t.ctx.jobs.stop();
      async function worker(hold = "") {
        const events: {
          event: string;
          runId?: string;
          executionId?: string;
        }[] = [];
        const child = fork(
          path.resolve("tests/helpers/alignment-worker.ts"),
          [],
          {
            execArgv: ["--import", "tsx"],
            stdio: ["ignore", "ignore", "inherit", "ipc"],
            env: { ...process.env, HOLD_OPERATION: hold },
          },
        );
        workers.push(child);
        child.on("message", (value) =>
          events.push(value as (typeof events)[number]),
        );
        await until(async () => events.some((e) => e.event === "ready"), 30000);
        return { child, events };
      }
      const payload = {
        ingestItemId: item.id,
        audiobookRepresentationId: rep,
        userId: t.userId,
        policy: { ...policy, granularity: "word" },
        importId,
      };
      const active = await worker();
      if (process.env.FEYLORE_CTC_SERVER_URL) {
        const emitting = await t.ctx.jobs.enqueue(
          "ingest.align",
          {
            ...payload,
            importId: undefined,
            policy: { ...policy, mode: "remote", language: "en-US" },
          },
          { correlationId: item.id },
        );
        await until(
          async () =>
            active.events.some(
              (e) =>
                e.event === "emit-acoustic-probabilities" &&
                e.runId === emitting,
            ),
          30000,
        );
        await delay(1200);
        await t.ctx.jobs.cancel(emitting);
        await until(
          async () =>
            (await t.ctx.jobs.getJob(emitting))?.status === "cancelled",
          30000,
        );
        expect(
          (
            await t.pool.query(
              "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'alignment:emissions:%'",
              [item.id],
            )
          ).rowCount,
        ).toBe(1);
      }

      const duringAlignment = await t.ctx.jobs.enqueue(
        "ingest.align",
        payload,
        { correlationId: item.id },
      );
      await until(
        async () =>
          active.events.some(
            (e) => e.event === "align-emissions" && e.runId === duringAlignment,
          ),
        30000,
      );
      await delay(400);
      await t.ctx.jobs.cancel(duringAlignment);
      await until(
        async () =>
          (await t.ctx.jobs.getJob(duringAlignment))?.status === "cancelled",
        30000,
      );
      const cancelled = await t.ctx.jobs.enqueue("ingest.align", payload, {
        correlationId: item.id,
      });
      await until(
        async () =>
          active.events.some(
            (e) =>
              e.event === "publication-conformance" && e.runId === cancelled,
          ),
        30000,
      );
      await t.ctx.jobs.cancel(cancelled);
      await until(
        async () =>
          (await t.ctx.jobs.getJob(cancelled))?.status === "cancelled",
        30000,
      );
      expect(
        (await t.ctx.ingest.items.getById(item.id))?.publicationState,
      ).toBe("published");
      active.child.send("stop");
      await once(active.child, "exit");

      const owner = await worker("align-emissions");
      const recovering = await t.ctx.jobs.enqueue("ingest.align", payload, {
        correlationId: item.id,
      });
      await until(
        async () =>
          owner.events.some(
            (e) => e.event === "align-emissions" && e.runId === recovering,
          ),
        30000,
      );
      const held = await t.ctx.jobs.getJob(recovering);
      const queued = await t.ctx.jobs.enqueue("ingest.align", payload, {
        correlationId: item.id,
      });
      await delay(1200);
      expect((await t.ctx.jobs.getJob(queued))?.bossJobId).toBeNull();
      const emissionsBefore = await t.pool.query(
        "SELECT id,checksum,evidence FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'alignment:emissions:%'",
        [item.id],
      );
      const lightweight = randomUUID() + ".epub";
      await fs.writeFile(path.join(t.ingestRoot, lightweight), input);
      const light = await t.ctx.ingest.reconcileFilesystemFile({
        ingestRootId: t.ingestRootId,
        storageLocationId: t.ingestStorageId,
        relativePath: lightweight,
        originalFilename: lightweight,
        size: input.length,
      });
      await until(
        async () =>
          (await t.ctx.ingest.items.getById(light.item.id))
            ?.publicationState === "published",
        30000,
      );
      owner.child.kill("SIGKILL");
      await once(owner.child, "exit");
      await t.pool.query(
        "UPDATE job_runs SET lease_until=now()-interval '1 second' WHERE id=$1",
        [recovering],
      );
      const replacement = await worker();
      await until(
        async () =>
          (await t.ctx.jobs.getJob(recovering))?.status === "completed",
        60000,
      );
      await until(
        async () => (await t.ctx.jobs.getJob(queued))?.status === "completed",
        60000,
      );
      expect(
        replacement.events.filter(
          (e) => e.event === "emit-acoustic-probabilities",
        ),
      ).toHaveLength(0);
      expect(
        (
          await t.pool.query(
            "SELECT id,checksum,evidence FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'alignment:emissions:%'",
            [item.id],
          )
        ).rows,
      ).toEqual(emissionsBefore.rows);
      await expect(
        executionScope.run(
          {
            runId: recovering,
            attemptId: held!.executionId!,
            correlationId: item.id,
            controller: new AbortController(),
          },
          () =>
            t.ctx.db.$client.query(
              "UPDATE ingest_items SET error='stale' WHERE id=$1",
              [item.id],
            ),
        ),
      ).rejects.toThrow(/ownership lost/i);
      expect(
        (
          await t.pool.query(
            "SELECT count(*)::int n FROM ingest_items WHERE parent_item_id=$1",
            [item.id],
          )
        ).rows[0].n,
      ).toBe(2);
      const wordFile = (
        await t.pool.query(
          "SELECT f.* FROM ingest_items i JOIN files f ON f.id=i.file_id WHERE parent_item_id=$1 ORDER BY i.created_at DESC LIMIT 1",
          [item.id],
        )
      ).rows[0];
      const wordPath = await t.ctx.files
        .getStorageService()
        .getAdapter(wordFile.storage_location_id)
        .resolve(wordFile.relative_path);
      const wordBytes = await fs.readFile(wordPath),
        wordZip = await JSZip.loadAsync(wordBytes);
      expect(
        new DOMParser().parseFromString(
          await wordZip.file("chapter_002.xhtml")!.async("string"),
          "application/xml",
        ).documentElement!.textContent,
      ).toContain("An additional unread passage remains in the publication.");
      for (const name of Object.keys(wordZip.files).filter((name) =>
        name.endsWith(".smil"),
      )) {
        const document = new DOMParser().parseFromString(
          await wordZip.file(name)!.async("string"),
          "application/xml",
        );
        for (const text of Array.from(
          document.getElementsByTagNameNS("http://www.w3.org/ns/SMIL", "text"),
        )) {
          const [href, anchor] = text.getAttribute("src")!.split("#");
          const resource = path.posix.normalize(
            path.posix.join(path.posix.dirname(name), href!),
          );
          expect(await wordZip.file(resource)!.async("string")).toContain(
            'id="' + anchor + '"',
          );
        }
      }
      const retainedArtifact = (
        await t.pool.query(
          "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'alignment:emissions:%' LIMIT 1",
          [item.id],
        )
      ).rows[0];
      const workspace = await fs.mkdtemp(path.join(t.libraryRoot, "preserve-"));
      const preserved = await runBoundedProcessor(
        new URL("file:///opt/storyteller/align.mjs"),
        {
          source: wordPath,
          tracks: path.join(fixture!, "tracks"),
          emissions: await t.ctx.files
            .getStorageService()
            .getAdapter(retainedArtifact.storage_id)
            .resolve(retainedArtifact.relative_path),
          evidence: retainedArtifact.evidence.evidence,
          workspace,
          language: "en",
          granularity: "word",
        },
        workspace,
        { timeoutMs: 30000, memoryMiB: 2048, maxBytes: 128 * 1024 ** 2 },
        new AbortController().signal,
      );
      expect(preserved).toEqual({ outcome: "existing-overlays" });
      expect(checksum(await fs.readFile(wordPath))).toBe(checksum(wordBytes));
      await until(
        async () =>
          !(
            await t.pool.query(
              "SELECT 1 FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'alignment:workspace:%' AND lifecycle='prepared'",
              [item.id],
            )
          ).rowCount,
        30000,
      );
      expect(
        checksum(await fs.readFile(path.join(t.libraryRoot, audioName))),
      ).toBe(checksum(audio));
    } finally {
      for (const child of workers)
        if (child.exitCode === null && child.signalCode === null) {
          child.send("stop");
          await once(child, "exit");
        }
      await destroyIngestTestContext(t);
    }
  },
  420000,
);
