import { taskOverlapKey } from "../jobs/scheduling.js";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { randomUUID, createHash } from "node:crypto";
import type { Database } from "../../db/client.js";
import type { MetadataProviderRegistry } from "./registry.js";
import type {
  MetadataFetchContext,
  MetadataProvider,
} from "../../../shared/metadata-contract/index.js";
import {
  datasetConfigSchema,
  datasetImportSchema,
  retrievalPolicySchema,
  type MetadataRetrievalPolicy,
  type DatasetRecord,
  type DatasetRelease,
} from "../../../shared/metadata-datasets.js";
import { StorageAdapter } from "../storage/adapter.js";
import { AuthorizationService } from "../authorization/service.js";
import { PERMISSIONS } from "../../../shared/permissions.js";
import {
  ForbiddenError,
  ValidationError,
  NotFoundError,
} from "../../../shared/errors.js";
import {
  outboundFetch,
  outboundFetchStream,
  assertSafeUrl,
} from "./outbound-fetch.js";
import { consumeDataset } from "./dataset-streams.js";
import { executionScope } from "../../db/execution-fence.js";

export class MetadataDatasetService {
  constructor(
    private db: Database,
    private registry: MetadataProviderRegistry,
    private root: string,
  ) {}
  async retrievalPolicy(
    providerKey: string,
    requested?: MetadataRetrievalPolicy,
  ) {
    const row = (
      await this.db.$client.query(
        "SELECT value FROM system_settings WHERE key=$1",
        [`metadata.retrieval.${providerKey}`],
      )
    ).rows[0];
    const configured = retrievalPolicySchema.parse(
      row?.value ?? "local-cache-remote",
    );
    const order: MetadataRetrievalPolicy[] = [
      "embedded-only",
      "local-only",
      "local-cache",
      "local-cache-remote",
    ];
    return order[
      Math.min(
        order.indexOf(configured),
        order.indexOf(requested ?? "local-cache-remote"),
      )
    ]!;
  }
  async setRetrievalPolicy(providerKey: string, value: unknown) {
    if (!this.registry.get(providerKey))
      throw new NotFoundError("Provider not found");
    await this.db.$client.query(
      "INSERT INTO system_settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      [
        `metadata.retrieval.${providerKey}`,
        JSON.stringify(retrievalPolicySchema.parse(value)),
      ],
    );
  }
  private descriptor(providerKey: string, datasetKey: string) {
    const provider = this.registry.get(providerKey);
    const descriptor = provider?.datasets?.find(
      (dataset) => dataset.id === datasetKey,
    );
    if (!provider || !descriptor)
      throw new NotFoundError("Provider dataset not registered");
    return { provider, descriptor, id: `${providerKey}.${datasetKey}` };
  }
  private async row(providerKey: string, datasetKey: string) {
    const { id } = this.descriptor(providerKey, datasetKey);
    await this.db.$client.query(
      "INSERT INTO metadata_datasets(id,provider_key,dataset_key) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [id, providerKey, datasetKey],
    );
    return (
      await this.db.$client.query(
        "SELECT * FROM metadata_datasets WHERE id=$1",
        [id],
      )
    ).rows[0];
  }
  async list(providerKey: string) {
    const provider = this.registry.get(providerKey);
    if (!provider) throw new NotFoundError("Provider not found");
    const result = [];
    const disk = await fs.statfs(this.root).catch(() => null);
    for (const descriptor of provider.datasets ?? []) {
      const row = await this.row(providerKey, descriptor.id);
      const versions = (
        await this.db.$client.query(
          "SELECT id,version,implementation_version,status,bytes,records,index_bytes,checkpoint,verification,error,source->>'jobRunId' AS job_id,created_at,updated_at FROM metadata_dataset_versions WHERE dataset_id=$1 ORDER BY CASE WHEN id=$2 THEN 0 ELSE 1 END,created_at DESC LIMIT 20",
          [row.id, row.active_version],
        )
      ).rows;
      result.push({
        id: descriptor.id,
        name: descriptor.name,
        license: descriptor.license,
        documentation: descriptor.documentation,
        configuration: datasetConfigSchema.parse(row.configuration),
        activeVersion: row.active_version,
        available: row.available,
        updateAvailable: row.available
          ? versions.find((version) => version.id === row.active_version)
              ?.version !== row.available.version
          : false,
        checkedAt: row.checked_at,
        versions,
        capacity: disk
          ? {
              freeBytes: disk.bavail * disk.bsize,
              totalBytes: disk.blocks * disk.bsize,
            }
          : null,
      });
    }
    return result;
  }
  async configure(
    providerKey: string,
    datasetKey: string,
    input: unknown,
    actorUserId?: string,
  ) {
    const row = await this.row(providerKey, datasetKey);
    const value = datasetConfigSchema.parse(input);
    if (value.updatePolicy !== "manual") {
      if (!actorUserId)
        throw new ValidationError(
          "Dataset update policy requires an authorized actor",
        );
      await this.authorize(actorUserId);
      value.updateActorUserId = actorUserId;
    } else value.updateActorUserId = null;
    if (value.mirror) {
      const url = await assertSafeUrl(value.mirror);
      if (
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        (url.port && url.port !== "443")
      )
        throw new ValidationError(
          "Mirror must be an HTTPS directory without credentials or query parameters",
        );
    }
    await this.db.$client.query(
      "UPDATE metadata_datasets SET configuration=$2 WHERE id=$1",
      [row.id, JSON.stringify(value)],
    );
  }
  async check(providerKey: string, datasetKey: string, signal?: AbortSignal) {
    const { descriptor, provider } = this.descriptor(providerKey, datasetKey);
    const row = await this.row(providerKey, datasetKey);
    const invoke = () =>
      descriptor.check({
        text: async (url) => {
          const response = await outboundFetch(url, {
            signal,
            maxBytes: 1024 ** 2,
          });
          if (response.status !== 200)
            throw new Error("Dataset manifest request failed");
          return response.body;
        },
        head: (url) =>
          outboundFetchStream(
            url,
            { signal, method: "HEAD", maxRedirects: 5 },
            async (_chunks, headers) => headers,
          ),
      });
    const release = this.registry.infrastructure
      ? await this.registry.infrastructure.executeRequests(
          provider,
          { priority: "bulk", signal },
          invoke,
        )
      : await invoke();
    await this.db.$client.query(
      "UPDATE metadata_datasets SET available=$2,checked_at=now() WHERE id=$1",
      [row.id, JSON.stringify(release)],
    );
    return release;
  }
  async prepare(providerKey: string, datasetKey: string, input: unknown) {
    await this.reconcile();
    const value = datasetImportSchema.parse(input);
    const row = await this.row(providerKey, datasetKey);
    const { provider } = this.descriptor(providerKey, datasetKey);
    const config = datasetConfigSchema.parse(row.configuration);
    let release: DatasetRelease | undefined;
    if (value.source.kind === "download") {
      release = row.available;
      if (!release || release.version !== value.version)
        throw new ValidationError(
          "Check updates and select the available version before downloading",
        );
      if (config.mirror) {
        const official = new URL(release.url);
        const suffix =
          release.mirrorPath ?? path.posix.basename(official.pathname);
        release = {
          ...release,
          url: new URL(suffix, config.mirror.replace(/\/?$/, "/")).toString(),
        };
      }
    }
    const id = randomUUID();
    try {
      await this.db.$client.query(
        "INSERT INTO metadata_dataset_versions(id,dataset_id,version,implementation_version,source) VALUES($1,$2,$3,$4,$5)",
        [
          id,
          row.id,
          value.version,
          provider.plugin.version,
          JSON.stringify({ ...value, release }),
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505")
        throw new ValidationError(
          "A dataset import is already pending; retry, cancel or remove it before creating another",
        );
      throw error;
    }
    return id;
  }
  async authorize(userId: string, local = false) {
    const permissions = await new AuthorizationService(
      this.db,
    ).loadUserPermissions(userId);
    const active = (
      await this.db.$client.query(
        "SELECT 1 FROM users WHERE id=$1 AND disabled_at IS NULL",
        [userId],
      )
    ).rowCount;
    if (
      !active ||
      !permissions.has(PERMISSIONS.METADATA_PROVIDERS_WRITE) ||
      (local && !permissions.has(PERMISSIONS.STORAGE_READ))
    )
      throw new ForbiddenError(
        "Dataset operations require current provider administration and source access",
      );
  }
  async trackJob(versionId: string, jobId: string) {
    await this.db.$client.query(
      "UPDATE metadata_dataset_versions SET source=jsonb_set(source,'{jobRunId}',to_jsonb($2::text)) WHERE id=$1 AND status IN ('queued','failed','cancelled','downloading','indexing')",
      [versionId, jobId],
    );
  }
  async assertRetryable(versionId: string) {
    const version = (
      await this.db.$client.query(
        "SELECT status FROM metadata_dataset_versions WHERE id=$1",
        [versionId],
      )
    ).rows[0];
    if (!version) throw new NotFoundError("Dataset version not found");
    if (!["failed", "cancelled"].includes(version.status))
      throw new ValidationError(
        "Only failed or cancelled dataset imports can be retried",
      );
  }
  private async directory() {
    await fs.mkdir(this.root, { recursive: true });
    return new StorageAdapter({
      id: "metadata-datasets",
      name: "Metadata datasets",
      kind: "managed",
      rootPath: this.root,
    });
  }
  private async space(
    config: ReturnType<typeof datasetConfigSchema.parse>,
    reserve = 0,
  ) {
    const disk = await fs.statfs(this.root);
    if (disk.bavail * disk.bsize < config.minFreeBytes + reserve)
      throw new Error("Insufficient dataset staging disk space");
  }
  async run(id: string, userId: string, signal: AbortSignal) {
    const version = (
      await this.db.$client.query(
        "SELECT v.*,d.provider_key,d.dataset_key,d.configuration FROM metadata_dataset_versions v JOIN metadata_datasets d ON d.id=v.dataset_id WHERE v.id=$1",
        [id],
      )
    ).rows[0];
    if (!version) throw new NotFoundError("Dataset import not found");
    if (["active", "superseded", "removed"].includes(version.status)) return;
    const { provider, descriptor } = this.descriptor(
      version.provider_key,
      version.dataset_key,
    );
    if (version.implementation_version !== provider.plugin.version)
      throw new ValidationError(
        "Dataset parser version changed; create a new import",
      );
    const execution = executionScope.getStore();
    if (execution)
      await this.db.$client.query(
        "UPDATE job_runs SET definition_snapshot=jsonb_set(definition_snapshot,'{implementation}',$2,true) WHERE id=$1",
        [
          execution.runId,
          {
            id: provider.key,
            version: provider.plugin.version,
            contractVersion: provider.contractVersion,
          },
        ],
      );
    const input = datasetImportSchema.parse(version.source);
    const lock = await this.db.$client.connect();
    const token = randomUUID();
    const owned = await this.directory();
    try {
      const acquired = (
        await lock.query(
          "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired",
          [`dataset:${version.dataset_id}`],
        )
      ).rows[0].acquired;
      if (!acquired) throw new Error("Dataset operation already running");
      Object.assign(
        version,
        (
          await this.db.$client.query(
            "SELECT * FROM metadata_dataset_versions WHERE id=$1",
            [id],
          )
        ).rows[0],
      );
      if (["active", "superseded", "removed"].includes(version.status)) return;
      await this.db.$client.query(
        "UPDATE metadata_dataset_versions SET claim_token=$2,status=CASE WHEN verification IS NULL THEN 'downloading' ELSE 'indexing' END,source=CASE WHEN $3::text IS NULL THEN source ELSE jsonb_set(source,'{jobRunId}',to_jsonb($3::text)) END,error=NULL,updated_at=now() WHERE id=$1",
        [id, token, executionScope.getStore()?.runId ?? null],
      );
      await this.authorize(userId, input.source.kind === "local");
      const config = datasetConfigSchema.parse(version.configuration);
      if (
        Number(version.records) > config.maxRecords ||
        Number(version.index_bytes) > config.maxIndexBytes
      )
        throw new Error("Dataset checkpoint exceeds configured index quotas");
      await this.space(config);
      let artifact = version.artifact as string | null;
      if (!version.verification || !artifact) {
        const checkpoint = version.source.downloadCheckpoint as
          { artifact?: string; validator?: string } | undefined;
        const expected = input.sha256 ?? version.source.release?.sha256;
        let resume = 0;
        if (
          input.source.kind === "download" &&
          checkpoint?.artifact === artifact &&
          artifact?.startsWith(`${id}/`) &&
          (checkpoint.validator || expected)
        ) {
          try {
            const stat = await fs.stat(await owned.resolve(artifact));
            if (stat.isFile() && stat.size < config.maxDownloadBytes)
              resume = stat.size;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          }
        }
        if (!resume || !artifact) artifact = `${id}/${token}.source`;
        const target = await owned.resolve(artifact);
        await fs.mkdir(path.dirname(target), { recursive: true });
        const output = await fs.open(target, resume ? "r+" : "wx");
        let hash = createHash("sha256");
        let bytes = resume,
          reported = 0;
        const copy = async (chunks: AsyncIterable<Uint8Array>) => {
          for await (const chunk of chunks) {
            signal.throwIfAborted();
            bytes += chunk.byteLength;
            if (bytes > config.maxDownloadBytes)
              throw new Error("Dataset download byte limit exceeded");
            hash.update(chunk);
            let offset = 0;
            while (offset < chunk.byteLength)
              offset += (
                await output.write(
                  chunk,
                  offset,
                  chunk.byteLength - offset,
                  bytes - chunk.byteLength + offset,
                )
              ).bytesWritten;
            if (bytes - reported >= 8 * 1024 ** 2) {
              await this.space(config);
              await this.update(id, token, "bytes=$3", [bytes]);
              reported = bytes;
            }
          }
        };
        let sourceName: string;
        try {
          if (resume)
            for await (const chunk of createReadStream(target, { signal }))
              hash.update(chunk);
          if (input.source.kind === "local") {
            const location = (
              await this.db.$client.query(
                "SELECT * FROM storage_locations WHERE id=$1",
                [input.source.storageLocationId],
              )
            ).rows[0];
            if (!location)
              throw new NotFoundError("Dataset source mount unavailable");
            const source = new StorageAdapter({
              id: location.id,
              name: location.name,
              rootPath: location.root_path,
              kind: location.kind,
            });
            const full = await source.resolve(input.source.relativePath);
            const handle = await fs.open(full, "r");
            try {
              const before = await handle.stat();
              if (!before.isFile() || before.size > config.maxDownloadBytes)
                throw new Error("Invalid or oversized dataset source");
              await this.space(config, before.size);
              await copy(handle.createReadStream({ autoClose: false }));
              const after = await handle.stat();
              const live = await fs.stat(
                await source.resolve(input.source.relativePath),
              );
              if (
                [after, live].some(
                  (stat) =>
                    stat.size !== before.size ||
                    stat.mtimeMs !== before.mtimeMs ||
                    stat.ino !== before.ino ||
                    stat.dev !== before.dev,
                )
              )
                throw new Error("Dataset source changed during import");
            } finally {
              await handle.close();
            }
            sourceName = input.source.relativePath;
          } else {
            const release = version.source.release as DatasetRelease;
            if (release.bytes && release.bytes > config.maxDownloadBytes)
              throw new Error("Dataset exceeds configured download limit");
            await this.space(config, release.bytes ?? 0);
            await outboundFetchStream(
              release.url,
              {
                signal,
                timeoutMs: 86_400_000,
                maxBytes: config.maxDownloadBytes,
                maxRedirects: 5,
                headers: {
                  "Accept-Encoding": "identity",
                  ...(resume
                    ? {
                        Range: `bytes=${resume}-`,
                        ...(checkpoint?.validator
                          ? { "If-Range": checkpoint.validator }
                          : {}),
                      }
                    : {}),
                },
              },
              async (chunks, headers, status) => {
                let expectedTotal: number | undefined;
                const etag = headers.get("etag");
                const validator =
                  etag && !etag.startsWith("W/")
                    ? etag
                    : headers.get("last-modified");
                if (resume && status === 206) {
                  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(
                    headers.get("content-range") ?? "",
                  );
                  if (
                    !range ||
                    Number(range[1]) !== resume ||
                    Number(range[2]) < resume ||
                    Number(range[3]) > config.maxDownloadBytes ||
                    Number(range[2]) !== Number(range[3]) - 1 ||
                    (checkpoint?.validator &&
                      validator !== checkpoint.validator)
                  )
                    throw new Error(
                      "Dataset resume response changed; retry from a fresh import",
                    );
                  expectedTotal = Number(range[3]);
                } else if (status === 200) {
                  if (resume) {
                    await output.truncate(0);
                    bytes = 0;
                    hash = createHash("sha256");
                    resume = 0;
                  }
                } else
                  throw new Error(
                    "Dataset download returned an invalid range response",
                  );
                await this.update(
                  id,
                  token,
                  "artifact=$3,source=jsonb_set(source,'{downloadCheckpoint}',$4::jsonb)",
                  [artifact, JSON.stringify({ artifact, validator })],
                );
                if (
                  release.modifiedAt &&
                  !config.mirror &&
                  Date.parse(headers.get("last-modified") ?? "") !==
                    Date.parse(release.modifiedAt)
                )
                  throw new Error(
                    "Dataset download changed since update check; check again",
                  );
                await copy(chunks);
                if (expectedTotal !== undefined && bytes !== expectedTotal)
                  throw new Error(
                    "Dataset resumed response ended before the declared total",
                  );
              },
            );
            sourceName = new URL(release.url).pathname;
          }
          await output.sync();
          const sha256 = hash.digest("hex"),
            expected = input.sha256 ?? version.source.release?.sha256;
          if (expected && expected.toLowerCase() !== sha256)
            throw new Error("Dataset SHA-256 verification failed");
          const format = sourceName.endsWith(".gz")
            ? "gzip"
            : sourceName.endsWith(".tar.xz")
              ? "tar.xz"
              : "plain";
          if (!descriptor.containers.includes(format))
            throw new Error(
              "Dataset container is unsupported by the selected provider dataset",
            );
          version.verification = {
            sha256,
            expectedSha256: expected ?? null,
            bytes,
            format,
          };
          await this.update(
            id,
            token,
            "bytes=$3,artifact=$4,verification=$5,status='indexing'",
            [bytes, artifact, JSON.stringify(version.verification)],
          );
        } finally {
          await output.close();
        }
      }
      const full = await owned.resolve(artifact);
      // A staged artifact is never trusted solely because its name survived a restart.
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(full, { signal }))
        hash.update(chunk);
      if (hash.digest("hex") !== version.verification.sha256)
        throw new Error("Dataset staging integrity changed");
      let lineNumber = 0,
        records = Number(version.records),
        indexBytes = Number(version.index_bytes);
      let batch: DatasetRecord[] = [];
      let batchBytes = 0;
      const flush = async () => {
        signal.throwIfAborted();
        const client = await this.db.$client.connect();
        try {
          await client.query("BEGIN");
          const valid = await client.query(
            "SELECT 1 FROM metadata_dataset_versions WHERE id=$1 AND claim_token=$2 AND status='indexing' FOR UPDATE",
            [id, token],
          );
          if (!valid.rowCount)
            throw new Error("Dataset execution ownership lost");
          for (const record of batch) {
            await client.query(
              "INSERT INTO metadata_dataset_records(version_id,entity_id,kind,document) VALUES($1,$2,$3,$4) ON CONFLICT(version_id,entity_id) DO UPDATE SET kind=excluded.kind,document=excluded.document",
              [id, record.id, record.kind, JSON.stringify(record.document)],
            );
            await client.query(
              "DELETE FROM metadata_dataset_keys WHERE version_id=$1 AND entity_id=$2",
              [id, record.id],
            );
            await client.query(
              "INSERT INTO metadata_dataset_keys(version_id,lookup_key,entity_id) SELECT $1,key,$2 FROM unnest($3::text[]) key ON CONFLICT DO NOTHING",
              [id, record.id, record.keys],
            );
          }
          await client.query(
            "UPDATE metadata_dataset_versions SET records=$3,index_bytes=$4,checkpoint=$5,updated_at=now() WHERE id=$1 AND claim_token=$2",
            [id, token, records, indexBytes, lineNumber],
          );
          await client.query("COMMIT");
          batch = [];
          batchBytes = 0;
        } catch (error) {
          await client.query("ROLLBACK");
          throw error;
        } finally {
          client.release();
        }
        await this.space(config);
      };
      await consumeDataset(
        full,
        version.verification.format,
        descriptor.archiveEntry,
        config.maxExpandedBytes,
        signal,
        async (lines) => {
          for await (const line of lines) {
            lineNumber++;
            if (lineNumber <= Number(version.checkpoint)) continue;
            const record = descriptor.parse(line);
            if (record) {
              if (
                record.id.length > 256 ||
                record.keys.length > 200 ||
                record.keys.some((key) => Buffer.byteLength(key) > 1024)
              )
                throw new Error("Dataset lookup key limit exceeded");
              const bytes = Buffer.byteLength(JSON.stringify(record));
              if (bytes > 1024 ** 2)
                throw new Error("Dataset indexed record exceeds 1 MiB");
              records++;
              indexBytes += bytes;
              batchBytes += bytes;
              if (
                records > config.maxRecords ||
                indexBytes > config.maxIndexBytes
              )
                throw new Error("Dataset index quota exceeded");
              batch.push(record);
            }
            if (
              batch.length >= 100 ||
              batchBytes >= 2 * 1024 ** 2 ||
              lineNumber % 1000 === 0
            )
              await flush();
          }
          await flush();
        },
      );
      if (!records)
        throw new Error("Dataset contains no supported lookup records");
      signal.throwIfAborted();
      await this.authorize(userId, input.source.kind === "local");
      const client = await this.db.$client.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          "SELECT 1 FROM metadata_datasets WHERE id=$1 FOR UPDATE",
          [version.dataset_id],
        );
        const valid = await client.query(
          "SELECT 1 FROM metadata_dataset_versions WHERE id=$1 AND claim_token=$2 AND status='indexing' FOR UPDATE",
          [id, token],
        );
        if (!valid.rowCount)
          throw new Error("Dataset execution ownership lost");
        await client.query(
          "UPDATE metadata_dataset_versions SET status='superseded',updated_at=now() WHERE dataset_id=$1 AND status='active'",
          [version.dataset_id],
        );
        await client.query(
          "UPDATE metadata_dataset_versions SET status='active',updated_at=now() WHERE id=$1",
          [id],
        );
        await client.query(
          "UPDATE metadata_datasets SET active_version=$2 WHERE id=$1",
          [version.dataset_id, id],
        );
        await client.query(
          "INSERT INTO metadata_dataset_activation_work(version_id,provider_key,actor_user_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
          [id, version.provider_key, userId],
        );
        await client.query(
          "INSERT INTO job_runs(id,type,task_key,operation_key,singleton_key,resource,priority,payload) VALUES(gen_random_uuid(),'maintenance.dataset-local','dataset-local:'||$1,'dataset-local:'||$1,$2,'maintenance','maintenance','{}') ON CONFLICT DO NOTHING",
          [id, taskOverlapKey("maintenance.dataset-local", {})],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
      if (!config.retainDownload) {
        await fs.unlink(full);
        await this.update(id, token, "artifact=NULL", []);
      }
    } catch (error) {
      const message =
        error instanceof Error &&
        /^(Dataset |Insufficient dataset |Invalid dataset |Missing mbdump|Unsafe dataset|Unsupported Open Library|Invalid Open Library|Excessive Open Library)/.test(
          error.message,
        )
          ? error.message
          : error instanceof SyntaxError
            ? "Invalid dataset record"
            : "Dataset import failed; inspect source availability and configured limits";
      await this.db.$client
        .query(
          "UPDATE metadata_dataset_versions SET status=$3,error=$4,updated_at=now() WHERE id=$1 AND claim_token=$2 AND status IN ('downloading','indexing')",
          [id, token, signal.aborted ? "cancelled" : "failed", message],
        )
        .catch(() => {});
      throw error;
    } finally {
      await lock
        .query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [
          `dataset:${version.dataset_id}`,
        ])
        .catch(() => {});
      lock.release();
    }
  }
  private async update(
    id: string,
    token: string,
    set: string,
    values: unknown[],
  ) {
    const result = await this.db.$client.query(
      `UPDATE metadata_dataset_versions SET ${set},updated_at=now() WHERE id=$1 AND claim_token=$2`,
      [id, token, ...values],
    );
    if (!result.rowCount) throw new Error("Dataset execution ownership lost");
  }
  async remove(id: string) {
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      const row = (
        await client.query(
          "SELECT * FROM metadata_dataset_versions WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!row) throw new NotFoundError("Dataset version not found");
      const acquired = (
        await client.query(
          "SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired",
          [`dataset:${row.dataset_id}`],
        )
      ).rows[0].acquired;
      if (!acquired)
        throw new ValidationError("Cancel the active import before removal");
      await client.query(
        "UPDATE metadata_datasets SET active_version=NULL WHERE active_version=$1",
        [id],
      );
      await client.query(
        "UPDATE metadata_dataset_versions SET status='removed',claim_token=NULL,artifact=NULL,updated_at=now() WHERE id=$1",
        [id],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    for (;;) {
      executionScope.getStore()?.controller.signal.throwIfAborted();
      const result = await this.db.$client.query(
        "DELETE FROM metadata_dataset_records WHERE version_id=$1 AND entity_id IN (SELECT entity_id FROM metadata_dataset_records WHERE version_id=$1 LIMIT 1000)",
        [id],
      );
      if (!result.rowCount) break;
    }
    const owned = await this.directory();
    await fs.rm(await owned.resolve(id), { recursive: true, force: true });
  }
  async lookup(provider: MetadataProvider, context: MetadataFetchContext) {
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      for (const descriptor of provider.datasets ?? []) {
        context.signal?.throwIfAborted();
        const active = (
          await client.query(
            "SELECT v.id,v.version,v.implementation_version FROM metadata_datasets d JOIN metadata_dataset_versions v ON v.id=d.active_version WHERE d.provider_key=$1 AND d.dataset_key=$2 AND v.status='active'",
            [provider.key, descriptor.id],
          )
        ).rows[0];
        if (
          !active ||
          active.implementation_version !== provider.plugin.version
        )
          continue;
        const fromRow = (row: {
          entity_id: string;
          kind: string;
          document: Record<string, unknown>;
        }): DatasetRecord => ({
          id: row.entity_id,
          kind: row.kind,
          document: row.document,
          keys: [],
        });
        const result = await descriptor.lookup(context, {
          find: async (key, limit = 2) =>
            (
              await client.query(
                "SELECT r.* FROM metadata_dataset_keys k JOIN metadata_dataset_records r USING(version_id,entity_id) WHERE k.version_id=$1 AND k.lookup_key=$2 ORDER BY r.entity_id LIMIT $3",
                [active.id, key, Math.min(100, Math.max(1, limit))],
              )
            ).rows.map(fromRow),
          get: async (id) => {
            const row = (
              await client.query(
                "SELECT * FROM metadata_dataset_records WHERE version_id=$1 AND entity_id=$2",
                [active.id, id],
              )
            ).rows[0];
            return row ? fromRow(row) : undefined;
          },
        });
        if (result) {
          result.payload.$dataset = {
            id: descriptor.id,
            version: active.version,
            versionId: active.id,
            upstreamId: provider.plugin.upstreamId,
            implementationVersion: active.implementation_version,
          };
          await client.query("COMMIT");
          return result;
        }
      }
      await client.query("COMMIT");
      return null;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  async cleanup() {
    await this.reconcile();
    const rows = (
      await this.db.$client.query(
        "SELECT id,dataset_id,artifact,status FROM metadata_dataset_versions WHERE updated_at<now()-interval '1 hour' ORDER BY updated_at,id LIMIT 50",
      )
    ).rows;
    const owned = await this.directory();
    let removed = 0;
    for (const row of rows) {
      const client = await this.db.$client.connect();
      try {
        if (
          !(
            await client.query(
              "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired",
              [`dataset:${row.dataset_id}`],
            )
          ).rows[0].acquired
        )
          continue;
        Object.assign(
          row,
          (
            await this.db.$client.query(
              "SELECT v.artifact,v.status,d.configuration FROM metadata_dataset_versions v JOIN metadata_datasets d ON d.id=v.dataset_id WHERE v.id=$1",
              [row.id],
            )
          ).rows[0],
        );
        if (
          ["active", "superseded"].includes(row.status) &&
          row.artifact &&
          !datasetConfigSchema.parse(row.configuration).retainDownload
        ) {
          await fs.unlink(await owned.resolve(row.artifact)).catch((error) => {
            if (error.code !== "ENOENT") throw error;
          });
          await this.db.$client.query(
            "UPDATE metadata_dataset_versions SET artifact=NULL WHERE id=$1",
            [row.id],
          );
          row.artifact = null;
        }
        if (row.status === "removed")
          await this.db.$client.query(
            "DELETE FROM metadata_dataset_records WHERE version_id=$1 AND entity_id IN (SELECT entity_id FROM metadata_dataset_records WHERE version_id=$1 LIMIT 1000)",
            [row.id],
          );
        const directory = await owned.resolve(row.id);
        const entries = await fs.opendir(directory).catch((error) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
        if (entries)
          for await (const entry of entries) {
            if (
              !/^[a-f0-9-]{36}\.source$/i.test(entry.name) ||
              `${row.id}/${entry.name}` === row.artifact
            )
              continue;
            if (++removed > 100) break;
            await fs.unlink(await owned.resolve(`${row.id}/${entry.name}`));
          }
        await this.db.$client.query(
          "UPDATE metadata_dataset_versions SET updated_at=now() WHERE id=$1",
          [row.id],
        );
      } finally {
        await client.query(
          "SELECT pg_advisory_unlock(hashtextextended($1,0))",
          [`dataset:${row.dataset_id}`],
        );
        client.release();
      }
      if (removed >= 100) break;
    }
    return removed;
  }
  async reconcile() {
    // Cancellation deliberately fences the old handler out. Maintenance records its
    // terminal state from the authoritative task, without discarding checkpoints.
    return this.db.$client
      .query(`UPDATE metadata_dataset_versions v SET status=CASE WHEN j.status='cancelled' THEN 'cancelled' ELSE 'failed' END,updated_at=now()
      FROM job_runs j WHERE v.id IN (SELECT id FROM metadata_dataset_versions WHERE status IN ('queued','downloading','indexing') ORDER BY updated_at LIMIT 100)
      AND j.id::text=v.source->>'jobRunId' AND j.status IN ('cancelled','failed')`);
  }
}
