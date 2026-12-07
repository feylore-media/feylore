import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { z } from "zod";
import type pg from "pg";
import type { Database } from "../../db/client.js";
import type { AppConfig } from "../../config.js";
import { executionScope } from "../../db/execution-fence.js";
import type { FileService } from "../files/service.js";
import { SystemSettingsService } from "../settings/system-service.js";
import { TaskFailure } from "../jobs/execution.js";
import type { CapabilityRegistry } from "./capability-registry.js";
import { IngestionStateService } from "./state-service.js";
import { IngestionConversionService } from "./conversion.js";
import { IngestFileLifecycle } from "./file-lifecycle.js";
import { lockIntakeAuthorization } from "./intake-authorization.js";
import { inspectArchive, verifyArchiveEntries } from "./archive.js";
import { ctcPolicySchema } from "../../../shared/storyteller-ctc.js";
import { verifyCtcEvidence } from "./storyteller-ctc.js";
import { verifyGeneratedClips } from "./overlay-verification.js";
import {
  resourcePolicySchema,
  DEFAULT_RESOURCE_POLICY,
  RESOURCE_POLICY_KEY,
} from "../../../shared/resource-policy.js";

export const alignmentTask = z.object({
  ingestItemId: z.uuid(),
  audiobookRepresentationId: z.uuid(),
  userId: z.uuid(),
  policy: ctcPolicySchema,
  emissionsArtifactId: z.uuid().optional(),
  importId: z.uuid().optional(),
});
const digest = (data: unknown) =>
  createHash("sha256").update(JSON.stringify(data)).digest("hex");
const emitted = z.object({
  emissions: z.string(),
  evidence: z.array(
    z.object({
      audioSha256: z.string(),
      emissionsSha256: z.string(),
      extension: z.string(),
      identity: z.record(z.string(), z.unknown()),
    }),
  ),
  model: z.string(),
  variant: z.string(),
  dtype: z.string(),
  language: z.string(),
  modelPackageVersion: z.string(),
  ghostStoryVersion: z.string(),
});

export class PublicationAlignment {
  constructor(
    private db: Database,
    private files: FileService,
    private capabilities: CapabilityRegistry,
    private config: AppConfig,
  ) {}

  async queueConfirmed(client: Pick<pg.PoolClient, "query">, id: string) {
    if (
      !this.capabilities
        .list()
        .some((c) => c.id === "feylore.storyteller.ctc" && c.available)
    )
      return;
    const row = (
      await client.query(
        `SELECT work_id,submitted_by_user_id,policy_snapshot FROM ingest_items
      WHERE id=$1 AND publication_state='published' AND policy_snapshot->>'enhancement'='true' AND work_type='book'
      AND NOT policy_snapshot ? 'enhancedFrom'`,
        [id],
      )
    ).rows[0];
    if (!row) return;
    const parsed = ctcPolicySchema.safeParse(
      row.policy_snapshot.processing?.readAlong?.ctc,
    );
    if (
      !parsed.success ||
      !parsed.data.automatic ||
      parsed.data.confirmedPair?.bookId !== row.work_id
    )
      return;
    const policy = parsed.data,
      audioId = policy.confirmedPair!.audiobookRepresentationId;
    if (
      !this.capabilities
        .list()
        .some(
          (c) =>
            c.id === "feylore.storyteller.emit-" + policy.mode && c.available,
        )
    )
      return;
    await client.query(
      `INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,payload)
      SELECT gen_random_uuid(),'ingest.align',$1,$2,$1::uuid,'publication-alignment','bulk',$3
      WHERE NOT EXISTS(SELECT 1 FROM system_settings WHERE key='modules.enabled' AND jsonb_array_length(value->'enabled')>0 AND NOT ((value->'enabled') ?& array['books','audiobooks']))
      ON CONFLICT DO NOTHING`,
      [
        id,
        "alignment:" + id + ":" + audioId,
        JSON.stringify({
          ingestItemId: id,
          audiobookRepresentationId: audioId,
          userId: row.submitted_by_user_id,
          policy,
        }),
      ],
    );
  }

  async sources(itemId: string, audioId: string, userId: string) {
    const modules = await new SystemSettingsService(
      this.db,
    ).getEnabledModules();
    if (!modules.includes("books") || !modules.includes("audiobooks"))
      throw new TaskFailure("blocked");
    const book = (
      await this.db.$client.query(
        `SELECT i.policy_snapshot,i.work_id,f.*,coalesce(l.organization_policy->>'derivativeStorageLocationId',l.storage_location_id::text) AS destination
       FROM ingest_items i JOIN files f ON f.id=i.file_id JOIN libraries l ON l.id=i.target_library_id
       JOIN library_memberships lm ON lm.user_id=i.submitted_by_user_id AND lm.target_type='book' AND lm.target_id=i.work_id
       WHERE i.id=$1 AND i.submitted_by_user_id=$2 AND i.publication_state='published' AND i.work_type='book'
       AND l.enabled AND i.policy_snapshot->>'module'='books' AND f.missing_at IS NULL AND lower(f.relative_path) LIKE '%.epub'`,
        [itemId, userId],
      )
    ).rows[0];
    const tracks = (
      await this.db.$client.query(
        `SELECT f.*,rf.sort_order FROM representations r JOIN creative_work_manifestations m ON m.id=r.manifestation_id
       JOIN creative_work_expressions e ON e.id=m.expression_id AND e.work_type='audiobook'
       JOIN library_memberships lm ON lm.target_type=e.work_type AND lm.target_id=e.work_id AND lm.user_id=$2
       JOIN representation_files rf ON rf.representation_id=r.id JOIN files f ON f.id=rf.file_id
       WHERE r.id=$1 AND r.domain_module='audiobooks' AND r.unavailable_at IS NULL AND coalesce(rf.role,'content')='content'
       ORDER BY rf.sort_order,f.id LIMIT 10000`,
        [audioId, userId],
      )
    ).rows;
    if (
      !book ||
      !tracks.length ||
      tracks.length > 9999 ||
      tracks.some((t) => t.missing_at) ||
      (tracks.length > 1 &&
        new Set(tracks.map((t) => t.sort_order)).size !== tracks.length)
    )
      throw new TaskFailure("blocked");
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await lockIntakeAuthorization(client, itemId);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return { book, tracks };
  }

  async run(raw: unknown) {
    const request = alignmentTask.parse(raw);
    const lock = await this.db.$client.connect();
    const key = "ctc:" + request.ingestItemId;
    try {
      const acquired = await lock.query(
        "SELECT pg_try_advisory_lock(hashtextextended($1,0)) locked",
        [key],
      );
      if (!acquired.rows[0].locked) throw new TaskFailure("transient");
      await this.execute(request);
    } catch (error) {
      executionScope.getStore()!.controller.signal.throwIfAborted();
      if (error instanceof TaskFailure) throw error;
      if (request.policy.failure === "skip") return;
      if (request.policy.failure === "review") throw new TaskFailure("blocked");
      throw error;
    } finally {
      try {
        await lock.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [
          key,
        ]);
      } finally {
        lock.release();
      }
    }
  }

  private async execute(raw: unknown) {
    const request = alignmentTask.parse(raw);
    const {
      ingestItemId: id,
      audiobookRepresentationId,
      userId,
      policy,
    } = request;
    const execution = executionScope.getStore()!;
    const signal = execution.controller.signal;
    const sources = () => this.sources(id, audiobookRepresentationId, userId);
    const { book, tracks } = await sources();
    await this.files.loadStorageLocations();
    await this.cleanup(id);
    const storage = this.files.getStorageService();
    const dest = storage.getAdapter(book.destination);
    if (
      dest.kind !== "managed" ||
      !dest.operations.write ||
      !dest.hashEnabled ||
      policy.mode === "disabled"
    )
      throw new TaskFailure("blocked");
    const state = new IngestionStateService(this.db);
    const verify = new IngestFileLifecycle();
    for (const file of [book, ...tracks]) {
      const observed = await verify.verifySource(
        storage.getAdapter(file.storage_location_id),
        file.relative_path,
        Number(file.size),
        file.checksum,
      );
      if (!observed.checksum) throw new TaskFailure("blocked");
      file.checksum = observed.checksum;
    }
    const key = digest({
      id,
      audiobookRepresentationId,
      policy,
      files: [book, ...tracks].map((t) => [t.id, t.checksum, t.size]),
      import: request.emissionsArtifactId ?? request.importId,
    });
    const outputKey = "alignment:output:" + key;
    const published = (
      await this.db.$client.query(
        `SELECT f.* FROM ingestion_artifacts a JOIN ingest_items c ON c.source_artifact_id=a.id
       JOIN files f ON f.id=c.file_id WHERE a.item_id=$1 AND a.artifact_key=$2
       AND c.publication_state='published'`,
        [id, outputKey],
      )
    ).rows[0];
    if (published) {
      await verify.verifySource(
        storage.getAdapter(published.storage_location_id),
        published.relative_path,
        Number(published.size),
        published.checksum,
      );
      return;
    }
    const prior = (
      await this.db.$client.query(
        "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key=$2 AND lifecycle='verified'",
        [id, outputKey],
      )
    ).rows[0];
    const publisher = new IngestionConversionService(
      this.db,
      this.capabilities,
      this.config,
    );
    if (prior) {
      await verify.verifySource(
        storage.getAdapter(prior.storage_id),
        prior.relative_path,
        Number(prior.size),
        prior.checksum,
      );
      await publisher.publishDerivative(this.db.$client, id, prior.id);
      return;
    }
    const bytes = tracks.reduce(
      (n, t) => n + Number(t.size),
      Number(book.size),
    );
    const ceiling = Math.min(
      4 * 1024 ** 3,
      this.config.INGEST_TEMP_MAX_BYTES,
      Math.max(128 * 1024 ** 2, bytes * 6),
    );
    if (bytes <= 0 || bytes * 3 > ceiling) throw new TaskFailure("blocked");
    const reservation = this.db.$client;
    const directory = ".ingest-align/" + id + "/" + execution.attemptId;
    const work = await dest.resolve(directory);
    const client = await reservation.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(1178949965)");
      const setting = (
        await client.query("SELECT value FROM system_settings WHERE key=$1", [
          RESOURCE_POLICY_KEY,
        ])
      ).rows[0];
      const budget = resourcePolicySchema.parse(
        setting?.value ?? DEFAULT_RESOURCE_POLICY,
      ).temporaryStorage;
      const used = Number(
        (
          await client.query(`SELECT coalesce(sum(size),0) bytes FROM ingestion_artifacts WHERE lifecycle<>'retired' AND owner='temporary' AND
        (artifact_key LIKE 'alignment:workspace:%' OR artifact_key LIKE 'conversion:workspace:%' OR (artifact_key LIKE 'extract:%' AND relative_path ~ '^\\.ingest-extract/[^/]+$'))`)
        ).rows[0].bytes,
      );
      const disk = await fs.statfs(await dest.resolve(""));
      if (
        used + ceiling >
          Math.min(budget.maxBytes, this.config.INGEST_TEMP_MAX_BYTES) ||
        disk.bavail * disk.bsize < ceiling + budget.minimumFreeBytes
      )
        throw new TaskFailure("blocked");
      await client.query(
        `INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,size,evidence)
        VALUES(gen_random_uuid(),$1,$2,'temporary','prepared',$3,$4,$5,$6)`,
        [
          id,
          "alignment:workspace:" + execution.attemptId,
          book.destination,
          directory,
          ceiling,
          { runId: execution.runId, attemptId: execution.attemptId },
        ],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    await fs.mkdir(path.dirname(work), { recursive: true });
    await fs.mkdir(work);
    const stat = await fs.lstat(work);
    await reservation.query(
      "UPDATE ingestion_artifacts SET evidence=evidence||$2::jsonb WHERE item_id=$1 AND relative_path=$3",
      [
        id,
        {
          dev: String(stat.dev),
          ino: String(stat.ino),
          birthtimeMs: stat.birthtimeMs,
        },
        directory,
      ],
    );
    const stagedTracks = path.join(work, "tracks");
    await fs.mkdir(stagedTracks);
    const stagedBook = path.join(work, "source.epub");
    const checksums: string[] = [];
    for (const [index, file] of [book, ...tracks].entries()) {
      signal.throwIfAborted();
      const ext = path.extname(file.relative_path).toLowerCase();
      if (index && !/^\.(mp3|m4a|m4b|aac|ogg|opus|wav|flac)$/.test(ext))
        throw new TaskFailure("blocked");
      const target = index
        ? path.join(stagedTracks, String(index).padStart(4, "0") + ext)
        : stagedBook;
      await fs.copyFile(
        await storage
          .getAdapter(file.storage_location_id)
          .resolve(file.relative_path),
        target,
        1,
      );
      const staged = await verify.verifySource(
        dest,
        path
          .relative(await dest.resolve(""), target)
          .split(path.sep)
          .join("/"),
        Number(file.size),
        file.checksum,
      );
      if (index) checksums.push(staged.checksum);
    }
    const entries = await inspectArchive(stagedBook, this.config, {
      publicationMembers: true,
      signal,
    });
    await verifyArchiveEntries(stagedBook, entries, signal);
    const cacheKey =
      "alignment:emissions:" +
      digest({
        audiobookRepresentationId,
        files: tracks.map((t) => t.id),
        checksums,
        model: policy.model,
        language: policy.language,
        dtype: policy.precision,
        version: "0.3.5",
        mode: policy.mode,
        device: policy.device,
        batch: policy.batchSize,
        importId: request.importId,
      });
    const cached = (
      await reservation.query(
        `SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND storage_id=$2 AND lifecycle IN ('verified','retained') AND
      ((id=$3 AND artifact_key LIKE 'alignment:emissions:%') OR (artifact_key=$4 AND $3 IS NULL))`,
        [id, book.destination, request.emissionsArtifactId ?? null, cacheKey],
      )
    ).rows[0];
    let evidence;
    if (cached) {
      evidence = emitted.parse({
        ...cached.evidence,
        emissions: await dest.resolve(cached.relative_path),
      });
      if (
        JSON.stringify(evidence.evidence.map((t) => t.audioSha256)) !==
          JSON.stringify(checksums) ||
        evidence.model !== policy.model ||
        evidence.language !== policy.language ||
        evidence.dtype !== policy.precision ||
        cached.evidence.representationId !== audiobookRepresentationId ||
        evidence.ghostStoryVersion !== "0.3.5"
      )
        throw new TaskFailure("blocked");
    } else {
      if (
        (policy.mode === "precomputed" && !request.importId) ||
        request.emissionsArtifactId
      )
        throw new TaskFailure("blocked");
      await sources();
      if (request.importId) {
        const mount = storage.getAdapter(this.configuredImportMount());
        if (policy.mode !== "precomputed" || mount.kind !== "read_only")
          throw new TaskFailure("blocked");
        const prefix = request.importId + "/";
        const manifestPath = await mount.resolve(prefix + "provenance.json");
        if ((await fs.stat(manifestPath)).size > 1024 * 1024)
          throw new TaskFailure("blocked");
        const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
        const emissions = path.join(work, "imported-emissions");
        evidence = emitted.parse({ ...manifest, emissions });
        if (
          manifest.representationId !== audiobookRepresentationId ||
          evidence.ghostStoryVersion !== "0.3.5" ||
          JSON.stringify(manifest.fileIds) !==
            JSON.stringify(tracks.map((t) => t.id)) ||
          evidence.model !== policy.model ||
          evidence.dtype !== policy.precision ||
          evidence.language !== policy.language ||
          JSON.stringify(evidence.evidence.map((t) => t.audioSha256)) !==
            JSON.stringify(checksums)
        )
          throw new TaskFailure("blocked");
        await fs.mkdir(emissions);
        let importedBytes = 0;
        for (const [i, track] of evidence.evidence.entries()) {
          signal.throwIfAborted();
          const stem = String(i + 1).padStart(4, "0");
          const file = await mount.resolve(prefix + stem + ".emissions");
          importedBytes += (await fs.stat(file)).size;
          if (importedBytes + bytes > ceiling) throw new TaskFailure("blocked");
          const identityFile = await mount.resolve(prefix + stem + ".identity");
          if ((await fs.stat(identityFile)).size > 65536)
            throw new TaskFailure("blocked");
          const identity = JSON.parse(await fs.readFile(identityFile, "utf8"));
          if (
            identity.model !== evidence.variant ||
            identity.dtype !== policy.precision ||
            JSON.stringify(identity) !== JSON.stringify(track.identity)
          )
            throw new TaskFailure("blocked");
          await fs.copyFile(file, path.join(emissions, stem + ".emissions"), 1);
          await fs.writeFile(
            path.join(emissions, stem + ".identity"),
            JSON.stringify(identity),
            { flag: "wx" },
          );
        }
      } else {
        const capability = "feylore.storyteller.emit-" + policy.mode;
        const result = await this.capabilities.execute(
          {
            module: "audiobooks",
            format: "audio",
            operation: "emit-acoustic-probabilities",
            before: [],
            after: [],
            primary: capability,
            configuration: { [capability]: policy },
          },
          {
            workspace: work,
            tracks: stagedTracks,
            audioSha256: checksums,
            maxBytes: ceiling,
          },
          signal,
        );
        evidence = emitted.parse(result[0]?.value);
      }
      await verifyCtcEvidence(
        {
          maxBytes: ceiling,
          source: stagedBook,
          workspace: work,
          tracks: stagedTracks,
          emissions: evidence.emissions,
          evidence: inputEvidence(evidence),
        },
        signal,
      );
      const { emissions, ...metadata } = evidence;
      await state.artifact(id, {
        key: cacheKey,
        owner: "temporary",
        lifecycle: "verified",
        storageId: book.destination,
        relativePath: directory + "/" + path.basename(emissions),
        evidence: {
          ...metadata,
          representationId: audiobookRepresentationId,
          fileIds: tracks.map((t) => t.id),
          retain: policy.retainEmissions,
        },
      });
    }
    const cap = "feylore.storyteller.ctc";
    const aligned = await this.capabilities.execute(
      {
        module: "books",
        format: "epub",
        operation: "align-emissions",
        primary: cap,
        before: [],
        after: [],
        configuration: {
          [cap]: { language: policy.language, granularity: policy.granularity },
        },
      },
      {
        source: stagedBook,
        tracks: stagedTracks,
        emissions: evidence.emissions,
        evidence: evidence.evidence,
        workspace: work,
        maxBytes: ceiling,
      },
      signal,
    );
    const result = z
      .object({
        outcome: z.enum(["existing-overlays", "generated"]),
        output: z.string().optional(),
      })
      .parse(aligned[0]?.value);
    if (result.outcome === "existing-overlays") return;
    const clipCount = await verifyGeneratedClips(
      result.output!,
      stagedTracks,
      evidence.evidence,
      this.config,
      signal,
    );
    const relative = path
      .relative(await dest.resolve(""), result.output!)
      .split(path.sep)
      .join("/");
    if (!relative.startsWith(directory + "/"))
      throw new Error("alignment_output_ownership");
    const verified = await verify.verifySource(dest, relative);
    const current = await sources();
    if (
      current.book.destination !== book.destination ||
      current.book.id !== book.id ||
      JSON.stringify(current.tracks.map((t) => t.id)) !==
        JSON.stringify(tracks.map((t) => t.id))
    )
      throw new TaskFailure("blocked");
    for (const file of [book, ...tracks])
      await verify.verifySource(
        storage.getAdapter(file.storage_location_id),
        file.relative_path,
        Number(file.size),
        file.checksum,
      );
    const artifactId = await state.artifact(id, {
      key: outputKey,
      owner: "temporary",
      lifecycle: "verified",
      storageId: book.destination,
      relativePath: relative,
      ...verified,
      evidence: {
        policy,
        clipCount,
        audiobookRepresentationId,
        bookFileId: book.id,
        fileIds: tracks.map((t) => t.id),
        audioSha256: checksums,
      },
    });
    await publisher.publishDerivative(reservation, id, artifactId);
  }
  private configuredImportMount() {
    return z.uuid().parse(process.env.FEYLORE_CTC_IMPORT_STORAGE_ID);
  }

  async cleanup(id: string) {
    await this.files.loadStorageLocations();
    const attempt = executionScope.getStore()?.attemptId;
    const rows = (
      await this.db.$client.query(
        `SELECT a.*,j.status AS run_status FROM ingestion_artifacts a
      JOIN job_runs j ON j.id=(a.evidence->>'runId')::uuid WHERE a.item_id=$1 AND a.artifact_key LIKE 'alignment:workspace:%'
      AND a.lifecycle<>'retired' AND NOT EXISTS(SELECT 1 FROM job_runs live WHERE live.correlation_id=$1 AND live.type='ingest.align'
        AND live.status='running' AND live.execution_id IS DISTINCT FROM $2::uuid)`,
        [id, attempt ?? null],
      )
    ).rows;
    for (const row of rows) {
      if (
        row.evidence.attemptId === attempt ||
        !z.uuid().safeParse(row.evidence.attemptId).success ||
        row.relative_path !==
          ".ingest-align/" + id + "/" + row.evidence.attemptId
      )
        continue;
      const adapter = this.files.getStorageService().getAdapter(row.storage_id);
      if (
        adapter.kind !== "managed" ||
        !adapter.operations.write ||
        !adapter.operations.delete
      )
        continue;
      const directory = await adapter.resolve(row.relative_path);
      const info = await fs
        .lstat(directory)
        .catch((e: NodeJS.ErrnoException) => {
          if (e.code !== "ENOENT") throw e;
          return null;
        });
      if (
        info &&
        (!info.isDirectory() ||
          String(info.ino) !== row.evidence.ino ||
          String(info.dev) !== row.evidence.dev ||
          info.birthtimeMs !== row.evidence.birthtimeMs)
      )
        continue;
      const artifacts = (
        await this.db.$client.query(
          `SELECT a.*,EXISTS(SELECT 1 FROM ingest_items c WHERE c.source_artifact_id=a.id
        AND c.publication_state='published' AND c.status='completed') AS published FROM ingestion_artifacts a
        WHERE item_id=$1 AND storage_id=$2 AND left(relative_path,length($3)+1)=$3||'/' AND lifecycle IN ('verified','retained')`,
          [id, row.storage_id, row.relative_path],
        )
      ).rows;
      const keep = new Set<string>();
      const retired: string[] = [];
      for (const a of artifacts) {
        const cache = a.artifact_key.startsWith("alignment:emissions:");
        if (
          cache
            ? a.evidence.retain || row.run_status !== "completed"
            : !a.published
        )
          keep.add(
            a.relative_path.slice(row.relative_path.length + 1).split("/")[0],
          );
        else retired.push(a.id);
      }
      let bytes = 0;
      if (info) {
        for (const name of await fs.readdir(directory)) {
          const child = await adapter.resolve(row.relative_path + "/" + name);
          if (!keep.has(name))
            await fs.rm(child, { recursive: true, force: true });
          else
            for (const entry of await fs.readdir(child, {
              withFileTypes: true,
            })) {
              if (!entry.isFile())
                throw new Error("alignment_artifact_ownership");
              bytes += (await fs.stat(path.join(child, entry.name))).size;
            }
        }
        if (!keep.size) await fs.rmdir(directory);
      }
      if (retired.length)
        await this.db.$client.query(
          "UPDATE ingestion_artifacts SET lifecycle='retired' WHERE id=ANY($1::uuid[])",
          [retired],
        );
      await this.db.$client.query(
        "UPDATE ingestion_artifacts SET size=$2,lifecycle=$3 WHERE id=$1",
        [row.id, bytes, keep.size ? "retained" : "retired"],
      );
    }
  }
}

function inputEvidence(value: z.infer<typeof emitted>) {
  return value.evidence.map((t) => ({
    ...t,
    extension: z
      .enum(["mp3", "m4a", "m4b", "aac", "ogg", "opus", "flac", "wav"])
      .parse(t.extension),
  }));
}
