import type { ModuleProcessingPolicy } from "../../../shared/processing-policy.js";
import { PublicationAlignment } from "./alignment-task.js";
import { archiveOriginalToTarGz } from "./original-retention.js";
import { reprocessingTaskSchema } from "../../../shared/ingestion-reprocessing.js";
import { SystemSettingsService } from "../settings/system-service.js";
import {
  resolveEnabledProcessingModules,
  type ProcessingModuleId,
} from "../../../shared/processing-policy.js";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import type pg from "pg";
import { StorageAdapter } from "../storage/adapter.js";
import { setTimeout as delay } from "node:timers/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { eq } from "drizzle-orm";
import type { AppConfig } from "../../config.js";
import type { IngestItemService } from "./item-service.js";
import type { FileService } from "../files/service.js";
import { IngestionStateService } from "./state-service.js";
import { executionScope } from "../../db/execution-fence.js";
import {
  INGESTION_STAGES,
  type IngestionStage,
} from "../../../shared/ingestion-capabilities.js";
import {
  CapabilityDisabledError,
  type CapabilityRegistry,
} from "./capability-registry.js";
import type { MetadataService } from "../metadata/service.js";
import { CANONICAL_FIELD_IDS } from "../../../shared/metadata-fields.js";
import { metadataMatchingRulesSchema } from "../../../shared/metadata-settings.js";
import { opfToPayload } from "../metadata/merge.js";
import {
  IngestArchiveService,
  readArchiveEntry,
  ArchiveSafetyError,
  type ArchiveEntry,
  verifyArchiveEntries,
  inspectArchive,
} from "./archive.js";
import {
  inspectPublication,
  PublicationCapabilityUnavailableError,
} from "./publication-formats.js";
import {
  matchIdentity,
  identityLock,
  IdentityReviewError,
  type IdentityEvidence,
  type IdentityMatch,
} from "./identity.js";
import {
  authorizeIntake,
  lockIntakeAuthorization,
} from "./intake-authorization.js";
import { INGEST_STAGING_DIRECTORIES } from "../../../shared/ingest.js";
import { IngestFileLifecycle } from "./file-lifecycle.js";
import { normalizeRelativePath } from "../../security/paths.js";
import {
  generateUniqueBookId,
  pendingBookIdentity,
} from "../books/identity.js";
import { PostgresSearchIndex } from "../search/index.js";
import {
  generateUniqueAudiobookId,
  pendingAudiobookIdentity,
} from "../audiobooks/identity.js";
import { inspectAudio } from "./processors/audio-input.js";
import { readMp4Chapters } from "./processors/mp4-chapters.js";
import {
  matchLocalPodcast,
  podcastEvidence,
  publishLocalPodcast,
} from "../podcasts/ingestion.js";
import { publishTtrpgContext } from "./ttrpg-context.js";
import { inspectVideo } from "./processors/video-input.js";
import {
  matchVideoIdentity,
  publishVideo,
  videoEvidence,
  videoIdentityKey,
} from "./video-publication.js";
import { groupBinding, type GroupBinding } from "./group-service.js";
import { inspectCompanion } from "./processors/companion.js";
import { IngestionTransportService } from "./transport.js";
import { IngestionConversionService, converterFor } from "./conversion.js";
import {
  conversionFormats,
  conversionPolicySchema,
} from "../../../shared/publication-conversion.js";
import {
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import {
  classifyIngestionFailure,
  RESOURCE_DEFER_SECONDS,
  resourceUnavailableItemReason,
  retryPolicyFor,
} from "../../../shared/ingestion-failure.js";
import { StageTimingAccumulator, type TimingBucket } from "./stage-timing.js";
import { registerEmbeddedArtwork } from "./embedded-artwork.js";
import type { EmbeddedArtwork } from "./processors/audio-artwork.js";
import { matchMusicIdentity, publishMusicTrack } from "../music/ingestion.js";
import {
  generateUniqueAlbumId,
  pendingAlbumIdentity,
} from "../music/identity.js";
import {
  formatCandidate,
  eligibleFormat,
  libraryFormatModule,
  formatCapabilities,
  MEDIA_FORMAT_POLICY_VERSION,
} from "../../../shared/media-formats.js";

export async function registerOptionalEmbeddedArtwork(
  client: pg.PoolClient,
  itemId: string,
  artifactId: string,
  refs: Parameters<typeof registerEmbeddedArtwork>[3],
  artists: string[],
) {
  try {
    return await registerEmbeddedArtwork(
      client,
      itemId,
      artifactId,
      refs,
      artists,
    );
  } catch (error) {
    if (!(error instanceof NotFoundError || error instanceof ValidationError))
      throw error;
    const execution = executionScope.getStore();
    await client.query(
      `INSERT INTO ingestion_stage_attempts
       (id,item_id,operation_key,stage,implementation,implementation_version,contract_version,configuration_version,run_id,execution_id,outcome,checkpoint,reason,finished_at)
       VALUES($1,$2,$3,'enhancement','feylore.embedded-artwork-registration','1','1','1',$4,$5,'failed',$6,'embedded_artwork_failed',now())
       ON CONFLICT(item_id,operation_key,execution_id) DO UPDATE SET outcome='failed',checkpoint=excluded.checkpoint,reason=excluded.reason,finished_at=now()`,
      [
        randomUUID(),
        itemId,
        `embedded-artwork-registration:${itemId}:${artifactId}`,
        execution?.runId ?? null,
        execution?.attemptId ?? null,
        { optional: true, failureClass: classifyIngestionFailure(error) },
      ],
    );
    return { outcome: "unavailable", reason: "embedded_artwork_failed" };
  }
}

class ClassificationReviewError extends IdentityReviewError {
  constructor(
    message: string,
    readonly reason = "classification_unknown",
  ) {
    super(message);
  }
}
function groupWorkType(group: GroupBinding): IdentityMatch["workType"] {
  if (["books", "comics", "ttrpg"].includes(group.module)) return "book";
  if (group.module === "podcasts") return "podcast_episode";
  return group.module === "music"
    ? "album"
    : group.module === "movies"
      ? "movie"
      : group.module === "tv"
        ? "tv_episode"
        : "audiobook";
}
function sourceBibliographicTitle(group?: GroupBinding) {
  return (
    !!group?.definition.inference &&
    ["books", "comics", "ttrpg"].includes(group.module)
  );
}
interface FileIdentity {
  dev: string;
  ino: string;
  birthtimeMs: number;
}
function checkpointKey(value: unknown): string {
  const canonical = (input: unknown): unknown =>
    Array.isArray(input)
      ? input.map(canonical)
      : input && typeof input === "object"
        ? Object.fromEntries(
            Object.entries(input)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([key, v]) => [key, canonical(v)]),
          )
        : input;
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

function stageTimingBucket(stage: string): TimingBucket {
  if (stage === "conversion" || stage === "enhancement")
    return "externalProcess";
  if (
    stage === "validation" ||
    stage === "extraction" ||
    stage === "organization" ||
    stage === "storage" ||
    stage === "cleanup"
  )
    return "filesystem";
  return "database";
}
interface TransferRecord {
  state: string;
  temporary_path: string;
  destination_path: string;
  destination_storage_id: string;
  cleanup_state: string;
  retirement_state: string;
  retirement_path: string | null;
  evidence: {
    size: number;
    checksum: string;
    temporaryIdentity: FileIdentity;
    finalIdentity?: FileIdentity;
    sourceIdentity: FileIdentity;
    sourceObservation?: { mtimeMs: number; ctimeMs: number };
    mode?: "reference" | "hardlink";
  };
}

export class IngestPipelineService {
  constructor(
    private readonly items: IngestItemService,
    private readonly files: FileService,
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly capabilities: CapabilityRegistry,
    private readonly metadata: MetadataService,
  ) {}

  get alignment() {
    return new PublicationAlignment(
      this.db,
      this.files,
      this.capabilities,
      this.config,
    );
  }
  async align(payload: unknown) {
    await this.alignment.run(payload);
  }
  async reprocess(raw: unknown) {
    const request = reprocessingTaskSchema.parse(raw);
    const item = (await this.items.getById(request.ingestItemId))!;
    if (
      !item ||
      item.submittedByUserId !== request.userId ||
      item.publicationState !== "published"
    )
      throw new ForbiddenError("Owned published source required");
    await this.authorizeItem(item.id);
    const module = String(item.policySnapshot?.module) as ProcessingModuleId;
    if (
      !resolveEnabledProcessingModules(
        await new SystemSettingsService(this.db).getEnabledModules(),
      ).includes(module)
    )
      throw new ForbiddenError("Module disabled");
    if (request.operation === "metadata") {
      // Refresh embedded technical chapter data for the same authorized File.
      // Personal chapter overrides are device/user state and never enter this write.
      if (
        item.workType === "audiobook" &&
        /\.m4[ab]$/i.test(item.originalFilename)
      ) {
        await this.files.loadStorageLocations();
        const file = await this.files.getFile(item.fileId!);
        const source = this.files
          .getStorageService()
          .getAdapter(file.storageLocationId);
        await new IngestFileLifecycle().verifySource(
          source,
          file.relativePath,
          file.size,
          file.checksum,
        );
        const technical = await readMp4Chapters(
          await source.resolve(file.relativePath),
          executionScope.getStore()!.controller.signal,
        );
        const updated = await this.db.$client.query(
          "UPDATE file_technical_metadata SET payload=payload || $2::jsonb,extracted_at=now() WHERE file_id=$1 AND extractor='feylore.audio.tags' RETURNING id",
          [file.id, JSON.stringify(technical)],
        );
        if (!updated.rowCount)
          await this.db.insert(schema.fileTechnicalMetadata).values({
            id: randomUUID(),
            fileId: file.id,
            extractor: "feylore.audio.tags",
            payload: technical,
          });
      }
      await this.metadata.enrichment!.retry(
        item.workType!,
        item.workId!,
        request.userId,
      );
      return;
    }
    await this.files.loadStorageLocations();
    const file = await this.files.getFile(item.fileId!);
    const source = this.files
      .getStorageService()
      .getAdapter(file.storageLocationId);
    const observed = await new IngestFileLifecycle().verifySource(
      source,
      file.relativePath,
      file.size,
      file.checksum,
    );
    const policy = request.policy;
    const library = (await this.db.query.libraries.findFirst({
      where: eq(schema.libraries.id, item.targetLibraryId!),
    }))!;
    const state = new IngestionStateService(this.db);
    const conversionSkip =
      request.operation === "conversion"
        ? !policy.conversion.enabled
          ? "policy_disabled"
          : !(conversionFormats as readonly string[]).includes(
                file.relativePath.split(".").at(-1)!,
              )
            ? "format_not_applicable"
            : item.policySnapshot?.storageMode === "reference" &&
                !policy.conversion.allowExternalDerivatives
              ? "external_conversion_disabled"
              : null
        : null;
    if (
      conversionSkip ||
      (policy.storage?.operation === "reference" &&
        request.operation !== "conversion")
    ) {
      const attempt = await state.startAttempt(
        item.id,
        request.operation,
        "reprocess:" + executionScope.getStore()!.runId,
        {
          id: "feylore.core",
          version: "1.0.0",
          contractVersion: "1",
          configurationVersion: "1",
        },
      );
      await state.checkpoint(attempt, "skipped", {
        result: { reason: conversionSkip ?? "reference_preserved" },
      });
      return;
    }
    const destinationId =
      request.operation === "conversion" &&
      item.policySnapshot?.storageMode === "reference"
        ? library.organizationPolicy?.derivativeStorageLocationId
        : (policy.storage?.destinationStorageLocationId ??
          (item.policySnapshot?.storageMode === "reference"
            ? library.organizationPolicy?.derivativeStorageLocationId
            : library.storageLocationId));
    if (!destinationId)
      throw new IdentityReviewError("Managed destination required");
    const allowed = await this.db.$client.query(
      `SELECT 1 FROM libraries l WHERE l.id=$1 AND
      (l.storage_location_id=$2 OR l.organization_policy->>'derivativeStorageLocationId'=$2::text OR EXISTS(SELECT 1 FROM library_storage_locations a WHERE a.library_id=l.id AND a.storage_location_id=$2))`,
      [item.targetLibraryId, destinationId],
    );
    if (!allowed.rowCount)
      throw new ForbiddenError("Destination is not assigned to this library");
    const destination = this.files
      .getStorageService()
      .getAdapter(destinationId);
    if (destination.kind !== "managed")
      throw new IdentityReviewError("Managed destination required");
    const signal = executionScope.getStore()!.controller.signal;
    if (request.operation === "conversion") {
      const attempt = await state.startAttempt(
        item.id,
        "conversion",
        "reprocess:" + executionScope.getStore()!.runId,
        {
          id: "feylore.core",
          version: "1.0.0",
          contractVersion: "1",
          configurationVersion: "1",
        },
      );
      const result = await new IngestionConversionService(
        this.db,
        this.capabilities,
        this.config,
      ).stage(
        item.id,
        file.relativePath.split(".").at(-1)!,
        source,
        destination,
        destinationId,
        observed,
        { policy: policy.conversion, sourcePath: file.relativePath },
      );
      await state.checkpoint(
        attempt,
        result.outcome === "completed" ? "completed" : "skipped",
        { result, explicitReprocessing: true },
      );
      if (result.outcome === "completed")
        await new IngestionConversionService(
          this.db,
          this.capabilities,
          this.config,
        ).publishDerivative(this.db.$client, item.id, undefined, {
          processing: policy,
          reprocessing: true,
        });
      return;
    }
    const canonical = (
      await this.db.$client.query(
        `SELECT e.work_id,e.work_type,e.id expression_id,m.id manifestation_id
      FROM representation_files rf JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id
      JOIN creative_work_expressions e ON e.id=m.expression_id WHERE rf.file_id=$1 LIMIT 1`,
        [file.id],
      )
    ).rows[0];
    if (!canonical)
      throw new IdentityReviewError("Canonical publication required");
    const prior = await state.recover(item.id);
    const values = Object.fromEntries(
      ["validation", "extraction", "metadata"].map((stage) => [
        stage,
        [...prior.attempts]
          .reverse()
          .find((a) => a.stage === stage && a.outcome === "completed")
          ?.checkpoint?.result,
      ]),
    );
    if (!values.validation || !values.metadata)
      throw new IdentityReviewError("Verified stage checkpoints required");
    const tables: Record<string, string> = {
      book: "books",
      audiobook: "audiobooks",
      album: "albums",
      movie: "movies",
      tv_episode: "tv_episodes",
      podcast_episode: "podcast_episodes",
    };
    const table = tables[canonical.work_type];
    if (table) {
      const current = (
        await this.db.$client.query(`SELECT title FROM ${table} WHERE id=$1`, [
          canonical.work_id,
        ])
      ).rows[0];
      if (current)
        values.metadata = { ...values.metadata, title: current.title };
    }
    const overrides = await this.metadata.getOverrides(
      canonical.work_type,
      canonical.work_id,
    );
    const namingAliases: Record<string, string> = {
      seriesName: "series",
      seriesPosition: "seriesNumber",
      publishedDate: "publicationDate",
    };
    for (const override of overrides)
      values.metadata[namingAliases[override.field] ?? override.field] =
        override.value;
    values.identification = {
      decision: "edition",
      workId: canonical.work_id,
      workType: canonical.work_type,
      expressionId: canonical.expression_id,
      manifestationId: canonical.manifestation_id,
    };
    const artifactId = await state.artifact(item.id, {
      key:
        "reprocessing-source:" +
        checkpointKey({
          fileId: file.id,
          source: observed,
          operation: request.operation,
          policy,
          metadata: values.metadata,
        }),
      owner: source.kind === "managed" ? "managed" : "external",
      lifecycle: "verified",
      storageId: file.storageLocationId,
      relativePath: file.relativePath,
      ...observed,
      evidence: { reprocessingFileId: file.id },
    });
    const snapshot = {
      ...item.policySnapshot,
      processing: {
        ...policy,
        conversion: { enabled: false, target: null },
        automaticGrouping: false,
        sourceRetirement: "preserve",
        storage: {
          ...policy.storage,
          operation: policy.storage?.operation ?? "copy",
          retention: { mode: "preserve" },
        },
      },
      destinationStorageId: destinationId,
      storageMode: "managed",
      conversion: false,
      enhancement: false,
      retainOriginal: true,
      retirement: "preserve",
      sourceRetention: { mode: "preserve" },
      reprocessing: { operation: request.operation, values },
      authorization: {
        ...(item.policySnapshot!.authorization as Record<string, unknown>),
        parentItemId: item.id,
        sourceArtifactId: artifactId,
      },
    };
    await this.db.$client.query(
      `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,source_checksum,source_size,original_filename,
      submitted_by_user_id,target_library_id,parent_item_id,source_artifact_id,policy_snapshot,status)
      VALUES(gen_random_uuid(),'derived',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'queued') ON CONFLICT(source_identity) DO NOTHING`,
      [
        "artifact:" + artifactId,
        file.relativePath,
        file.storageLocationId,
        observed.checksum,
        observed.size,
        item.originalFilename,
        request.userId,
        item.targetLibraryId,
        item.id,
        artifactId,
        snapshot,
      ],
    );
    signal.throwIfAborted();
  }

  async process(id: string): Promise<void> {
    const locks: pg.PoolClient[] = [];
    try {
      await this.run(id, locks);
    } catch (error) {
      const failureClass = classifyIngestionFailure(error);
      const policy = retryPolicyFor(failureClass);
      if (policy === "defer") {
        // Offline mount / disk floor: keep queued + eligible, then rethrow so
        // JobExecution owns the delayed retry of this dispatch (maxAttempts).
        const ownership = executionScope.getStore();
        await this.db.$client.query(
          `UPDATE ingest_items SET execution_state='waiting',
           status='queued',terminal_state=NULL,error=$2,
           retry_eligible_at=now()+make_interval(secs=>$5::double precision),
           updated_at=now()
           WHERE id=$1
           AND EXISTS (
             SELECT 1 FROM job_runs
             WHERE id=$3 AND execution_id=$4 AND status='running'
               AND lease_until > clock_timestamp()
           )`,
          [
            id,
            resourceUnavailableItemReason(error),
            ownership?.runId ?? null,
            ownership?.attemptId ?? null,
            RESOURCE_DEFER_SECONDS,
          ],
        );
        throw error;
      }
      const permissionDenied =
        failureClass === "authorization_blocked" ||
        error instanceof ForbiddenError ||
        ["EACCES", "EPERM"].includes(
          (error as NodeJS.ErrnoException)?.code ?? "",
        );
      if (
        !permissionDenied &&
        !(error instanceof IdentityReviewError) &&
        failureClass !== "user_action_required"
      )
        throw error;
      // status=completed means execution finished; terminal_state carries outcome.
      await this.items.update(id, {
        status: "completed",
        terminalState: "needs_attention",
        error: permissionDenied
          ? "Intake authorization requires review"
          : "Ingestion identity requires review",
      });
      await this.db.$client.query(
        "UPDATE ingest_items SET execution_state='settled' WHERE id=$1",
        [id],
      );
      await this.db.$client.query(
        "UPDATE ingestion_groups SET state='needs-review',updated_at=now() WHERE id IN (SELECT group_id FROM ingestion_group_members WHERE item_id=$1)",
        [id],
      );
    } finally {
      // Destroy the session even after a fencing rejection; returning a locked
      // session to the pool would retain its advisory locks.
      for (const client of locks) client.release(true);
    }
  }

  private async run(id: string, locks: pg.PoolClient[]): Promise<void> {
    const execution = executionScope.getStore();
    if (!execution)
      throw new Error("Ingestion requires shared execution ownership");
    const stageTiming = new StageTimingAccumulator();
    const state = new IngestionStateService(this.db);
    const item = await this.items.getById(id);
    if (!item || item.status === "completed") return;
    if (item.policySnapshot?.authorization) await this.authorizeItem(id);
    let group = await groupBinding(this.db.$client, id);
    if (group) {
      const client = await this.db.$client.connect();
      locks.push(client);
      while (
        !(
          await client.query(
            "SELECT pg_try_advisory_lock(hashtextextended($1,0)) locked",
            ["ingestion-group:" + group.id],
          )
        ).rows[0].locked
      ) {
        execution.controller.signal.throwIfAborted();
        await delay(100, undefined, { signal: execution.controller.signal });
      }
      group = await groupBinding(this.db.$client, id);
      if (
        !group ||
        group.owner_id !== item.submittedByUserId ||
        group.library_id !== item.targetLibraryId ||
        ["collecting", "needs-review"].includes(group.state)
      )
        throw new Error("Group is not ready or authorized");
    }
    const committed = (await state.recover(id)).publication;
    if (committed && committed.state === "indexed") {
      const persisted = await state.recover(id);
      if (
        !persisted.transfer ||
        persisted.transfer.evidence?.duplicateDestination
      ) {
        const artifact = persisted.artifacts.find(
          (a) => a.id === committed.artifact_id,
        );
        if (!artifact) throw new Error("Published artifact missing");
        await this.publishDuplicate(
          id,
          {
            decision: "exact",
            workId: committed.work_id,
            fileId: item.fileId!,
            workType: committed.work_type as IdentityMatch["workType"],
          },
          { size: Number(artifact.size), checksum: artifact.checksum },
        );
      } else
        await this.withTransfer(
          id,
          async (_client, transfer, _source, destination) => {
            await new IngestFileLifecycle().verifySource(
              destination,
              transfer.destination_path,
              transfer.evidence.size,
              transfer.evidence.checksum,
            );
          },
        );
      await state.recoverAbandonedAttempts();
      const attempt = await state.startAttempt(
        id,
        "publication",
        "publication",
        {
          id: "feylore.core",
          version: "1.0.0",
          contractVersion: "1",
          configurationVersion: "1",
        },
      );
      await state.checkpoint(
        attempt,
        "completed",
        { result: { workId: committed.work_id } },
        "publication_reconciled",
      );
      await this.completeItem(id);
      return;
    }
    await this.db
      .update(schema.ingestItems)
      .set({ executionState: "running" })
      .where(eq(schema.ingestItems.id, id));
    await state.recoverAbandonedAttempts();
    if (
      item.policySnapshot?.enrichment &&
      this.metadata.enrichment &&
      !(
        await this.db.$client.query(
          "SELECT 1 FROM ingestion_stage_attempts WHERE item_id=$1 LIMIT 1",
          [id],
        )
      ).rowCount
    ) {
      const previous = item.policySnapshot
        .enrichment as import("../../../shared/metadata-enrichment.js").EffectiveEnrichmentPolicy;
      const effective = await this.metadata.enrichment.intakePolicy(
        previous.module,
        {
          userId: item.submittedByUserId,
          libraryId: item.targetLibraryId,
          rootId: item.sourceIngestRootId,
          batchId: item.batchId ?? id,
        },
        previous,
      );
      item.policySnapshot = {
        ...item.policySnapshot,
        enrichment: effective,
        metadata: effective.effectiveMode,
      };
      await this.db.$client.query(
        "UPDATE ingest_items SET policy_snapshot=$2 WHERE id=$1",
        [id, JSON.stringify(item.policySnapshot)],
      );
    }
    const policy = item.policySnapshot;
    if (
      !policy ||
      ![
        "embedded-only",
        "local-only",
        "local-cache",
        "remote",
        "deferred-remote",
      ].includes(String(policy.metadata)) ||
      (policy.retainOriginal !== true &&
        policy.retirement !== "delete-after-publication")
    )
      throw new Error("Unsupported import policy");
    await this.files.loadStorageLocations();
    const source = this.files
      .getStorageService()
      .getAdapter(item.sourceStorageLocationId);
    if (policy.storageMode !== "reference" && !source.hashEnabled)
      throw new ForbiddenError(
        "Managed transfer requires source integrity hashing",
      );
    const verify = new IngestFileLifecycle();
    const recovered = await state.recover(id);
    let observed: { size: number; checksum: string };
    if (recovered.transfer?.evidence?.temporaryIdentity) {
      const transfer = recovered.transfer;
      const destination = this.files
        .getStorageService()
        .getAdapter(transfer.destination_storage_id);
      if (transfer.evidence.mode === "reference")
        await this.verifyReference(transfer, destination);
      const finalized = [
        "finalized",
        "registered",
        "cleanup-pending",
        "settled",
      ].includes(transfer.state);
      const relativePath = finalized
        ? transfer.destination_path
        : transfer.temporary_path;
      try {
        await verify.verifySource(
          destination,
          relativePath,
          transfer.evidence.size,
          transfer.evidence.checksum,
        );
        if (
          !this.sameIdentity(
            await this.identity(destination, relativePath),
            finalized
              ? (transfer.evidence.finalIdentity ??
                  transfer.evidence.temporaryIdentity)
              : transfer.evidence.temporaryIdentity,
          )
        )
          throw new Error("Transfer identity changed");
        observed = {
          size: transfer.evidence.size,
          checksum: transfer.evidence.checksum ?? "",
        };
      } catch (error) {
        if (finalized) throw error;
        observed = await verify.verifySource(source, item.sourcePath);
      }
    } else {
      observed = await verify.verifySource(source, item.sourcePath);
    }
    if (
      item.sourceKind !== "upload" &&
      item.sourceChecksum &&
      observed.checksum !== item.sourceChecksum
    ) {
      const attempt = await state.startAttempt(id, "discovery", "discovery", {
        id: "feylore.core",
        version: "1.0.0",
        contractVersion: "1",
        configurationVersion: "1",
      });
      await state.checkpoint(
        attempt,
        "needs-review",
        { observed },
        "source_observation_changed",
      );
      await this.items.update(id, {
        terminalState: "needs_attention",
        error: "Source changed after discovery",
      });
      await this.db.$client.query(
        "UPDATE ingest_items SET execution_state='settled' WHERE id=$1",
        [id],
      );
      return;
    }
    if (policy.storageMode === "reference") observed.checksum ||= "";
    const fingerprint = createHash("sha256")
      .update(
        JSON.stringify({
          ...observed,
          sourceObservation:
            policy.storageMode === "reference"
              ? checkpointKey(
                  await this.sourceEvidence(source, item.sourcePath),
                )
              : undefined,
          policy,
          formatPolicyVersion: MEDIA_FORMAT_POLICY_VERSION,
          group: group ? this.groupInput(group) : undefined,
        }),
      )
      .digest("hex");
    const previous = recovered.attempts.filter(
      (row) => row.outcome === "completed" || row.outcome === "skipped",
    );
    if (previous.some((row) => row.checkpoint?.fingerprint !== fingerprint)) {
      if (recovered.transfer || recovered.publication)
        throw new IdentityReviewError("Changed input requires transfer review");
      await this.db.$client.query(
        "UPDATE ingestion_stage_attempts SET outcome='blocked',reason='input_changed' WHERE item_id=$1 AND outcome IN ('completed','skipped')",
        [id],
      );
    }
    const targeted = policy.reprocessing as
      { values: Record<string, Record<string, unknown>> } | undefined;
    const values: Record<string, Record<string, unknown>> = targeted?.values
      ? structuredClone(targeted.values)
      : {};
    let chain = fingerprint;
    for (const stage of INGESTION_STAGES) {
      await this.capabilities.refreshAvailability();
      if (
        targeted &&
        !["organization", "storage", "publication"].includes(stage)
      )
        continue;
      execution.controller.signal.throwIfAborted();
      if (stage === "identification") {
        const client = await this.db.$client.connect();
        locks.push(client);
        const key =
          values.validation?.module === "podcasts"
            ? `podcast-local:${item.submittedByUserId}:${String(podcastEvidence(values.extraction!, group).showTitle).normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ")}`
            : ["movies", "tv"].includes(String(values.validation?.module))
              ? videoIdentityKey(
                  item.submittedByUserId,
                  String(values.validation!.module),
                  videoEvidence(values.extraction!, group),
                )
              : identityLock(item.submittedByUserId, {
                  ...values.extraction,
                  ...(group && !sourceBibliographicTitle(group)
                    ? {
                        title: group.title,
                        album:
                          group.module === "music" ? group.title : undefined,
                        authors: group.definition.artists.length
                          ? group.definition.artists
                          : values.extraction!.authors,
                      }
                    : {}),
                } as unknown as IdentityEvidence);
        // Content matching also needs serialization when filenames/metadata differ.
        // Acquire in the same order in every worker before the bibliographic lock.
        const contentKey = `${item.submittedByUserId}:content:${observed.checksum || item.sourceIdentity}`;
        while (
          !(
            await client.query(
              "SELECT pg_try_advisory_lock(hashtextextended($1,0)) locked",
              [contentKey],
            )
          ).rows[0].locked
        ) {
          execution.controller.signal.throwIfAborted();
          await delay(100, undefined, { signal: execution.controller.signal });
        }
        while (
          !(
            await client.query(
              "SELECT pg_try_advisory_lock(hashtextextended($1,0)) locked",
              [key],
            )
          ).rows[0].locked
        ) {
          execution.controller.signal.throwIfAborted();
          await delay(100, undefined, { signal: execution.controller.signal });
        }
        await this.db.$client.query(
          "UPDATE ingestion_stage_attempts SET outcome='blocked',reason='identity_revalidated' WHERE item_id=$1 AND stage='identification' AND outcome='completed'",
          [id],
        );
      }
      // The fenced query checks the live owner before accepting any cached result.
      await this.db.$client.query("SELECT id FROM ingest_items WHERE id=$1", [
        id,
      ]);
      const inputHash = chain;
      const cached =
        stage === "identification"
          ? undefined
          : previous.find(
              (row) =>
                row.stage === stage &&
                row.checkpoint?.fingerprint === fingerprint &&
                row.checkpoint?.inputHash === inputHash,
            );
      if (cached) {
        if (stage === "storage" && values.validation?.format !== "transport") {
          const stored = cached.checkpoint.result;
          const destination = this.files
            .getStorageService()
            .getAdapter(stored.storageId);
          if (
            destination.kind !== "managed" &&
            policy.storageMode !== "reference"
          )
            throw new Error("Destination permission changed");
          await verify.verifySource(
            destination,
            stored.relativePath,
            observed.size,
            observed.checksum,
          );
        }
        values[stage] = cached.checkpoint.result;
        chain = checkpointKey({ inputHash, result: cached.checkpoint.result });
        continue;
      }
      let implementation =
        stage === "extraction"
          ? values.validation?.format === "transport"
            ? values.validation?.extension === "zip"
              ? "feylore.transport.zip"
              : "feylore.transport.7zip"
            : values.validation?.format === "companion"
              ? "feylore.companion.metadata"
              : values.validation?.module === "podcasts"
                ? "feylore.podcast.tags"
                : values.validation?.format === "video"
                  ? "feylore.video.local"
                  : values.validation?.format === "fb2"
                    ? "feylore.books.fb2"
                    : values.validation?.module === "music"
                      ? "feylore.music.tags"
                      : values.validation?.module === "audiobooks"
                        ? "feylore.audio.tags"
                        : values.validation?.format === "epub"
                          ? "feylore.epub.opf"
                          : (
                                values.validation?.entries as
                                  ArchiveEntry[] | undefined
                              )?.some((e) => /^ComicInfo\.xml$/i.test(e.name))
                            ? "feylore.comics.comicinfo"
                            : "feylore.publication.filename"
          : stage === "conversion" && item.policySnapshot?.processing
            ? (converterFor(
                String(values.validation?.format),
                conversionPolicySchema.parse(
                  (item.policySnapshot.processing as { conversion: unknown })
                    .conversion,
                ),
                this.capabilities,
                String(values.validation?.module ?? "books"),
              ) ?? "feylore.core")
            : stage === "organization"
              ? "feylore.naming.templates"
              : "feylore.core";
      const originalDescriptor = this.capabilities
        .list()
        .find((d) => d.id === implementation);
      const configured = (
        policy?.processing as ModuleProcessingPolicy | undefined
      )?.operationSelections?.[originalDescriptor?.operation ?? ""];
      if (configured) implementation = configured.primary;
      const selected = this.capabilities
        .list()
        .find((d) => d.id === implementation);
      const attempt = await state.startAttempt(
        id,
        stage as IngestionStage,
        stage,
        {
          id: implementation,
          version:
            selected?.implementationVersion ??
            (stage === "metadata" ? "2.0.0" : "1.0.0"),
          contractVersion: String(selected?.contractVersion ?? 1),
          configurationVersion: "1",
        },
      );
      try {
        const timingBucket = stageTimingBucket(stage);
        const result = await stageTiming.measure(timingBucket, () =>
          this.capabilities.withSelections(
            (policy?.processing as ModuleProcessingPolicy | undefined)
              ?.operationSelections,
            () => this.executeStage(stage, id, values, observed),
          ),
        );
        execution.controller.signal.throwIfAborted();
        const checkpoint = stageTiming.intoCheckpoint({
          fingerprint,
          inputHash,
          result,
        });
        if (
          (stage === "publication" || stage === "conversion") &&
          result.waiting === true
        ) {
          await state.checkpoint(
            attempt,
            "blocked",
            checkpoint,
            stage === "conversion" ? "conversion_dispatched" : "group_waiting",
          );
          await this.db.$client.query(
            "UPDATE ingest_items SET execution_state='waiting',status=CASE WHEN $2 THEN 'normalizing'::ingest_pipeline_status ELSE status END WHERE id=$1",
            [id, stage === "conversion"],
          );
          return;
        }
        const duplicateSkip =
          values.identification?.decision === "exact" &&
          ["organization", "storage"].includes(stage);
        const transportSkip =
          values.validation?.format === "transport" &&
          ["identification", "organization", "storage"].includes(stage);
        await state.checkpoint(
          attempt,
          (stage === "conversion" && result.outcome !== "completed") ||
            stage === "enhancement" ||
            duplicateSkip ||
            transportSkip
            ? "skipped"
            : "completed",
          checkpoint,
          stage === "conversion" ||
            stage === "enhancement" ||
            duplicateSkip ||
            transportSkip
            ? stage === "conversion"
              ? String(
                  result.reason ??
                    (result.outcome === "completed"
                      ? "converted"
                      : "conversion_failed"),
                )
              : transportSkip
                ? "transport_delegated"
                : duplicateSkip
                  ? "verified_duplicate"
                  : String(result.reason ?? "policy_disabled")
            : undefined,
        );
        values[stage] = result;
        chain = checkpointKey({ inputHash, result });
      } catch (error) {
        const disabled = error instanceof CapabilityDisabledError;
        const review = error instanceof IdentityReviewError || disabled;
        const unavailable =
          error instanceof PublicationCapabilityUnavailableError || disabled;
        stageTiming.failureClass = classifyIngestionFailure(error);
        await state.checkpoint(
          attempt,
          unavailable ? "blocked" : review ? "needs-review" : "failed",
          stageTiming.intoCheckpoint(
            review
              ? {
                  reviewReason: (error as Error).message,
                  ...("validation" in error
                    ? { validation: error.validation }
                    : {}),
                }
              : {},
          ),
          disabled
            ? "capability_disabled"
            : unavailable
              ? "capability_unavailable"
              : review
                ? error instanceof ClassificationReviewError
                  ? error.reason
                  : "identity_ambiguous"
                : "stage_failed",
        );
        if (review || error instanceof ArchiveSafetyError) {
          if (
            group &&
            !(
              group.definition.inference &&
              group.role !== "content" &&
              !group.definition.members[group.position]?.required
            )
          )
            await this.db.$client.query(
              "UPDATE ingestion_groups SET state='needs-review',updated_at=now() WHERE id=$1",
              [group.id],
            );
          // Cleanup before status=completed so lease reconciliation cannot
          // finalize the dispatch while archive cleanup is still unfinished.
          await new IngestArchiveService(this.db, this.config).cleanup(id);
          await this.items.update(id, {
            status: "completed",
            terminalState: review ? "needs_attention" : "unsupported",
            error: disabled
              ? "Selected capability disabled; re-enable and retry"
              : review
                ? error instanceof ClassificationReviewError
                  ? "Classification requires review"
                  : "Identity requires review"
                : "Unsafe or unsupported archive",
          });
          await this.db.$client.query(
            "UPDATE ingest_items SET execution_state='settled' WHERE id=$1",
            [id],
          );
          return;
        }
        throw error;
      }
    }
    await this.completeItem(id);
  }

  private async executeStage(
    stage: IngestionStage,
    id: string,
    values: Record<string, Record<string, unknown>>,
    observed: { size: number; checksum: string },
  ): Promise<Record<string, unknown>> {
    const item = (await this.items.getById(id))!;
    const state = new IngestionStateService(this.db);
    const signal = executionScope.getStore()!.controller.signal;
    const source = this.files
      .getStorageService()
      .getAdapter(item.sourceStorageLocationId);
    if (
      values.validation?.format === "transport" &&
      ["identification", "organization", "storage"].includes(stage)
    )
      return {
        reason: "transport_delegated",
        childArtifactIds: values.extraction?.artifactIds,
      };
    switch (stage) {
      case "discovery":
        return {
          group: (await groupBinding(this.db.$client, id))
            ? this.groupInput((await groupBinding(this.db.$client, id))!)
            : undefined,
          sourceIdentity: item.sourceIdentity,
          policy: item.policySnapshot,
        };
      case "validation": {
        const library = item.targetLibraryId
          ? await this.db.query.libraries.findFirst({
              where: eq(schema.libraries.id, item.targetLibraryId),
            })
          : null;
        const targetModule = library ? libraryFormatModule(library) : undefined;
        const candidate = formatCandidate(item.originalFilename);
        if (!candidate)
          throw new ClassificationReviewError("Unknown classification");
        const binding = await groupBinding(this.db.$client, id);
        if (binding?.module === "ttrpg" && binding.role === "asset") {
          const full = await source.resolve(item.sourcePath);
          if (candidate.role === "artwork")
            return {
              ...(await inspectCompanion(full, item.originalFilename, signal)),
              role: "asset",
              module: "books",
              workType: "book",
              ...observed,
            };
          if (!eligibleFormat(item.originalFilename, "ttrpg"))
            throw new ArchiveSafetyError("Unsupported TTRPG asset");
          const asset = await inspectPublication(
            full,
            item.originalFilename,
            this.config,
          );
          if (asset.format === "epub") {
            const mime = asset.entries?.find(
              (entry) => entry.name === "mimetype",
            );
            if (
              !mime ||
              (await readArchiveEntry(full, mime, 64, signal)) !==
                "application/epub+zip" ||
              !asset.entries?.some(
                (entry) => entry.name === "META-INF/container.xml",
              )
            )
              throw new ArchiveSafetyError(
                "Invalid associated EPUB publication",
              );
          }
          if (asset.entries)
            await verifyArchiveEntries(full, asset.entries, signal);
          return {
            format: "companion",
            extension: asset.format,
            role: "asset",
            module: "books",
            workType: "book",
            mediaType: asset.mediaType,
            metadata: { assetFormat: asset.format },
            ...observed,
          };
        }
        if (candidate.role !== "media") {
          const group = await groupBinding(this.db.$client, id);
          if (
            group &&
            (group.role === candidate.role ||
              (group.role === "show-artwork" &&
                candidate.role === "artwork")) &&
            (group.work_id || group.definition.publication === "coordinated")
          )
            return {
              ...(await inspectCompanion(
                await source.resolve(item.sourcePath),
                item.originalFilename,
                signal,
              )),
              module: group.module === "ttrpg" ? "books" : group.module,
              workType: groupWorkType(group),
              ...observed,
            };
          if (candidate.role === "transport") {
            if (item.sourceKind === "derived")
              throw new ArchiveSafetyError("Nested transport forbidden");
            return {
              format: "transport",
              extension: candidate.id,
              module: targetModule,
              entries: await inspectArchive(
                await source.resolve(item.sourcePath),
                this.config,
                {
                  publicationMembers: true,
                  signal,
                  ...(candidate.id === "zip"
                    ? {}
                    : { format: candidate.id as "rar" | "7z" }),
                },
              ),
              ...observed,
            };
          }
          throw new ClassificationReviewError(
            "Associated input requires an authorized group",
            "companion_requires_group",
          );
        }
        if (
          !targetModule ||
          !eligibleFormat(item.originalFilename, targetModule)
        )
          throw new ClassificationReviewError(
            "Format is ineligible for destination module",
            "module_ineligible",
          );
        if (
          formatCapabilities(item.originalFilename, targetModule)
            .managedIngestion !== "implemented"
        )
          throw new PublicationCapabilityUnavailableError(
            "Managed ingestion capability unavailable",
          );
        if (
          library?.contentType === "audiobook" ||
          library?.contentType === "music"
        ) {
          const module =
            library.contentType === "music"
              ? "music"
              : targetModule === "podcasts"
                ? "podcasts"
                : "audiobooks";
          if (
            item.policySnapshot?.module &&
            item.policySnapshot.module !== module
          )
            throw new Error("Destination module changed");
          const classified = await inspectAudio(
            await source.resolve(item.sourcePath),
            item.originalFilename,
            module,
          );
          await this.items.update(id, {
            detectedDomain: module,
            detectedContentType: classified.mediaType,
          });
          return { ...classified, ...observed };
        }
        if (targetModule === "movies" || targetModule === "tv") {
          if (item.policySnapshot?.module !== targetModule)
            throw new Error("Destination module changed");
          const classified = await inspectVideo(
            await source.resolve(item.sourcePath),
            item.originalFilename,
            targetModule,
            signal,
          );
          await this.items.update(id, {
            detectedDomain: targetModule,
            detectedContentType: classified.mediaType,
          });
          return { ...classified, ...observed };
        }
        if (item.policySnapshot?.module === "audiobooks")
          throw new Error("Destination module changed");
        const full = await source.resolve(item.sourcePath);
        const classified = await inspectPublication(
          full,
          item.originalFilename,
          this.config,
          signal,
        );
        const entries = classified.entries ?? [];
        if (classified.format === "epub") {
          const mime = entries.find((e) => e.name === "mimetype");
          if (
            !mime ||
            (await readArchiveEntry(full, mime, 64, signal)) !==
              "application/epub+zip"
          )
            throw new ArchiveSafetyError("Invalid EPUB signature");
          if (!entries.some((e) => e.name === "META-INF/container.xml"))
            throw new ArchiveSafetyError("Missing EPUB container");
        }
        await this.items.update(id, {
          detectedDomain: targetModule,
          detectedContentType: classified.mediaType,
        });
        return {
          ...classified,
          module: targetModule === "comics" ? "comics" : "books",
          eligibilityModule: targetModule,
          ...observed,
        };
      }
      case "extraction": {
        if (values.validation!.format === "video") {
          const result = await this.capabilities.execute(
            {
              module: String(values.validation!.module),
              format: "video",
              operation: "video-metadata",
              primary: "feylore.video.local",
              before: [],
              after: [],
            },
            {
              file: await source.resolve(item.sourcePath),
              filename: item.originalFilename,
              module: values.validation!.module,
            },
            signal,
          );
          const group = await groupBinding(this.db.$client, id);
          return {
            ...videoEvidence(
              result.at(-1)!.value as Record<string, unknown>,
              group,
            ),
            artifactIds: [],
          };
        }
        if (values.validation!.format === "transport") {
          const results = await this.capabilities.execute(
            {
              module: String(values.validation!.module),
              format: String(values.validation!.extension),
              operation: "transport-entries",
              primary:
                values.validation!.extension === "zip"
                  ? "feylore.transport.zip"
                  : "feylore.transport.7zip",
              before: [],
              after: [],
            },
            {
              file: await source.resolve(item.sourcePath),
              format: values.validation!.extension,
              limits: {
                INGEST_ARCHIVE_MAX_BYTES: this.config.INGEST_ARCHIVE_MAX_BYTES,
                INGEST_ARCHIVE_MAX_ENTRIES:
                  this.config.INGEST_ARCHIVE_MAX_ENTRIES,
                INGEST_ARCHIVE_MAX_DEPTH: this.config.INGEST_ARCHIVE_MAX_DEPTH,
                INGEST_ARCHIVE_MAX_EXPANDED_BYTES:
                  this.config.INGEST_ARCHIVE_MAX_EXPANDED_BYTES,
                INGEST_TEMP_MAX_BYTES: this.config.INGEST_TEMP_MAX_BYTES,
              },
            },
            signal,
          );
          const entries = (results.at(-1)!.value as { entries: ArchiveEntry[] })
            .entries;
          if (
            checkpointKey(entries) !== checkpointKey(values.validation!.entries)
          )
            throw new ArchiveSafetyError("Transport directory changed");
          const library = (await this.db.query.libraries.findFirst({
            where: eq(schema.libraries.id, item.targetLibraryId!),
          }))!;
          const staging = this.files
            .getStorageService()
            .getAdapter(await this.stagingStorageId(item, library));
          if (staging.kind !== "managed")
            throw new Error("Managed transport staging required");
          const extracted = await new IngestArchiveService(
            this.db,
            this.config,
          ).extract(
            id,
            await source.resolve(item.sourcePath),
            staging,
            await this.stagingStorageId(item, library),
            entries,
            false,
          );
          const plan = await new IngestionTransportService(this.db).prepare(
            id,
            extracted.artifactDirectory,
            staging,
            libraryFormatModule(library)!,
            this.capabilities,
          );
          return {
            title: item.originalFilename,
            authors: [],
            subjects: [],
            provenance: "transport." + values.validation!.extension,
            ...plan,
          };
        }
        if (values.validation!.format === "companion") {
          const group = await groupBinding(this.db.$client, id);
          const result = await this.capabilities.execute(
            {
              module: group!.module,
              format: "companion",
              operation: "associated-metadata",
              primary: "feylore.companion.metadata",
              before: [],
              after: [],
            },
            { title: group!.title, metadata: values.validation!.metadata },
            signal,
          );
          return {
            ...(result.at(-1)!.value as Record<string, unknown>),
            artifactIds: [],
          };
        }
        if (values.validation!.format === "fb2") {
          const result = await this.capabilities.execute(
            {
              module: "books",
              format: "fb2",
              operation: "fb2-metadata",
              primary: "feylore.books.fb2",
              before: [],
              after: [],
            },
            { file: await source.resolve(item.sourcePath) },
            signal,
          );
          return {
            ...(result.at(-1)!.value as Record<string, unknown>),
            artifactIds: [],
          };
        }
        if (
          values.validation!.module === "audiobooks" ||
          values.validation!.module === "music" ||
          values.validation!.module === "podcasts"
        ) {
          const module = String(values.validation!.module);
          const result = await this.capabilities.execute(
            {
              module,
              format: "audio",
              operation: "audio-metadata",
              primary:
                module === "music"
                  ? "feylore.music.tags"
                  : module === "podcasts"
                    ? "feylore.podcast.tags"
                    : "feylore.audio.tags",
              before: [],
              after: [],
            },
            {
              file: await source.resolve(item.sourcePath),
              filename: item.originalFilename,
            },
            signal,
          );
          const metadata = result.at(-1)!.value as Record<string, unknown>,
            artwork = metadata.artwork as EmbeddedArtwork;
          if (artwork?.outcome === "completed") {
            const library = (await this.db.query.libraries.findFirst({
              where: eq(schema.libraries.id, item.targetLibraryId!),
            }))!;
            const staging = this.files
              .getStorageService()
              .getAdapter(await this.stagingStorageId(item, library));
            if (staging.kind !== "managed")
              throw new ForbiddenError("Managed artwork staging required");
            const extracted = await new IngestArchiveService(
              this.db,
              this.config,
            ).extract(
              id,
              await source.resolve(item.sourcePath),
              staging,
              await this.stagingStorageId(item, library),
              [artwork.entry],
              false,
            );
            const artifact = (
              await this.db.$client.query(
                "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND relative_path=$2 AND lifecycle='verified'",
                [id, extracted.artifactDirectory + "/" + artwork.entry.name],
              )
            ).rows[0];
            if (!artifact) throw new Error("Embedded artwork artifact missing");
            return {
              ...metadata,
              artwork: { ...artwork, artifactId: artifact.id },
              artifactIds: [artifact.id],
            };
          }
          return { ...metadata, artifactIds: [] };
        }
        if (values.validation!.format !== "epub") {
          const entries = values.validation!.entries as
            ArchiveEntry[] | undefined;
          if (["cbr", "cb7"].includes(String(values.validation!.format))) {
            const live = await inspectArchive(
              await source.resolve(item.sourcePath),
              this.config,
              {
                format: values.validation!.format === "cbr" ? "rar" : "7z",
                signal,
              },
            );
            if (checkpointKey(live) !== checkpointKey(entries))
              throw new ArchiveSafetyError("Comic archive inspection changed");
          }
          if (values.validation!.entries)
            await verifyArchiveEntries(
              await source.resolve(item.sourcePath),
              values.validation!.entries as ArchiveEntry[],
              signal,
            );
          const comicInfo = entries?.find((e) =>
            /^ComicInfo\.xml$/i.test(e.name),
          );
          const results = await this.capabilities.execute(
            {
              module: String(values.validation!.module),
              format:
                values.validation!.format === "companion"
                  ? "audio"
                  : String(values.validation!.format),
              operation: "publication-metadata",
              before: [],
              primary: comicInfo
                ? "feylore.comics.comicinfo"
                : "feylore.publication.filename",
              after: [],
            },
            {
              filename: item.originalFilename,
              ...(comicInfo
                ? {
                    xml: await readArchiveEntry(
                      await source.resolve(item.sourcePath),
                      comicInfo,
                      8 * 1024 * 1024,
                      signal,
                    ),
                  }
                : {}),
            },
            signal,
          );
          return {
            ...(results.at(-1)!.value as Record<string, unknown>),
            artifactIds: [],
          };
        }
        const library = await this.db.query.libraries.findFirst({
          where: eq(schema.libraries.id, item.targetLibraryId!),
        });
        if (!library?.storageLocationId)
          throw new Error("Extraction staging required");
        const staging = this.files
          .getStorageService()
          .getAdapter(await this.stagingStorageId(item, library));
        if (staging.kind !== "managed")
          throw new Error("Managed extraction staging required");
        const { xml: opfXml, directory: opfDir } =
          await new IngestArchiveService(this.db, this.config).extract(
            id,
            await source.resolve(item.sourcePath),
            staging,
            await this.stagingStorageId(item, library),
            values.validation!.entries as ArchiveEntry[],
          );
        const results = await this.capabilities.execute(
          {
            module: "books",
            format: "epub",
            operation: "opf-metadata",
            before: [],
            primary: "feylore.epub.opf",
            after: [],
          },
          { xml: opfXml, directory: opfDir },
          signal,
        );
        const artifacts = (
          await this.db.$client.query(
            "SELECT id FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'extract:%' AND lifecycle <> 'retired'",
            [id],
          )
        ).rows.map((row) => row.id);
        return {
          ...(results.at(-1)!.value as Record<string, unknown>),
          artifactIds: artifacts,
        };
      }
      case "identification": {
        if (item.identityResolution) {
          const workType =
            values.validation!.workType === "audiobook" ||
            values.validation!.module === "audiobooks"
              ? "audiobook"
              : "book";
          if (workType !== item.identityResolution.workType)
            throw new IdentityReviewError(
              "Confirmed identity no longer matches the source domain",
            );
          // The reviewer confirms only the Work relationship. Publication still
          // creates the source's own Expression, Manifestation and Representation.
          return {
            decision: "edition",
            workType: item.identityResolution.workType,
            workId: item.identityResolution.workId,
            confirmedByUserId: item.identityResolution.confirmedByUserId,
            confirmedAt: item.identityResolution.confirmedAt,
          };
        }
        if (
          item.policySnapshot?.convertedFrom ||
          item.policySnapshot?.enhancedFrom
        )
          return new IngestionConversionService(
            this.db,
            this.capabilities,
            this.config,
          ).matchDerivative(id, observed.checksum);
        if (item.policySnapshot?.storageMode === "reference") {
          const match = await this.matchReference(id, source);
          if (match) return { ...match, equivalence: "source-observation" };
        }
        const group = await groupBinding(this.db.$client, id);
        if (
          values.validation!.format === "audio" &&
          values.validation!.module === "podcasts"
        ) {
          const match = await matchLocalPodcast(
            this.db.$client,
            item.submittedByUserId,
            values.extraction!,
            observed.checksum,
            item.policySnapshot!.processing as object,
            group,
          );
          return { ...match };
        }
        if (values.validation!.format === "video") {
          const match = await matchVideoIdentity(
            this.db.$client,
            item.submittedByUserId,
            values.validation!.module as "movies" | "tv",
            videoEvidence(values.extraction!, group),
            observed.checksum,
            item.policySnapshot!.processing as object,
            group,
          );
          await this.assertGroupReuse(group, match);
          return { ...match };
        }
        if (group && !group.work_id && group.role !== "content") {
          const primary = (
            await this.db.$client.query(
              "SELECT i.source_checksum FROM ingestion_group_members gm JOIN ingest_items i ON i.id=gm.item_id WHERE gm.group_id=$1 AND gm.role='content' ORDER BY gm.position LIMIT 1",
              [group.id],
            )
          ).rows[0];
          const candidates = (
            await this.db.$client.query(
              `SELECT DISTINCT e.work_id,e.id expression_id,m.id manifestation_id,r.id representation_id FROM library_memberships lm JOIN creative_work_expressions e ON e.work_id=lm.target_id AND e.work_type=lm.target_type JOIN creative_work_manifestations m ON m.expression_id=e.id JOIN representations r ON r.manifestation_id=m.id JOIN representation_files rf ON rf.representation_id=r.id AND rf.role='content' JOIN files f ON f.id=rf.file_id WHERE lm.user_id=$1 AND e.work_type=$2 AND f.checksum=$3 LIMIT 101`,
              [
                item.submittedByUserId,
                groupWorkType(group),
                primary?.source_checksum,
              ],
            )
          ).rows;
          if (
            candidates.length &&
            new Set(candidates.map((r) => r.work_id)).size === 1
          ) {
            const ref = candidates[0],
              matched: IdentityMatch = {
                decision: "exact",
                workType: groupWorkType(group),
                workId: ref.work_id,
                expressionId: ref.expression_id,
                manifestationId: ref.manifestation_id,
                representationId: ref.representation_id,
              };
            await this.assertGroupReuse(group, matched);
            const duplicate = (
              await this.db.$client.query(
                `SELECT f.id,r.id representation_id FROM files f JOIN representation_files rf ON rf.file_id=f.id JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 AND e.work_type=$2 AND rf.role=$3 AND f.checksum=$4 LIMIT 1`,
                [ref.work_id, matched.workType, group.role, observed.checksum],
              )
            ).rows[0];
            const policy = item.policySnapshot!.processing as {
              identityHashing?: string;
              duplicateHandling?: string;
            };
            if (
              duplicate &&
              policy.identityHashing !== "disabled" &&
              policy.duplicateHandling === "review"
            )
              throw new IdentityReviewError(
                "Duplicate companion requires review",
              );
            return {
              ...matched,
              decision:
                duplicate &&
                policy.identityHashing !== "disabled" &&
                policy.duplicateHandling !== "keep"
                  ? "exact"
                  : "edition",
              fileId: duplicate?.id,
              representationId:
                duplicate?.representation_id ?? matched.representationId,
            };
          }
          return {
            decision: "new",
            workType: groupWorkType(group),
          };
        }
        if (group?.work_id) {
          const policy = item.policySnapshot!.processing as {
            identityHashing?: string;
            duplicateHandling?: string;
          };
          const duplicate = (
            await this.db.$client.query(
              `SELECT f.id file_id,f.storage_location_id,f.relative_path,r.id representation_id FROM files f JOIN representation_files rf ON rf.file_id=f.id JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 AND e.work_type=$2 AND rf.role=$3 AND f.checksum=$4 ORDER BY f.id LIMIT 1`,
              [
                group.work_id,
                groupWorkType(group),
                group.role,
                policy.identityHashing === "disabled"
                  ? null
                  : observed.checksum,
              ],
            )
          ).rows[0];
          if (duplicate && policy.duplicateHandling === "review")
            throw new IdentityReviewError("Duplicate requires review");
          return {
            decision:
              duplicate && policy.duplicateHandling !== "keep"
                ? "exact"
                : "edition",
            workType: groupWorkType(group),
            workId: group.work_id,
            expressionId: group.expression_id,
            manifestationId: group.manifestation_id,
            ...(duplicate
              ? {
                  fileId: duplicate.file_id,
                  storageId: duplicate.storage_location_id,
                  relativePath: duplicate.relative_path,
                  representationId: duplicate.representation_id,
                }
              : {}),
          };
        }
        if (values.validation!.module === "music") {
          const matched = await matchMusicIdentity(
            this.db,
            item.submittedByUserId,
            {
              ...values.extraction,
              title:
                group?.title ??
                values.extraction!.album ??
                values.extraction!.title,
              authors: group?.definition.artists.length
                ? group.definition.artists
                : values.extraction!.authors,
            },
            observed.checksum,
            item.policySnapshot!.processing as object,
          );
          await this.assertGroupReuse(group, matched);
          return { ...matched };
        }
        const matched = await matchIdentity(
          this.db,
          item.submittedByUserId,
          {
            ...values.extraction,
            ...(group && !sourceBibliographicTitle(group)
              ? { title: group.title }
              : {}),
          } as unknown as IdentityEvidence,
          observed.checksum,
          item.policySnapshot!.processing as object,
          values.validation!.workType === "audiobook" ? "audiobook" : "book",
        );
        await this.assertGroupReuse(group, matched);
        return { ...matched };
      }
      case "metadata": {
        const group = await groupBinding(this.db.$client, id);
        const embedded: Record<string, unknown> = {
          ...(values.validation!.module === "podcasts"
            ? podcastEvidence(values.extraction!, group)
            : values.extraction),
          ...(group?.definition.podcast
            ? {
                declarationGroupId: group.id,
                declaredFields: Object.keys(group.definition.podcast),
              }
            : {}),
          ...(group?.definition.ttrpg ? { ttrpg: group.definition.ttrpg } : {}),
        };
        // Embedded-only policy remains network-free. Stage checkpoints own this evidence
        // until publication; no canonical subject exists at this boundary.
        const payload =
          values.validation!.format === "epub"
            ? { ...embedded, ...opfToPayload(embedded) }
            : { ...embedded, genres: embedded.genres ?? embedded.subjects };
        if (
          item.policySnapshot?.enrichment &&
          this.metadata.enrichment &&
          values.validation!.format !== "companion"
        ) {
          const result = await this.metadata.enrichment.resolve(
            item.policySnapshot
              .enrichment as import("../../../shared/metadata-enrichment.js").EffectiveEnrichmentPolicy,
            payload,
            undefined,
            [],
            item.submittedByUserId,
          );
          if (result.missingIdentity.length)
            throw new IdentityReviewError(
              "Required metadata identity is incomplete",
            );
          return {
            ...embedded,
            ...result.values,
            enrichment: result,
            reconciliation: {
              version: 2,
              provenance: result.reconciliation.provenance,
              fields: result.reconciliation.evidence,
            },
          };
        }
        const reconciled = await this.metadata.reconcileFields({
          fieldPolicies: new Map(
            CANONICAL_FIELD_IDS.map((field) => [field, ["embedded.media"]]),
          ),
          sourcePayloads: new Map([["embedded.media", payload]]),
          overriddenFields: new Set(),
          matchingRules: metadataMatchingRulesSchema.parse({}),
        });
        return {
          ...embedded,
          ...reconciled.values,
          ...(embedded.subjects
            ? { subjects: reconciled.values.genres ?? embedded.subjects }
            : {}),
          reconciliation: {
            version: 1,
            provenance: reconciled.provenance,
            fields: reconciled.evidence,
          },
        };
      }
      case "conversion": {
        const conversion = conversionPolicySchema.parse(
          (item.policySnapshot!.processing as { conversion: unknown })
            .conversion,
        );
        if (!conversion.enabled || item.policySnapshot?.convertedFrom)
          return { outcome: "skipped", reason: "policy_disabled" };
        if (
          !["epub", "mobi", "azw", "azw3", "fb2"].includes(
            String(values.validation?.format),
          )
        )
          return { outcome: "skipped", reason: "format_not_applicable" };
        if (
          item.policySnapshot?.storageMode === "reference" &&
          !conversion.allowExternalDerivatives
        )
          return { outcome: "skipped", reason: "external_conversion_disabled" };
        const library = (await this.db.query.libraries.findFirst({
          where: eq(schema.libraries.id, item.targetLibraryId!),
        }))!;
        let storageId: string;
        try {
          storageId = await this.stagingStorageId(item, library);
        } catch (error) {
          if (conversion.failurePolicy === "review") throw error;
          return {
            outcome: "fallback",
            reason: "authorized_derivative_storage_required",
          };
        }
        return new IngestionConversionService(
          this.db,
          this.capabilities,
          this.config,
        ).stage(
          id,
          String(values.validation!.format),
          source,
          this.files.getStorageService().getAdapter(storageId),
          storageId,
          observed,
        );
      }
      case "enhancement": {
        if (!item.policySnapshot?.enhancement)
          return { reason: "policy_disabled" };
        if (values.validation?.format !== "epub")
          return { reason: "format_not_applicable" };
        const settings = (
          item.policySnapshot.processing as {
            readAlong?: { ctc?: { mode?: string } };
          }
        )?.readAlong?.ctc;
        const available = this.capabilities
          .list()
          .filter((c) => c.available)
          .map((c) => c.id);
        const canDefer =
          available.includes("feylore.storyteller.ctc") &&
          available.includes("feylore.storyteller.emit-" + settings?.mode);
        return {
          outcome: canDefer ? "skipped" : "fallback",
          reason: canDefer
            ? "deferred_until_publication"
            : "capability_unavailable",
        };
      }
      case "organization": {
        if (values.identification?.decision === "exact")
          return { ...values.identification };
        if (item.policySnapshot?.storageMode === "reference") {
          const artifactId = await state.artifact(id, {
            key: "external-source",
            owner: "external",
            lifecycle: "verified",
            storageId: item.sourceStorageLocationId,
            relativePath: item.sourcePath,
            size: observed.size,
            checksum: observed.checksum || undefined,
            evidence: {
              algorithm: source.hashEnabled ? "sha256" : "source-observation",
              ...(await this.sourceEvidence(source, item.sourcePath)),
            },
          });
          await state.reserveTransfer(
            id,
            artifactId,
            item.sourceStorageLocationId,
            item.sourcePath,
            item.sourcePath,
          );
          return {
            relativePath: item.sourcePath,
            storageId: item.sourceStorageLocationId,
            mode: "reference",
          };
        }
        // Canonical identity can become known while a member's lease expires.
        // Its verified transfer reservation remains authoritative for the same
        // source/policy fingerprint, even when naming would now add an edition suffix.
        const reserved = (await state.recover(id)).transfer;
        if (reserved)
          return {
            relativePath: reserved.destination_path,
            storageId: reserved.destination_storage_id,
          };
        const processing = item.policySnapshot!.processing as {
          pathTemplate: string;
          titleTemplate: string;
          fileOperations: {
            renameFiles: boolean;
            organizeIntoLibrary?: boolean;
          };
        };
        const results = await this.capabilities.execute(
          {
            module: String(values.validation!.module ?? "books"),
            format: String(values.validation!.format),
            operation: "destination-name",
            before: [],
            primary: "feylore.naming.templates",
            after: [],
          },
          {
            pathTemplate:
              processing.fileOperations.organizeIntoLibrary === false
                ? ""
                : processing.pathTemplate,
            titleTemplate: processing.titleTemplate,
            metadata: values.metadata,
            moduleId: String(values.validation!.module ?? "books"),
            extension: String(
              values.validation!.extension ?? values.validation!.format,
            ),
            renameFiles:
              processing.fileOperations.organizeIntoLibrary !== false &&
              processing.fileOperations.renameFiles,
            originalFilename: item.originalFilename,
          },
          signal,
        );
        let path = (results.at(-1)!.value as { relativePath: string })
          .relativePath;
        const extension = String(
          values.validation!.extension ?? values.validation!.format,
        );
        const suffix = (value: string, key: string) =>
          value.slice(0, -extension.length - 1) + `--${key}.${extension}`;
        if (values.identification?.decision === "edition")
          path = suffix(path, id);
        else if (values.identification?.isbn)
          path = suffix(path, String(values.identification.isbn));
        path = normalizeRelativePath(path);
        if (INGEST_STAGING_DIRECTORIES.has(path.split("/")[0]!.toLowerCase()))
          throw new Error("Destination uses reserved staging namespace");
        const library = await this.db.query.libraries.findFirst({
          where: eq(schema.libraries.id, item.targetLibraryId!),
        });
        if (!library?.storageLocationId)
          throw new Error("Destination library required");
        const destination = this.files
          .getStorageService()
          .getAdapter(
            String(
              item.policySnapshot?.destinationStorageId ??
                library.storageLocationId,
            ),
          );
        if (destination.kind !== "managed")
          throw new Error("Managed destination required");
        destination.assertWritable();
        const artifactId = await state.artifact(id, {
          key: observed.checksum,
          owner: "source",
          lifecycle: "verified",
          storageId: item.sourceStorageLocationId,
          relativePath: item.sourcePath,
          ...observed,
          evidence: { algorithm: "sha256" },
        });
        const existingTransfer = (await state.recover(id)).transfer;
        if (!existingTransfer && (await destination.exists(path)))
          path = suffix(path, id);
        try {
          await state.reserveTransfer(
            id,
            artifactId,
            String(
              item.policySnapshot?.destinationStorageId ??
                library.storageLocationId,
            ),
            path,
            `.ingest/${id}.${extension}`,
          );
        } catch (error) {
          if (
            existingTransfer ||
            !(error instanceof Error) ||
            error.message !== "Transfer reservation conflict"
          )
            throw error;
          path = suffix(path, id);
          await state.reserveTransfer(
            id,
            artifactId,
            String(
              item.policySnapshot?.destinationStorageId ??
                library.storageLocationId,
            ),
            path,
            `.ingest/${id}.${extension}`,
          );
        }
        return {
          relativePath: path,
          storageId:
            item.policySnapshot?.destinationStorageId ??
            library.storageLocationId,
        };
      }
      case "storage": {
        if (values.identification?.decision === "exact")
          return {
            ...values.identification,
            ...(item.policySnapshot?.storageMode === "reference"
              ? {
                  sourceEvidence: await this.sourceEvidence(
                    source,
                    item.sourcePath,
                  ),
                }
              : {}),
          };
        if (item.policySnapshot?.storageMode === "reference") {
          await this.withTransfer(
            id,
            async (client, transfer, _source, destination) => {
              const live = await this.sourceEvidence(
                destination,
                transfer.destination_path,
              );
              const artifact = (
                await client.query(
                  "SELECT evidence FROM ingestion_artifacts WHERE id=(SELECT source_artifact_id FROM ingestion_transfer_intents WHERE item_id=$1)",
                  [id],
                )
              ).rows[0];
              if (
                checkpointKey(live) !==
                checkpointKey({
                  identity: artifact.evidence.identity,
                  size: artifact.evidence.size,
                  mtimeMs: artifact.evidence.mtimeMs,
                  ctimeMs: artifact.evidence.ctimeMs,
                })
              )
                throw new IdentityReviewError(
                  "External source observation changed",
                );
              await new IngestFileLifecycle().verifySource(
                destination,
                transfer.destination_path,
                observed.size,
                observed.checksum,
              );
              await client.query(
                "UPDATE ingestion_transfer_intents SET state='finalized',evidence=$2 WHERE item_id=$1",
                [
                  id,
                  {
                    ...observed,
                    checksum: observed.checksum || null,
                    mode: "reference",
                    temporaryIdentity: live.identity,
                    sourceIdentity: live.identity,
                    sourceObservation: {
                      mtimeMs: live.mtimeMs,
                      ctimeMs: live.ctimeMs,
                    },
                  },
                ],
              );
            },
          );
          const transfer = (await state.recover(id)).transfer;
          await state.publicationIntent(id, transfer.source_artifact_id);
          return {
            ...values.organization,
            ...observed,
            sourceEvidence: await this.sourceEvidence(source, item.sourcePath),
          };
        }
        // Commit the chosen path before creating a file. If creation is interrupted
        // before its inode checkpoint, keep the unconfirmed file for review.
        await this.withTransfer(
          id,
          async (client, transfer, liveSource, destination) => {
            if (
              transfer.state !== "reserved" ||
              transfer.evidence.temporaryIdentity
            )
              return;
            const reservation = (
              await client.query(
                "SELECT 1 FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key=$2",
                [id, "reservation:" + transfer.temporary_path],
              )
            ).rowCount;
            if (
              reservation &&
              !(await destination.exists(transfer.temporary_path))
            )
              return;
            if (reservation)
              await client.query(
                "UPDATE ingestion_artifacts SET lifecycle='retained' WHERE item_id=$1 AND artifact_key=$2",
                [id, "reservation:" + transfer.temporary_path],
              );
            const temporaryPath = `.ingest/${id}-${randomUUID()}.${values.validation!.extension ?? values.validation!.format}`;
            const stat = await liveSource.stat(item.sourcePath);
            await client.query(
              "INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,evidence) VALUES($1,$2,$3,'temporary','prepared',$4,$5,$6)",
              [
                randomUUID(),
                id,
                "reservation:" + temporaryPath,
                transfer.destination_storage_id,
                temporaryPath,
                { creation: "reserved" },
              ],
            );
            await client.query(
              "UPDATE ingestion_transfer_intents SET temporary_path=$2,evidence=$3 WHERE item_id=$1",
              [
                id,
                temporaryPath,
                {
                  ...observed,
                  sourceIdentity: await this.identity(
                    liveSource,
                    item.sourcePath,
                  ),
                  sourceObservation: {
                    mtimeMs: stat.mtimeMs,
                    ctimeMs: stat.ctimeMs,
                  },
                },
              ],
            );
          },
        );
        await this.withTransfer(
          id,
          async (client, transfer, liveSource, destination) => {
            if (transfer.state !== "reserved") return;
            const evidence = transfer.evidence;
            const temporaryPath = transfer.temporary_path;
            if (evidence.temporaryIdentity) {
              const identity = await this.identity(destination, temporaryPath);
              if (!this.sameIdentity(identity, evidence.temporaryIdentity))
                throw new Error("Temporary ownership changed");
            } else {
              if (await destination.exists(temporaryPath))
                throw new Error(
                  "Unconfirmed temporary artifact requires review",
                );
              const full = await destination.resolve(temporaryPath);
              // The parent path is resolved again after creation to enforce containment.
              const path = await import("node:path");
              await fs.mkdir(path.dirname(full), { recursive: true });
              if (
                item.policySnapshot?.processing &&
                (
                  item.policySnapshot
                    .processing as import("../../../shared/processing-policy.js").ModuleProcessingPolicy
                ).storage?.operation === "hardlink"
              )
                await destination.linkFrom(
                  liveSource,
                  item.sourcePath,
                  temporaryPath,
                );
              else {
                const handle = await fs.open(
                  await destination.resolve(temporaryPath),
                  "wx",
                );
                await handle.close();
              }
            }
            const sourceIdentity =
              evidence.sourceIdentity ??
              (await this.identity(liveSource, item.sourcePath));
            const stat = evidence.sourceObservation
              ? undefined
              : await liveSource.stat(item.sourcePath);
            const sourceObservation = evidence.sourceObservation ?? {
              mtimeMs: stat!.mtimeMs,
              ctimeMs: stat!.ctimeMs,
            };
            await client.query(
              `INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,evidence)
            VALUES($1,$2,'transfer-temporary','temporary','prepared',$3,$4,$5)
            ON CONFLICT(item_id,artifact_key) DO NOTHING`,
              [
                randomUUID(),
                id,
                transfer.destination_storage_id,
                temporaryPath,
                { identity: await this.identity(destination, temporaryPath) },
              ],
            );
            await client.query(
              "UPDATE ingestion_transfer_intents SET temporary_path=$2,evidence=$3 WHERE item_id=$1",
              [
                id,
                temporaryPath,
                {
                  ...observed,
                  mode:
                    (
                      item.policySnapshot
                        ?.processing as import("../../../shared/processing-policy.js").ModuleProcessingPolicy
                    )?.storage?.operation === "hardlink"
                      ? "hardlink"
                      : undefined,
                  sourceIdentity,
                  sourceObservation,
                  temporaryIdentity: await this.identity(
                    destination,
                    temporaryPath,
                  ),
                },
              ],
            );
          },
        );
        await this.withTransfer(
          id,
          async (client, transfer, liveSource, destination) => {
            const lifecycle = new IngestFileLifecycle();
            const evidence = transfer.evidence;
            if (transfer.state === "reserved") {
              if (
                !this.sameIdentity(
                  await this.identity(destination, transfer.temporary_path),
                  evidence.temporaryIdentity,
                )
              )
                throw new Error("Temporary ownership changed");
              let complete = false;
              try {
                await lifecycle.verifySource(
                  destination,
                  transfer.temporary_path,
                  observed.size,
                  observed.checksum,
                );
                complete = true;
              } catch {
                /* A known owned partial file is overwritten from the retained source. */
              }
              if (!complete) {
                await lifecycle.verifySource(
                  liveSource,
                  item.sourcePath,
                  observed.size,
                  observed.checksum,
                );
                const output = await fs.open(
                  await destination.resolve(transfer.temporary_path),
                  "r+",
                );
                try {
                  await output.truncate(0);
                  for await (const chunk of createReadStream(
                    await liveSource.resolve(item.sourcePath),
                  )) {
                    signal.throwIfAborted();
                    await output.writeFile(chunk);
                  }
                  await output.sync();
                } finally {
                  await output.close();
                }
                await lifecycle.verifySource(
                  liveSource,
                  item.sourcePath,
                  observed.size,
                  observed.checksum,
                );
                await lifecycle.verifySource(
                  destination,
                  transfer.temporary_path,
                  observed.size,
                  observed.checksum,
                );
              }
              await client.query(
                "UPDATE ingestion_transfer_intents SET state='verified' WHERE item_id=$1",
                [id],
              );
              transfer.state = "verified";
            }
            if (transfer.state === "prepared") {
              await lifecycle.verifySource(
                destination,
                transfer.temporary_path,
                observed.size,
                observed.checksum,
              );
              await client.query(
                "UPDATE ingestion_transfer_intents SET state='verified' WHERE item_id=$1",
                [id],
              );
              transfer.state = "verified";
            }
            if (transfer.state === "verified") {
              // An owned exclusive destination may contain an interrupted copy.
              // Its creation checkpoint commits before any bytes are written.
              if (evidence.finalIdentity) return;
              const handle = await fs.open(
                await destination.resolve(transfer.temporary_path),
                "r+",
              );
              try {
                await handle.sync();
              } finally {
                await handle.close();
              }
              await client.query(
                "UPDATE ingestion_artifacts SET lifecycle='verified',checksum=$2,size=$3 WHERE item_id=$1 AND artifact_key='transfer-temporary'",
                [id, observed.checksum, observed.size],
              );
              const temporaryIdentity = await this.identity(
                destination,
                transfer.temporary_path,
              );
              if (
                !this.sameIdentity(
                  temporaryIdentity,
                  evidence.temporaryIdentity,
                )
              )
                throw new Error("Temporary ownership changed");
              if (await destination.exists(transfer.destination_path)) {
                if (
                  !this.sameIdentity(
                    await this.identity(destination, transfer.destination_path),
                    temporaryIdentity,
                  )
                )
                  throw new Error("Destination collision");
              } else {
                try {
                  await destination.finalizeOwnedCopy(
                    transfer.temporary_path,
                    transfer.destination_path,
                  );
                } catch (error) {
                  if (
                    !["ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EXDEV"].includes(
                      (error as NodeJS.ErrnoException).code ?? "",
                    )
                  )
                    throw error;
                  // Node has no portable atomic rename-no-replace primitive.
                  // Reserve with exclusive creation instead; partial bytes never
                  // become a registered File. Keep the verified temporary copy.
                  const handle = await fs.open(
                    await destination.resolve(transfer.destination_path),
                    "wx",
                  );
                  try {
                    await handle.sync();
                  } finally {
                    await handle.close();
                  }
                  await client.query(
                    "UPDATE ingestion_transfer_intents SET evidence=evidence || $2::jsonb WHERE item_id=$1",
                    [
                      id,
                      {
                        finalIdentity: await this.identity(
                          destination,
                          transfer.destination_path,
                        ),
                        finalization: "exclusive-copy",
                      },
                    ],
                  );
                  return;
                }
              }
              await lifecycle.verifySource(
                destination,
                transfer.destination_path,
                observed.size,
                observed.checksum,
              );
              await client.query(
                "UPDATE ingestion_transfer_intents SET state='finalized' WHERE item_id=$1",
                [id],
              );
            }
            await lifecycle.verifySource(
              destination,
              transfer.destination_path,
              observed.size,
              observed.checksum,
            );
          },
        );
        await this.withTransfer(
          id,
          async (client, transfer, _source, destination) => {
            if (
              transfer.state !== "verified" ||
              !transfer.evidence.finalIdentity
            )
              return;
            const evidence = transfer.evidence;
            if (
              !this.sameIdentity(
                await this.identity(destination, transfer.temporary_path),
                evidence.temporaryIdentity,
              )
            )
              throw new Error("Temporary ownership changed");
            await new IngestFileLifecycle().verifySource(
              destination,
              transfer.temporary_path,
              evidence.size,
              evidence.checksum,
            );
            if (
              !this.sameIdentity(
                await this.identity(destination, transfer.destination_path),
                evidence.finalIdentity!,
              )
            )
              throw new Error("Destination collision");
            let complete = false;
            try {
              await new IngestFileLifecycle().verifySource(
                destination,
                transfer.destination_path,
                evidence.size,
                evidence.checksum,
              );
              complete = true;
            } catch {
              /* Retry only the destination whose identity was committed. */
            }
            if (!complete)
              await destination.finalizeOwnedCopy(
                transfer.temporary_path,
                transfer.destination_path,
                evidence.finalIdentity,
                signal,
              );
            await new IngestFileLifecycle().verifySource(
              destination,
              transfer.destination_path,
              evidence.size,
              evidence.checksum,
            );
            await client.query(
              "UPDATE ingestion_transfer_intents SET state='finalized' WHERE item_id=$1",
              [id],
            );
          },
        );
        const current = (await state.recover(id)).transfer;
        const artifactId = await state.artifact(id, {
          key: "destination",
          owner: "managed",
          lifecycle: "verified",
          storageId: current.destination_storage_id,
          relativePath: current.destination_path,
          ...observed,
          evidence: { algorithm: "sha256" },
        });
        await state.publicationIntent(id, artifactId);
        return { artifactId, ...values.organization, ...observed };
      }
      case "publication": {
        if (values.validation!.format === "transport") {
          const previous = (
            await this.db.$client.query(
              "SELECT checkpoint FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='storage' AND outcome='skipped' ORDER BY started_at DESC LIMIT 1",
              [id],
            )
          ).rows[0].checkpoint;
          return new IngestionTransportService(this.db).publish(
            id,
            values.extraction as unknown as Parameters<
              IngestionTransportService["publish"]
            >[1],
            {
              fingerprint: previous.fingerprint,
              inputHash: checkpointKey({
                inputHash: previous.inputHash,
                result: previous.result,
              }),
            },
          );
        }
        const group = await groupBinding(this.db.$client, id);
        if (group?.definition.publication === "coordinated")
          return this.publishCoordinated(group, id, values);

        if (item.policySnapshot?.authorization) await this.authorizeItem(id);
        if (values.identification?.decision === "exact")
          return this.publishDuplicate(
            id,
            values.identification as unknown as IdentityMatch,
            observed,
          );
        const stored = values.storage!;
        const destination = this.files
          .getStorageService()
          .getAdapter(String(stored.storageId));
        if (
          destination.kind !== "managed" &&
          item.policySnapshot?.storageMode !== "reference"
        )
          throw new Error("Destination permission changed");
        await new IngestFileLifecycle().verifySource(
          destination,
          String(stored.relativePath),
          observed.size,
          observed.checksum,
        );
        return this.publish(id, values);
      }
    }
  }

  private async publishCoordinated(
    group: GroupBinding,
    currentId: string,
    currentValues: Record<string, Record<string, unknown>>,
  ) {
    const rows = (
      await this.db.$client.query(
        `SELECT i.*,gm.role,gm.member_key,gm.position,
      (SELECT a.checkpoint FROM ingestion_stage_attempts a WHERE a.item_id=i.id AND a.stage='storage' AND a.outcome IN ('completed','skipped') ORDER BY a.started_at DESC LIMIT 1) storage_checkpoint
      FROM ingestion_group_members gm JOIN ingest_items i ON i.id=gm.item_id WHERE gm.group_id=$1 ORDER BY CASE WHEN gm.role='content' THEN 0 ELSE 1 END,gm.position LIMIT 129`,
        [group.id],
      )
    ).rows;
    const memberKey = (name: string) =>
      normalizeRelativePath(name).normalize("NFC").toLowerCase();
    if (rows.length > 128) throw new IdentityReviewError("Group member limit");
    if (
      group.definition.members.some(
        (m) =>
          m.required &&
          !rows.some(
            (r) => r.member_key === memberKey(m.name) && r.storage_checkpoint,
          ),
      )
    )
      return { waiting: true };
    const ready = rows.filter(
      (r) => r.storage_checkpoint && r.publication_state !== "published",
    );
    const execution = executionScope.getStore()!,
      client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      const live = (
        await client.query(
          "SELECT revision FROM ingestion_groups WHERE id=$1 FOR UPDATE",
          [group.id],
        )
      ).rows[0];
      if (live?.revision !== group.revision) {
        await client.query("ROLLBACK");
        return { waiting: true };
      }
      const cohort = rows
        .filter((r) => r.role === "content")
        .map((r) => r.source_checksum)
        .sort();
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [
          "ingestion-cohort:" +
            group.owner_id +
            ":" +
            group.module +
            ":" +
            checkpointKey(cohort),
        ],
      );
      const results = new Map<string, Record<string, unknown>>();
      const prepared = new Map<
        string,
        Record<string, Record<string, unknown>>
      >();
      for (const row of ready) {
        if (
          row.submitted_by_user_id !== group.owner_id ||
          row.target_library_id !== group.library_id ||
          row.terminal_state
        )
          throw new IdentityReviewError(
            "Group member authorization or outcome changed",
          );
        const member = await groupBinding(client, row.id);
        if (member?.id !== group.id)
          throw new IdentityReviewError("Group membership changed");
        const attempts = (
          await client.query(
            `SELECT DISTINCT ON(stage) stage,checkpoint FROM ingestion_stage_attempts WHERE item_id=$1 AND outcome IN ('completed','skipped') ORDER BY stage,started_at DESC`,
            [row.id],
          )
        ).rows;
        const values = Object.fromEntries(
          attempts.map((a) => [a.stage, a.checkpoint.result]),
        ) as Record<string, Record<string, unknown>>;
        if (row.id === currentId) Object.assign(values, currentValues);
        const stored = values.storage!,
          observed = values.validation!;
        const fingerprint = createHash("sha256")
          .update(
            JSON.stringify({
              size: observed.size,
              checksum: observed.checksum,
              sourceObservation:
                row.policy_snapshot.storageMode === "reference"
                  ? checkpointKey(
                      stored.sourceEvidence ??
                        (await this.sourceEvidence(
                          this.files
                            .getStorageService()
                            .getAdapter(row.source_storage_location_id),
                          row.source_path,
                        )),
                    )
                  : undefined,
              policy: row.policy_snapshot,
              formatPolicyVersion: MEDIA_FORMAT_POLICY_VERSION,
              group: this.groupInput(member),
            }),
          )
          .digest("hex");
        if (fingerprint !== row.storage_checkpoint.fingerprint)
          throw new IdentityReviewError(
            "Coordinated member checkpoint inputs changed",
          );
        if (!stored) throw new Error("Group storage checkpoint missing");
        if (
          !group.work_id &&
          row.role === "content" &&
          !values.identification?.reference &&
          (!values.identification?.workId || !row.identity_resolution)
        ) {
          const evidence = {
            ...values.metadata,
            title: sourceBibliographicTitle(group)
              ? values.metadata!.title
              : group.title,
            album: group.module === "music" ? group.title : undefined,
            authors: group.definition.artists.length
              ? group.definition.artists
              : values.metadata!.authors,
          } as unknown as IdentityEvidence;
          const match =
            group.module === "podcasts"
              ? await matchLocalPodcast(
                  client,
                  group.owner_id,
                  values.metadata!,
                  String(observed.checksum),
                  row.policy_snapshot.processing,
                  group,
                )
              : group.module === "movies" || group.module === "tv"
                ? await matchVideoIdentity(
                    client,
                    group.owner_id,
                    group.module,
                    videoEvidence(values.metadata!, group),
                    String(observed.checksum),
                    row.policy_snapshot.processing,
                    group,
                  )
                : group.module === "music"
                  ? await matchMusicIdentity(
                      { $client: client },
                      group.owner_id,
                      evidence as unknown as Record<string, unknown>,
                      String(observed.checksum),
                      row.policy_snapshot.processing,
                    )
                  : await matchIdentity(
                      { $client: client },
                      group.owner_id,
                      evidence,
                      String(observed.checksum),
                      row.policy_snapshot.processing,
                      groupWorkType(group) === "book" ? "book" : "audiobook",
                    );
          await this.assertGroupReuse(group, match);
          values.identification = { ...match };
        }
        prepared.set(row.id, values);
      }
      const anchors = [
        ...new Map(
          [...prepared.values()]
            .filter((v) => v.identification!.workId)
            .map((v) => [String(v.identification!.workId), v.identification!]),
        ).values(),
      ];
      if (anchors.length > 1)
        throw new IdentityReviewError(
          "Conflicting coordinated group identities",
        );
      for (const row of ready) {
        const values = prepared.get(row.id)!,
          observed = values.validation!;
        if (
          !group.work_id &&
          row.role !== "content" &&
          anchors[0] &&
          !values.identification?.reference
        ) {
          const anchor = anchors[0],
            policy = row.policy_snapshot.processing;
          const duplicate = (
            await client.query(
              `SELECT f.id,r.id representation_id FROM files f JOIN representation_files rf ON rf.file_id=f.id AND rf.role=$3 JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 AND e.work_type=$2 AND f.checksum=$4 LIMIT 1`,
              [
                anchor.workId,
                anchor.workType ?? "audiobook",
                row.role,
                policy.identityHashing === "disabled"
                  ? null
                  : observed.checksum,
              ],
            )
          ).rows[0];
          if (duplicate && policy.duplicateHandling === "review")
            throw new IdentityReviewError(
              "Duplicate companion requires review",
            );
          values.identification = {
            ...anchor,
            decision:
              duplicate && policy.duplicateHandling !== "keep"
                ? "exact"
                : "edition",
            fileId: duplicate?.id,
            representationId:
              duplicate?.representation_id ?? anchor.representationId,
          };
        }
        const result =
          values.identification!.decision === "exact"
            ? await this.publishDuplicate(
                row.id,
                values.identification as unknown as IdentityMatch,
                {
                  size: Number(observed.size),
                  checksum: String(observed.checksum),
                },
                client,
              )
            : await this.publish(row.id, values, client);
        results.set(row.id, result);
        let attempt = (
          await client.query(
            "SELECT id FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='publication' AND execution_id=$2 AND outcome='running'",
            [row.id, execution.attemptId],
          )
        ).rows[0]?.id;
        if (!attempt) {
          attempt = randomUUID();
          await client.query(
            "INSERT INTO ingestion_stage_attempts(id,item_id,operation_key,stage,implementation,implementation_version,contract_version,configuration_version,run_id,execution_id) VALUES($1,$2,'publication','publication','feylore.core','1.0.0','1','1',$3,$4)",
            [attempt, row.id, execution.runId, execution.attemptId],
          );
        }
        const checkpoint = {
          fingerprint: row.storage_checkpoint.fingerprint,
          inputHash: checkpointKey({
            inputHash: row.storage_checkpoint.inputHash,
            result: row.storage_checkpoint.result,
          }),
          result,
        };
        await client.query(
          "UPDATE ingestion_stage_attempts SET outcome='completed',checkpoint=$2,reason=NULL,finished_at=now() WHERE id=$1 AND execution_id=$3 AND outcome='running'",
          [attempt, checkpoint, execution.attemptId],
        );
        await client.query(
          "UPDATE ingest_items SET status='completed',execution_state='settled',progress=100,file_lifecycle='destination_verified',completed_at=now() WHERE id=$1",
          [row.id],
        );
      }
      for (const row of ready) {
        await this.queueCleanup(client, row.id);
        await this.queueParentCleanup(client, row.id);
      }
      await client.query("COMMIT");
      return results.get(currentId) ?? { workId: group.work_id };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async assertGroupReuse(
    group: GroupBinding | undefined,
    matched: IdentityMatch,
  ) {
    if (
      group &&
      ["books", "comics", "podcasts", "ttrpg"].includes(group.module)
    )
      return;
    if (
      !group ||
      group.work_id ||
      !matched.workId ||
      matched.decision !== "exact"
    )
      return;
    const incoming = (
      await this.db.$client.query(
        "SELECT i.source_checksum FROM ingestion_group_members gm JOIN ingest_items i ON i.id=gm.item_id WHERE gm.group_id=$1 AND gm.role='content' ORDER BY gm.position",
        [group.id],
      )
    ).rows.map((r) => r.source_checksum);
    const known = (
      await this.db.$client.query(
        `SELECT DISTINCT f.id,f.checksum FROM files f JOIN representation_files rf ON rf.file_id=f.id AND rf.role='content' JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id WHERE e.work_id=$1 AND e.work_type=$2`,
        [matched.workId, groupWorkType(group)],
      )
    ).rows.map((r) => r.checksum);
    if (
      incoming.some((v) => !v) ||
      JSON.stringify(incoming.sort()) !== JSON.stringify(known.sort())
    )
      throw new IdentityReviewError(
        "Shared member bytes do not establish whole-group identity",
      );
  }
  private async finishGroup(
    client: pg.PoolClient,
    id: string,
    refs: {
      workId: string;
      expressionId: string;
      manifestationId: string;
      representationId: string;
    },
  ) {
    await this.queueParentCleanup(client, id);
    const group = await groupBinding(client, id);
    if (!group) return;
    if (group.work_id && group.work_id !== refs.workId)
      throw new IdentityReviewError("Conflicting group canonical identity");
    await client.query(
      `UPDATE ingestion_groups SET work_id=$2,expression_id=$3,manifestation_id=$4,representation_id=CASE WHEN module='music' THEN CASE WHEN $6<>'content' THEN $5 ELSE representation_id END ELSE coalesce(representation_id,$5) END,state=CASE WHEN EXISTS(SELECT 1 FROM ingestion_group_members gm JOIN ingest_items i ON i.id=gm.item_id WHERE gm.group_id=$1 AND i.publication_state<>'published') THEN 'publishing' ELSE 'published' END,updated_at=now() WHERE id=$1`,
      [
        group.id,
        refs.workId,
        refs.expressionId,
        refs.manifestationId,
        refs.representationId,
        group.role,
      ],
    );
  }
  private async queueParentCleanup(
    client: Pick<pg.Pool, "query"> | pg.PoolClient,
    id: string,
  ) {
    await client.query(
      `INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,payload)
      SELECT gen_random_uuid(),'ingest.cleanup',p.id::text,CASE WHEN child.policy_snapshot ? 'enhancedFrom' THEN 'enhanced-cleanup:'||child.id::text ELSE 'cleanup:'||p.id::text END,p.id,'library','bulk',jsonb_build_object('ingestItemId',p.id::text)
      FROM ingest_items p JOIN ingest_items child ON child.parent_item_id=p.id
      WHERE child.id=$1 AND p.status='completed' AND NOT EXISTS(SELECT 1 FROM ingest_items sibling WHERE sibling.parent_item_id=p.id AND (sibling.publication_state<>'published' OR sibling.status<>'completed')) ON CONFLICT DO NOTHING`,
      [id],
    );
  }
  private async queueCleanup(
    client: Pick<pg.Pool, "query"> | pg.PoolClient,
    id: string,
  ) {
    await client.query(
      `INSERT INTO activity_events(id,actor_user_id,type,subject_type,subject_id,visibility,payload)
      SELECT i.id,i.submitted_by_user_id,'library.published',i.work_type,i.work_id,'private',
        jsonb_build_object('batchId',i.batch_id,'ingestItemId',i.id,'libraryId',i.target_library_id)
      FROM ingest_items i WHERE i.id=$1 AND i.publication_state='published' AND i.submitted_by_user_id IS NOT NULL
        AND i.terminal_state IS DISTINCT FROM 'duplicate' ON CONFLICT(id) DO NOTHING`,
      [id],
    );
    await this.alignment.queueConfirmed(client, id);
    await new IngestionConversionService(
      this.db,
      this.capabilities,
      this.config,
    ).publishDerivative(client, id);
    await this.metadata.enrichment?.registerPublication(client, id);
    await client.query(
      `INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,payload)
      SELECT gen_random_uuid(),'ingest.cleanup',i.id::text,'cleanup:'||i.id::text,i.id,'library','bulk',jsonb_build_object('ingestItemId',i.id::text)
      FROM ingest_items i JOIN ingestion_publication_intents p ON p.item_id=i.id AND p.state='indexed'
      WHERE i.id=$1 AND NOT EXISTS(SELECT 1 FROM ingest_items c WHERE c.parent_item_id=i.id AND (c.publication_state<>'published' OR c.status<>'completed')) ON CONFLICT DO NOTHING`,
      [id],
    );
  }
  private groupInput(group: GroupBinding) {
    return {
      id: group.id,
      publication: group.definition.publication,
      module: group.module,
      title: group.title,
      artists: group.definition.artists,
      ...(group.definition.video ? { video: group.definition.video } : {}),
      ...(group.definition.podcast
        ? { podcast: group.definition.podcast }
        : {}),
      ...(group.definition.ttrpg ? { ttrpg: group.definition.ttrpg } : {}),
      ...(group.definition.inference
        ? { inference: group.definition.inference }
        : {}),
      role: group.role,
      position: group.position,
      disc: group.disc_number,
      track: group.track_number,
    };
  }

  private async authorizeItem(id: string) {
    const item = (await this.items.getById(id))!;
    if (
      (
        await this.db.$client.query(
          "SELECT 1 FROM storage_locations WHERE id=$1 AND NOT processing_enabled",
          [item.sourceStorageLocationId],
        )
      ).rowCount
    )
      throw new ForbiddenError("Mount processing is disabled");
    if (item.sourceKind === "derived") {
      const client = await this.db.$client.connect();
      try {
        await client.query("BEGIN");
        await lockIntakeAuthorization(client, id);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    } else if (
      item.policySnapshot?.authorization &&
      (item.policySnapshot.authorization as { rootId?: string }).rootId &&
      (item.policySnapshot.authorization as { rootId?: string }).rootId !==
        item.sourceIngestRootId
    )
      throw new ForbiddenError("Watched intake authorization revoked");
    const library = await authorizeIntake(
      this.db,
      item.submittedByUserId,
      item.targetLibraryId,
    );
    if (
      item.policySnapshot?.module &&
      library.contentType !==
        (["audiobooks", "podcasts"].includes(String(item.policySnapshot.module))
          ? "audiobook"
          : item.policySnapshot.module === "music"
            ? "music"
            : ["movies", "tv"].includes(String(item.policySnapshot.module))
              ? item.policySnapshot.module
              : "book")
    )
      throw new ForbiddenError("Destination module changed");
    if (
      item.policySnapshot?.eligibilityModule &&
      libraryFormatModule(library) !== item.policySnapshot.eligibilityModule
    )
      throw new ForbiddenError("Destination module changed");
    if (item.sourceIngestRootId) {
      const root = await this.db.query.ingestRoots.findFirst({
        where: eq(schema.ingestRoots.id, item.sourceIngestRootId),
      });
      if (
        !root?.enabled ||
        root.ownerUserId !== item.submittedByUserId ||
        root.defaultLibraryId !== library.id ||
        root.storageLocationId !== item.sourceStorageLocationId
      )
        throw new ForbiddenError("Watched intake authorization revoked");
    }
  }

  private async publishDuplicate(
    id: string,
    match: IdentityMatch,
    observed: { size: number; checksum: string },
    sharedClient?: pg.PoolClient,
  ) {
    const workType = match.workType ?? "book";
    const ownsTransaction = !sharedClient;
    const client = sharedClient ?? (await this.db.$client.connect());
    try {
      if (ownsTransaction) await client.query("BEGIN");
      await lockIntakeAuthorization(client, id);
      const item = (
        await client.query(
          "SELECT * FROM ingest_items WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      const file = (
        await client.query(
          `SELECT f.*,s.root_path,s.kind,s.hash_enabled,r.id representation_id,m.id manifestation_id,e.id expression_id FROM files f JOIN storage_locations s ON s.id=f.storage_location_id
        JOIN representation_files rf ON rf.file_id=f.id JOIN representations r ON r.id=rf.representation_id
        JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id
        JOIN library_memberships lm ON lm.target_type=CASE WHEN e.work_type='tv_episode' THEN 'show' ELSE e.work_type END AND lm.target_id=CASE WHEN e.work_type='tv_episode' THEN (SELECT show_id FROM tv_episodes WHERE id=e.work_id) ELSE e.work_id END AND lm.user_id=$3
        WHERE f.id=$1 AND e.work_id=$2 AND e.work_type=$4 FOR SHARE OF f,s,r,rf,m,e,lm`,
          [match.fileId, match.workId, item.submitted_by_user_id, workType],
        )
      ).rows[0];
      if (!file)
        throw new IdentityReviewError("Duplicate is no longer accessible");
      const adapter = new StorageAdapter({
        id: file.storage_location_id,
        name: "Reference",
        kind: file.kind,
        rootPath: file.root_path,
        hashEnabled: file.hash_enabled,
      });
      if (match.reference) {
        const live = await this.sourceEvidence(adapter, item.source_path);
        const previous = file.source_evidence;
        if (
          !previous ||
          !this.sameIdentity(live.identity, previous.identity) ||
          live.size !== previous.size ||
          live.mtimeMs !== previous.mtimeMs ||
          (file.relative_path === item.source_path &&
            live.ctimeMs !== previous.ctimeMs) ||
          (file.relative_path !== item.source_path &&
            (await adapter.exists(file.relative_path)))
        )
          throw new IdentityReviewError(
            "External reference changed before publication",
          );
        await client.query(
          "UPDATE files SET relative_path=$2,source_evidence=$3,missing_at=NULL,updated_at=now() WHERE id=$1",
          [file.id, item.source_path, live],
        );
        file.relative_path = item.source_path;
        file.source_evidence = live;
      }
      if (
        file.kind !== "managed" &&
        file.source_evidence &&
        checkpointKey(
          await this.sourceEvidence(adapter, file.relative_path),
        ) !== checkpointKey(file.source_evidence)
      )
        throw new IdentityReviewError("External reference observation changed");
      await new IngestFileLifecycle().verifySource(
        new StorageAdapter({
          id: file.storage_location_id,
          name: "Duplicate",
          kind: file.kind,
          rootPath: file.root_path,
          hashEnabled: file.hash_enabled,
        }),
        file.relative_path,
        observed.size,
        observed.checksum,
      );
      const artifact = (
        await client.query(
          "INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,checksum,size,evidence) VALUES($1,$2,'duplicate-destination',$8,'verified',$3,$4,$5,$6,$7) ON CONFLICT(item_id,artifact_key) DO UPDATE SET lifecycle='verified' RETURNING id",
          [
            randomUUID(),
            id,
            file.storage_location_id,
            file.relative_path,
            observed.checksum || null,
            observed.size,
            {
              algorithm: observed.checksum ? "sha256" : "source-observation",
              equivalence: match.reference ? "source-observation" : "bytes",
            },
            file.kind === "managed" ? "managed" : "external",
          ],
        )
      ).rows[0].id;
      const intent = await client.query(
        "INSERT INTO ingestion_publication_intents(item_id,artifact_id,state,work_type,work_id) VALUES($1,$2,'indexed',$4,$3) ON CONFLICT(item_id) DO UPDATE SET artifact_id=excluded.artifact_id,state='indexed',work_type=excluded.work_type,work_id=excluded.work_id WHERE ingestion_publication_intents.state='pending' OR (ingestion_publication_intents.state='indexed' AND ingestion_publication_intents.work_type=excluded.work_type AND ingestion_publication_intents.work_id=excluded.work_id) RETURNING item_id",
        [id, artifact, match.workId, workType],
      );
      if (!intent.rowCount)
        throw new IdentityReviewError("Conflicting durable publication intent");
      await client.query(
        "UPDATE ingest_items SET work_type=$5,work_id=$2,file_id=$3,publication_state='published',terminal_state='duplicate',duplicate_of_work_type=$5,duplicate_of_work_id=$2,destination_relative_path=$4 WHERE id=$1",
        [id, match.workId, match.fileId, file.relative_path, workType],
      );
      await client.query(
        "UPDATE ingestion_transfer_intents SET evidence=evidence||'{\"duplicateDestination\":true}'::jsonb WHERE item_id=$1",
        [id],
      );
      const embedded = (
        await client.query(
          "SELECT checkpoint->'result'->'artwork' artwork,checkpoint->'result'->'authors' authors FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='extraction' AND outcome='completed' ORDER BY started_at DESC LIMIT 1",
          [id],
        )
      ).rows[0];
      let artwork: Record<string, unknown> | undefined;
      if (
        (workType === "album" ||
          workType === "audiobook" ||
          workType === "podcast_episode") &&
        embedded?.artwork?.artifactId
      )
        artwork = await registerOptionalEmbeddedArtwork(
          client,
          id,
          embedded.artwork.artifactId,
          {
            workType,
            workId: match.workId!,
            expressionId: file.expression_id,
            manifestationId: file.manifestation_id,
            representationId: file.representation_id,
          },
          embedded.authors ?? [],
        );
      await this.queueCleanup(client, id);
      await publishTtrpgContext(client, id, match.workId!);
      await this.finishGroup(client, id, {
        workId: match.workId!,
        expressionId: file.expression_id,
        manifestationId: file.manifestation_id,
        representationId: file.representation_id,
      });
      if (ownsTransaction) await client.query("COMMIT");
      return {
        workId: match.workId,
        duplicate: true,
        ...(artwork ? { artwork } : {}),
      };
    } catch (e) {
      if (ownsTransaction) await client.query("ROLLBACK");
      throw e;
    } finally {
      if (ownsTransaction) client.release();
    }
  }

  async cleanup(id: string): Promise<void> {
    if (!executionScope.getStore())
      throw new Error("Cleanup requires shared execution ownership");
    const item = await this.items.getById(id);
    if (!item) throw new Error("Cleanup item missing");
    const children = (
      await this.db.$client.query(
        "SELECT id,file_id,status,publication_state FROM ingest_items WHERE parent_item_id=$1 ORDER BY id LIMIT 129",
        [id],
      )
    ).rows;
    if (children.length) {
      if (
        children.length > 128 ||
        children.some(
          (c) =>
            c.publication_state !== "published" || c.status !== "completed",
        )
      )
        throw new Error("Transport cleanup requires completed publication");
      await this.authorizeItem(id);
      await this.files.loadStorageLocations();
      const source = this.files
        .getStorageService()
        .getAdapter(item.sourceStorageLocationId);
      if (await source.exists(item.sourcePath))
        await new IngestFileLifecycle().verifySource(
          source,
          item.sourcePath,
          item.sourceSize!,
          item.sourceChecksum!,
        );
      else {
        const transfer = (await new IngestionStateService(this.db).recover(id))
          .transfer;
        if (item.publicationState !== "published" || !transfer)
          throw new Error("Original transport unavailable for cleanup");
        const destination = this.files
          .getStorageService()
          .getAdapter(transfer.destination_storage_id);
        await this.ensurePublishedDestination(transfer, destination);
      }
      for (const child of children) {
        const file = (
          await this.db.$client.query(
            "SELECT f.*,s.root_path,s.kind,s.name FROM files f JOIN storage_locations s ON s.id=f.storage_location_id WHERE f.id=$1",
            [child.file_id],
          )
        ).rows[0];
        if (!file) throw new Error("Transport child publication missing");
        const adapter = new StorageAdapter({
          id: file.storage_location_id,
          name: file.name,
          kind: file.kind,
          rootPath: file.root_path,
        });
        await new IngestFileLifecycle().verifySource(
          adapter,
          file.relative_path,
          Number(file.size),
          file.checksum,
        );
      }
      await new IngestArchiveService(this.db, this.config).cleanup(id);
      if (!(await new IngestionStateService(this.db).recover(id)).transfer)
        return;
    }
    await new IngestArchiveService(this.db, this.config).cleanup(id);
    await this.alignment.cleanup(id);
    await new IngestionConversionService(
      this.db,
      this.capabilities,
      this.config,
    ).cleanup(id);
    const recovered = await new IngestionStateService(this.db).recover(id);
    if (!recovered.transfer) return;
    if (recovered.transfer.evidence?.mode === "reference") {
      await this.withTransfer(
        id,
        async (client, transfer, _source, destination) => {
          await this.verifyRegistration(client, id, transfer);
          await this.verifyReference(transfer, destination);
          await client.query(
            "UPDATE ingestion_transfer_intents SET state='settled',cleanup_state='completed',retirement_state='retained' WHERE item_id=$1",
            [id],
          );
          await client.query(
            "UPDATE ingestion_artifacts SET lifecycle='retained' WHERE id=(SELECT source_artifact_id FROM ingestion_transfer_intents WHERE item_id=$1)",
            [id],
          );
        },
      );
      return;
    }
    if (recovered.transfer.evidence?.duplicateDestination) {
      await this.withTransfer(
        id,
        async (client, transfer, _source, destination) => {
          const existing = (
            await client.query(
              `SELECT f.*,s.name,s.kind,s.root_path FROM ingest_items i JOIN ingestion_publication_intents p ON p.item_id=i.id AND p.state='indexed' JOIN files f ON f.id=i.file_id JOIN storage_locations s ON s.id=f.storage_location_id JOIN representation_files rf ON rf.file_id=f.id JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id AND e.work_id=p.work_id AND e.work_type=p.work_type JOIN library_memberships lm ON lm.target_type=CASE WHEN e.work_type='tv_episode' THEN 'show' ELSE e.work_type END AND lm.target_id=CASE WHEN e.work_type='tv_episode' THEN (SELECT show_id FROM tv_episodes WHERE id=e.work_id) ELSE e.work_id END AND lm.user_id=i.submitted_by_user_id WHERE i.id=$1 FOR SHARE OF i,p,f,s,rf,r,m,e,lm`,
              [id],
            )
          ).rows[0];
          if (!existing)
            throw new Error("Duplicate canonical registration changed");
          await new IngestFileLifecycle().verifySource(
            new StorageAdapter({
              id: existing.storage_location_id,
              name: existing.name,
              kind: existing.kind,
              rootPath: existing.root_path,
            }),
            existing.relative_path,
            transfer.evidence.size,
            transfer.evidence.checksum,
          );
          for (const relative of [
            transfer.destination_path,
            transfer.temporary_path,
          ]) {
            if (!(await destination.exists(relative))) continue;
            if (
              (
                await client.query(
                  "SELECT 1 FROM files WHERE storage_location_id=$1 AND relative_path=$2 LIMIT 1",
                  [transfer.destination_storage_id, relative],
                )
              ).rowCount
            )
              throw new Error("Duplicate transfer is still registered");
            if (
              !this.sameIdentity(
                await this.identity(destination, relative),
                relative === transfer.destination_path
                  ? (transfer.evidence.finalIdentity ??
                      transfer.evidence.temporaryIdentity)
                  : transfer.evidence.temporaryIdentity,
              )
            )
              throw new Error("Duplicate transfer ownership changed");
            await new IngestFileLifecycle().verifySource(
              destination,
              relative,
              transfer.evidence.size,
              transfer.evidence.checksum,
            );
            await client.query("SELECT id FROM ingest_items WHERE id=$1", [id]);
            executionScope.getStore()!.controller.signal.throwIfAborted();
            await destination.delete(relative);
          }
          await client.query(
            "UPDATE ingestion_artifacts SET lifecycle='retired' WHERE item_id=$1 AND (artifact_key IN ('destination','transfer-temporary') OR artifact_key=$2)",
            [id, "reservation:" + transfer.temporary_path],
          );
          await client.query(
            "UPDATE ingestion_transfer_intents SET state='settled',cleanup_state='completed',retirement_state='retained',cleanup_reason=NULL WHERE item_id=$1",
            [id],
          );
        },
      );
      return;
    }
    const retention = item.policySnapshot?.sourceRetention as
      | import("../../../shared/storage-policy.js").IngestionStoragePolicy["retention"]
      | undefined;
    const publicationTime = item.completedAt ?? new Date();
    if (retention?.mode === "period")
      await this.db.$client.query(
        `UPDATE ingestion_transfer_intents SET evidence=jsonb_set(evidence,'{retireAt}',to_jsonb($2::text))
      WHERE item_id=$1 AND NOT evidence ? 'retireAt'`,
        [
          id,
          new Date(
            publicationTime.getTime() + retention.days! * 86400000,
          ).toISOString(),
        ],
      );
    const retentionEvidence =
      retention?.mode === "period"
        ? (await new IngestionStateService(this.db).recover(id)).transfer
            ?.evidence
        : undefined;
    const retireAt = retentionEvidence?.retireAt
      ? new Date(String(retentionEvidence.retireAt))
      : null;
    if (retireAt && retireAt.getTime() > Date.now()) {
      await this.db.$client.query(
        `INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,payload,eligible_at)
        VALUES(gen_random_uuid(),'ingest.cleanup',$1,'retention:'||$1,$1::uuid,'library','bulk',jsonb_build_object('ingestItemId',$1::text),$2)
        ON CONFLICT DO NOTHING`,
        [id, retireAt],
      );
    }
    if (retention?.mode === "archive") {
      await this.withTransfer(
        id,
        async (client, transfer, source, destination) => {
          await this.verifyRegistration(client, id, transfer);
          await this.ensurePublishedDestination(transfer, destination);
          const archived = (
            await client.query(
              "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='source-archive' AND lifecycle='retained'",
              [id],
            )
          ).rows[0];
          if (archived) {
            await new IngestFileLifecycle().verifySource(
              this.files.getStorageService().getAdapter(archived.storage_id),
              archived.relative_path,
              Number(archived.size),
              archived.checksum,
            );
            return;
          }
          const archiveId =
            retention.archiveStorageLocationId ??
            transfer.destination_storage_id;
          const row = (
            await client.query(
              `SELECT s.* FROM storage_locations s JOIN libraries l ON l.id=$2
          WHERE s.id=$1 AND s.kind='managed' AND (s.id=l.storage_location_id OR EXISTS(SELECT 1 FROM library_storage_locations a WHERE a.library_id=l.id AND a.storage_location_id=s.id))
          FOR SHARE OF s,l`,
              [archiveId, item.targetLibraryId],
            )
          ).rows[0];
          if (!row)
            throw new ForbiddenError(
              "Archive destination authorization revoked",
            );
          const archive = new StorageAdapter({
            id: row.id,
            name: row.name,
            kind: row.kind,
            rootPath: row.root_path,
            operations: row.operations,
          });
          const relative =
            ".ingest-originals/" + id + "/" + randomUUID() + ".tar.gz";
          const artifactId = randomUUID();
          await this.db.$client.query(
            `INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,evidence)
          VALUES($1,$2,$3,'managed','prepared',$4,$5,'{}')`,
            [
              artifactId,
              id,
              "source-archive-attempt:" + artifactId,
              archiveId,
              relative,
            ],
          );
          await new IngestFileLifecycle().verifySource(
            source,
            item.sourcePath,
            transfer.evidence.size,
            transfer.evidence.checksum,
          );
          const archivedSource = await archiveOriginalToTarGz({
            sourceAdapter: source,
            sourceRelativePath: item.sourcePath,
            destAdapter: archive,
            destRelativeArchivePath: relative,
            signal: executionScope.getStore()!.controller.signal,
            maxBytes: this.config.INGEST_ARCHIVE_MAX_BYTES,
          });
          if (archivedSource.sourceChecksum !== transfer.evidence.checksum)
            throw new Error("Archived source checksum changed");
          await new IngestFileLifecycle().verifySource(
            source,
            item.sourcePath,
            transfer.evidence.size,
            transfer.evidence.checksum,
          );
          const verified = await new IngestFileLifecycle().verifySource(
            archive,
            relative,
          );
          await client.query(
            "UPDATE ingestion_artifacts SET artifact_key='source-archive',lifecycle='retained',size=$2,checksum=$3,evidence=$4 WHERE id=$1",
            [
              artifactId,
              verified.size,
              verified.checksum,
              { sourceChecksum: transfer.evidence.checksum },
            ],
          );
        },
      );
    }
    const deleteSource =
      item.policySnapshot?.retainOriginal === false &&
      item.policySnapshot.retirement === "delete-after-publication" &&
      (!retireAt || retireAt.getTime() <= Date.now());
    if (deleteSource) {
      // Persist the recovery path before renaming anything. A crash after rename
      // can then locate the original inode without guessing from a missing source.
      await this.db.$client.query(
        `UPDATE ingestion_transfer_intents SET
        retirement_path=coalesce(retirement_path,$2),
        retirement_state=CASE WHEN retirement_state='retained' THEN 'pending' ELSE retirement_state END
        WHERE item_id=$1`,
        [id, `.ingest-retired/${id}.source`],
      );
    }
    try {
      await this.withTransfer(
        id,
        async (client, transfer, source, destination) => {
          const publication = (
            await client.query(
              "SELECT * FROM ingestion_publication_intents WHERE item_id=$1",
              [id],
            )
          ).rows[0];
          if (publication?.state !== "indexed" || !publication.work_id)
            throw new Error("Durable publication required");
          await this.verifyRegistration(client, id, transfer);
          const verify = new IngestFileLifecycle();
          const expected = transfer.evidence;
          await this.ensurePublishedDestination(transfer, destination);
          if (
            transfer.cleanup_state === "completed" &&
            (!deleteSource || transfer.retirement_state === "retired")
          )
            return;
          // Retention is the fallback for absent or ambiguous policies.
          if (deleteSource && transfer.retirement_state !== "retired") {
            if (source.kind !== "managed")
              throw new Error("Source retirement permission revoked");
            const references = await client.query(
              `SELECT 1 FROM files f
            WHERE f.storage_location_id=$1 AND f.relative_path=$2 LIMIT 1`,
              [item.sourceStorageLocationId, item.sourcePath],
            );
            if (references.rowCount)
              throw new Error("Source is referenced by another representation");
            const quarantine = transfer.retirement_path!;
            const quarantineExists = await source.exists(quarantine);
            if (!quarantineExists && (await source.exists(item.sourcePath))) {
              if (
                !this.sameIdentity(
                  await this.identity(source, item.sourcePath),
                  expected.sourceIdentity,
                )
              )
                throw new Error("Source identity changed");
              const stat = await source.stat(item.sourcePath);
              if (
                !expected.sourceObservation ||
                stat.mtimeMs !== expected.sourceObservation.mtimeMs ||
                (expected.mode !== "hardlink" &&
                  stat.ctimeMs !== expected.sourceObservation.ctimeMs)
              )
                throw new Error("Source observation changed");
              await verify.verifySource(
                source,
                item.sourcePath,
                expected.size,
                expected.checksum,
              );
              await source.move(item.sourcePath, quarantine);
            } else if (
              !quarantineExists &&
              transfer.retirement_state !== "quarantined"
            ) {
              throw new Error("Source unavailable for retirement");
            }
            if (await source.exists(quarantine)) {
              if (
                !this.sameIdentity(
                  await this.identity(source, quarantine),
                  expected.sourceIdentity,
                )
              )
                throw new Error("Retirement artifact identity changed");
              await verify.verifySource(
                source,
                quarantine,
                expected.size,
                expected.checksum,
              );
              await client.query(
                "UPDATE ingestion_transfer_intents SET retirement_state='quarantined' WHERE item_id=$1",
                [id],
              );
            }
          }
          if (!deleteSource)
            await client.query(
              "UPDATE ingestion_artifacts SET lifecycle='retained' WHERE id=(SELECT source_artifact_id FROM ingestion_transfer_intents WHERE item_id=$1)",
              [id],
            );
        },
      );
      if (deleteSource) {
        // The quarantined checkpoint commits independently from final deletion.
        await this.withTransfer(
          id,
          async (client, transfer, source, destination) => {
            if (transfer.retirement_state === "retired") {
              await client.query(
                "UPDATE ingestion_transfer_intents SET state='settled' WHERE item_id=$1",
                [id],
              );
              return;
            }
            if (source.kind !== "managed")
              throw new Error("Source retirement permission revoked");
            await this.verifyRegistration(client, id, transfer);
            await this.ensurePublishedDestination(transfer, destination);
            if (await source.exists(transfer.retirement_path!)) {
              if (
                !this.sameIdentity(
                  await this.identity(source, transfer.retirement_path!),
                  transfer.evidence.sourceIdentity,
                )
              )
                throw new Error("Retirement artifact identity changed");
              await new IngestFileLifecycle().verifySource(
                source,
                transfer.retirement_path!,
                transfer.evidence.size,
                transfer.evidence.checksum,
              );
              await source.delete(transfer.retirement_path!);
            }
            await this.ensurePublishedDestination(transfer, destination);
            await client.query(
              "UPDATE ingestion_artifacts SET lifecycle='retired' WHERE id=(SELECT source_artifact_id FROM ingestion_transfer_intents WHERE item_id=$1)",
              [id],
            );
            await client.query(
              "UPDATE ingestion_transfer_intents SET retirement_state='retired',state='settled',cleanup_reason=NULL WHERE item_id=$1",
              [id],
            );
            await client.query(
              "UPDATE ingest_items SET file_lifecycle='source_retired' WHERE id=$1",
              [id],
            );
          },
        );
      }
      const unconfirmed = await this.withTransfer(
        id,
        async (client, transfer, _source, destination) => {
          await this.verifyRegistration(client, id, transfer);
          await this.ensurePublishedDestination(transfer, destination);
          if (await destination.exists(transfer.temporary_path)) {
            if (
              !this.sameIdentity(
                await this.identity(destination, transfer.temporary_path),
                transfer.evidence.temporaryIdentity,
              )
            )
              throw new Error("Cleanup artifact identity changed");
            await destination.delete(transfer.temporary_path);
          }
          await client.query(
            "UPDATE ingestion_artifacts SET lifecycle='retired' WHERE item_id=$1 AND (artifact_key='transfer-temporary' OR artifact_key=$2)",
            [id, "reservation:" + transfer.temporary_path],
          );
          const unconfirmed = (
            await client.query(
              "SELECT 1 FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key LIKE 'reservation:%' AND lifecycle='retained' LIMIT 1",
              [id],
            )
          ).rowCount;
          await client.query(
            "UPDATE ingestion_transfer_intents SET cleanup_state=$2,state=$3,cleanup_reason=$4 WHERE item_id=$1",
            [
              id,
              unconfirmed ? "review" : "completed",
              unconfirmed ? "cleanup-pending" : "settled",
              unconfirmed ? "unconfirmed_temporary" : null,
            ],
          );
          return !!unconfirmed;
        },
      );
      if (unconfirmed)
        throw new Error("Unconfirmed temporary artifacts retained");
    } catch (error) {
      const knownReasons: Record<string, string> = {
        "Unconfirmed temporary artifacts retained": "unconfirmed_temporary",
        "Publication registration changed": "publication_registration_changed",
        "Source identity changed": "source_changed",
        "Source observation changed": "source_changed",
        "Source file checksum changed": "source_changed",
        "Source retirement permission revoked": "source_permission_revoked",
        "Destination write permission revoked":
          "destination_permission_revoked",
        "Published file identity changed": "destination_changed",
        "Retirement artifact identity changed": "retirement_artifact_changed",
        "Cleanup artifact identity changed": "temporary_artifact_changed",
        "Source is referenced by another representation": "source_registered",
      };
      const reason =
        error instanceof Error
          ? (knownReasons[error.message] ?? "cleanup_requires_retry")
          : "cleanup_requires_retry";
      await this.db.$client.query(
        `UPDATE ingestion_transfer_intents SET cleanup_reason=$2,
        cleanup_state=CASE WHEN cleanup_state='completed' THEN cleanup_state ELSE 'review' END,
        retirement_state=CASE WHEN $3 AND retirement_state NOT IN ('retired','quarantined') THEN 'review' ELSE retirement_state END
        WHERE item_id=$1`,
        [id, reason, deleteSource],
      );
      throw error;
    }
  }

  private async verifyRegistration(
    client: pg.PoolClient,
    id: string,
    transfer: TransferRecord,
  ) {
    // Enrichment can update a unique key (e.g. a slug) before updating
    // ingest_items. Lock the work first, then revalidate the entire indexed
    // registration under lock. The initial lookup alone never authorizes cleanup.
    const canonical = (
      await client.query(
        "SELECT work_type, work_id FROM ingestion_publication_intents WHERE item_id=$1 AND state='indexed'",
        [id],
      )
    ).rows[0];
    if (!canonical) throw new Error("Publication registration changed");
    const table =
      canonical.work_type === "book"
        ? "books"
        : canonical.work_type === "audiobook"
          ? "audiobooks"
          : canonical.work_type === "album"
            ? "albums"
            : canonical.work_type === "movie"
              ? "movies"
              : canonical.work_type === "tv_episode"
                ? "tv_episodes"
                : canonical.work_type === "podcast_episode"
                  ? "podcast_episodes"
                  : null;
    if (!table) throw new Error("Publication registration changed");
    const work = await client.query(
      `SELECT id FROM ${table} WHERE id=$1 FOR KEY SHARE`,
      [canonical.work_id],
    );
    if (!work.rowCount) throw new Error("Publication registration changed");
    const result = await client.query(
      `SELECT f.id FROM ingest_items i
      JOIN files f ON f.id=i.file_id JOIN representation_files rf ON rf.file_id=f.id
      JOIN representations r ON r.id=rf.representation_id
      JOIN creative_work_manifestations m ON m.id=r.manifestation_id
      JOIN creative_work_expressions e ON e.id=m.expression_id
      JOIN ingestion_publication_intents p ON p.item_id=i.id AND p.work_id=e.work_id AND p.work_type=e.work_type
      WHERE i.id=$1 AND f.storage_location_id=$2 AND f.relative_path=$3 AND e.work_type=i.work_type
        AND p.state='indexed' AND p.work_type=$4 AND p.work_id=$5
        FOR SHARE OF i,f,rf,r,m,e,p`,
      [
        id,
        transfer.destination_storage_id,
        transfer.destination_path,
        canonical.work_type,
        canonical.work_id,
      ],
    );
    if (!result.rowCount) throw new Error("Publication registration changed");
  }

  private async ensurePublishedDestination(
    transfer: TransferRecord,
    destination: StorageAdapter,
  ) {
    if (transfer.evidence.mode === "reference") {
      await this.verifyReference(transfer, destination);
      return;
    }
    const verify = new IngestFileLifecycle();
    if (!(await destination.exists(transfer.destination_path))) {
      if (
        !this.sameIdentity(
          await this.identity(destination, transfer.temporary_path),
          transfer.evidence.temporaryIdentity,
        )
      )
        throw new Error("Recovery artifact changed");
      await verify.verifySource(
        destination,
        transfer.temporary_path,
        transfer.evidence.size,
        transfer.evidence.checksum,
      );
      await destination.finalizeOwnedCopy(
        transfer.temporary_path,
        transfer.destination_path,
      );
    }
    await verify.verifySource(
      destination,
      transfer.destination_path,
      transfer.evidence.size,
      transfer.evidence.checksum,
    );
    if (
      !this.sameIdentity(
        await this.identity(destination, transfer.destination_path),
        transfer.evidence.finalIdentity ?? transfer.evidence.temporaryIdentity,
      )
    )
      throw new Error("Published file identity changed");
  }

  private async completeItem(id: string) {
    const result = await this.db.$client.query(
      `UPDATE ingest_items SET status='completed',execution_state='settled',progress=100,completed_at=now(),
      file_lifecycle=CASE WHEN file_lifecycle='source_retired' OR work_id IS NULL THEN file_lifecycle
        ELSE 'destination_verified' END WHERE id=$1 RETURNING parent_item_id`,
      [id],
    );
    await this.queueCleanup(this.db.$client, id);
    if (result.rows[0]?.parent_item_id)
      await this.queueParentCleanup(this.db.$client, id);
  }

  private async identity(adapter: StorageAdapter, relativePath: string) {
    const stat = await fs.lstat(await adapter.resolve(relativePath));
    if (!stat.isFile() || stat.isSymbolicLink())
      throw new Error("Regular owned file required");
    return {
      dev: String(stat.dev),
      ino: String(stat.ino),
      birthtimeMs: stat.birthtimeMs,
    };
  }

  private async sourceEvidence(adapter: StorageAdapter, relativePath: string) {
    const identity = await this.identity(adapter, relativePath);
    const stat = await adapter.stat(relativePath);
    return {
      identity,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      ctimeMs: stat.ctimeMs,
    };
  }

  private async verifyReference(
    transfer: TransferRecord,
    adapter: StorageAdapter,
  ) {
    const live = await this.sourceEvidence(adapter, transfer.destination_path);
    if (
      !this.sameIdentity(live.identity, transfer.evidence.sourceIdentity) ||
      live.size !== transfer.evidence.size ||
      live.mtimeMs !== transfer.evidence.sourceObservation?.mtimeMs ||
      live.ctimeMs !== transfer.evidence.sourceObservation?.ctimeMs
    )
      throw new IdentityReviewError("External source observation changed");
    await new IngestFileLifecycle().verifySource(
      adapter,
      transfer.destination_path,
      transfer.evidence.size,
      transfer.evidence.checksum,
    );
  }

  private async stagingStorageId(
    item: NonNullable<Awaited<ReturnType<IngestItemService["getById"]>>>,
    library: typeof schema.libraries.$inferSelect,
  ) {
    const id =
      item.policySnapshot?.storageMode === "reference"
        ? item.policySnapshot.derivativeStorageId
        : (item.policySnapshot?.destinationStorageId ??
          library.storageLocationId);
    if (typeof id !== "string")
      throw new ForbiddenError(
        "Authorized managed derivative storage required",
      );
    const row = (
      await this.db.$client.query(
        "SELECT kind FROM storage_locations WHERE id=$1",
        [id],
      )
    ).rows[0];
    if (
      row?.kind !== "managed" ||
      (item.policySnapshot?.storageMode === "reference" &&
        library.organizationPolicy?.derivativeStorageLocationId !== id)
    )
      throw new ForbiddenError(
        "Managed derivative storage authorization revoked",
      );
    return id;
  }

  private async matchReference(
    id: string,
    source: StorageAdapter,
  ): Promise<IdentityMatch | undefined> {
    const item = (await this.items.getById(id))!;
    const evidence = await this.sourceEvidence(source, item.sourcePath);
    const rows = (
      await this.db.$client.query(
        `SELECT f.*,e.work_id,e.work_type,r.id representation_id,m.id manifestation_id,e.id expression_id
       FROM files f JOIN representation_files rf ON rf.file_id=f.id JOIN representations r ON r.id=rf.representation_id
       JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id
       JOIN library_memberships lm ON lm.user_id=$2 AND lm.target_type=CASE WHEN e.work_type='tv_episode' THEN 'show' ELSE e.work_type END
         AND lm.target_id=CASE WHEN e.work_type='tv_episode' THEN (SELECT show_id FROM tv_episodes WHERE id=e.work_id) ELSE e.work_id END
       WHERE f.storage_location_id=$1 AND (f.relative_path=$3 OR
         (f.source_evidence->'identity'->>'dev'=$4 AND f.source_evidence->'identity'->>'ino'=$5))
       AND e.work_type=$6 ORDER BY f.id,e.work_id LIMIT 101`,
        [
          item.sourceStorageLocationId,
          item.submittedByUserId,
          item.sourcePath,
          evidence.identity.dev,
          evidence.identity.ino,
          item.policySnapshot?.module === "audiobooks"
            ? "audiobook"
            : item.policySnapshot?.module === "music"
              ? "album"
              : item.policySnapshot?.module === "movies"
                ? "movie"
                : item.policySnapshot?.module === "tv"
                  ? "tv_episode"
                  : item.policySnapshot?.module === "podcasts"
                    ? "podcast_episode"
                    : "book",
        ],
      )
    ).rows;
    if (rows.length > 100 || new Set(rows.map((r) => r.id)).size > 1)
      throw new IdentityReviewError("External reference identity is ambiguous");
    const file = rows[0];
    if (!file) return;
    const previous = file.source_evidence;
    // A rename can change ctime. It is a reassociation of the same observed
    // resource, never a claim of byte equivalence with another representation.
    if (
      !previous ||
      !this.sameIdentity(previous.identity, evidence.identity) ||
      previous.size !== evidence.size ||
      previous.mtimeMs !== evidence.mtimeMs ||
      (file.relative_path === item.sourcePath &&
        previous.ctimeMs !== evidence.ctimeMs)
    )
      throw new IdentityReviewError("Changed external media requires review");
    if (
      file.relative_path !== item.sourcePath &&
      (await source.exists(file.relative_path))
    )
      throw new IdentityReviewError(
        "External identity has multiple live paths",
      );
    return {
      decision: "exact",
      reference: true,
      workId: file.work_id,
      workType: file.work_type,
      fileId: file.id,
      representationId: file.representation_id,
      manifestationId: file.manifestation_id,
      expressionId: file.expression_id,
    };
  }

  private sameIdentity(
    a: { dev: string; ino: string; birthtimeMs: number },
    b: { dev: string; ino: string; birthtimeMs: number },
  ) {
    return (
      a.dev === b.dev && a.ino === b.ino && a.birthtimeMs === b.birthtimeMs
    );
  }

  private async withTransfer<T>(
    id: string,
    operation: (
      client: pg.PoolClient,
      transfer: TransferRecord,
      source: StorageAdapter,
      destination: StorageAdapter,
    ) => Promise<T>,
  ) {
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await lockIntakeAuthorization(client, id);
      const transfer = (
        await client.query(
          "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (!transfer) throw new Error("Transfer intent required");
      const item = (
        await client.query(
          "SELECT source_storage_location_id,policy_snapshot FROM ingest_items WHERE id=$1",
          [id],
        )
      ).rows[0];
      const locations = (
        await client.query(
          "SELECT * FROM storage_locations WHERE id=ANY($1) ORDER BY id FOR SHARE",
          [[item.source_storage_location_id, transfer.destination_storage_id]],
        )
      ).rows;
      const adapter = (locationId: string) => {
        const row = locations.find((row) => row.id === locationId);
        if (!row) throw new Error("Storage location unavailable");
        return new StorageAdapter({
          id: row.id,
          name: row.name,
          kind: row.kind,
          rootPath: row.root_path,
          hashEnabled: row.hash_enabled,
          operations: row.operations,
        });
      };
      const source = adapter(item.source_storage_location_id),
        destination = adapter(transfer.destination_storage_id);
      if (
        destination.kind === "managed" &&
        item.policy_snapshot?.storageMode !== "reference"
      )
        destination.assertWritable();
      if (
        destination.kind !== "managed" &&
        !(
          transfer.destination_storage_id === item.source_storage_location_id &&
          item.policy_snapshot?.storageMode === "reference"
        )
      )
        throw new Error("Destination write permission revoked");
      executionScope.getStore()!.controller.signal.throwIfAborted();
      const result = await operation(client, transfer, source, destination);
      executionScope.getStore()!.controller.signal.throwIfAborted();
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async publish(
    id: string,
    values: Record<string, Record<string, unknown>>,
    sharedClient?: pg.PoolClient,
  ) {
    const ownsTransaction = !sharedClient;
    const client = sharedClient ?? (await this.db.$client.connect());
    try {
      if (ownsTransaction) await client.query("BEGIN");
      await lockIntakeAuthorization(client, id);
      const transfer = (
        await client.query(
          "SELECT * FROM ingestion_transfer_intents WHERE item_id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0] as TransferRecord;
      if (
        !transfer ||
        !["finalized", "registered", "cleanup-pending", "settled"].includes(
          transfer.state,
        )
      )
        throw new Error("Verified finalization required");
      const location = (
        await client.query(
          "SELECT * FROM storage_locations WHERE id=$1 FOR SHARE",
          [transfer.destination_storage_id],
        )
      ).rows[0];
      if (
        !location ||
        (location.kind !== "managed" && transfer.evidence.mode !== "reference")
      )
        throw new Error("Destination permission revoked");
      const destination = new StorageAdapter({
        id: location.id,
        name: location.name,
        kind: location.kind,
        rootPath: location.root_path,
        hashEnabled: location.hash_enabled,
        operations: location.operations,
      });
      if (transfer.evidence.mode === "reference")
        await this.verifyReference(transfer, destination);
      else {
        const sourceRow = (
          await client.query(
            "SELECT s.*,i.source_path FROM ingest_items i JOIN storage_locations s ON s.id=i.source_storage_location_id WHERE i.id=$1 FOR SHARE OF s",
            [id],
          )
        ).rows[0];
        const source = new StorageAdapter({
          id: sourceRow.id,
          name: sourceRow.name,
          kind: sourceRow.kind,
          rootPath: sourceRow.root_path,
          hashEnabled: sourceRow.hash_enabled,
          operations: sourceRow.operations,
        });
        if (
          !this.sameIdentity(
            await this.identity(source, sourceRow.source_path),
            transfer.evidence.sourceIdentity,
          )
        )
          throw new Error("Source identity changed before publication");
        await new IngestFileLifecycle().verifySource(
          source,
          sourceRow.source_path,
          transfer.evidence.size,
          transfer.evidence.checksum,
        );
      }
      await new IngestFileLifecycle().verifySource(
        destination,
        transfer.destination_path,
        transfer.evidence.size,
        transfer.evidence.checksum,
      );
      if (
        !this.sameIdentity(
          await this.identity(destination, transfer.destination_path),
          transfer.evidence.finalIdentity ??
            transfer.evidence.temporaryIdentity,
        )
      )
        throw new Error("Finalized destination replaced");
      const intent = (
        await client.query(
          "SELECT * FROM ingestion_publication_intents WHERE item_id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (intent.state !== "pending") {
        if (ownsTransaction) await client.query("COMMIT");
        return { workId: intent.work_id };
      }
      if (values.validation!.module === "podcasts") {
        const item = (
          await client.query(
            "SELECT * FROM ingest_items WHERE id=$1 FOR UPDATE",
            [id],
          )
        ).rows[0];
        const group = await groupBinding(client, id),
          stored = values.storage!,
          db = drizzle(client, { schema });
        const fileId = await this.files.registerVerified(client, {
          id: randomUUID(),
          storageLocationId: String(stored.storageId),
          relativePath: String(stored.relativePath),
          size: Number(stored.size),
          checksum: stored.checksum ? String(stored.checksum) : null,
          sourceEvidence: stored.sourceEvidence as
            Record<string, unknown> | undefined,
          mediaType: String(values.validation!.mediaType),
        });
        const refs = await publishLocalPodcast(client, {
          owner: item.submitted_by_user_id,
          metadata: values.metadata!,
          matched: values.identification as unknown as IdentityMatch,
          group,
          fileId,
        });
        await db.insert(schema.fileTechnicalMetadata).values({
          id: randomUUID(),
          fileId,
          extractor:
            values.validation!.format === "companion"
              ? "feylore.companion"
              : "feylore.podcast.tags",
          payload: values.metadata!,
        });
        await client.query(
          "UPDATE ingestion_publication_intents SET state='indexed',work_type='podcast_episode',work_id=$2 WHERE item_id=$1",
          [id, refs.workId],
        );
        await client.query(
          "UPDATE ingest_items SET work_type='podcast_episode',work_id=$2,file_id=$3,publication_state='published',execution_state='settled',destination_relative_path=$4 WHERE id=$1",
          [id, refs.workId, fileId, stored.relativePath],
        );
        await client.query(
          "UPDATE ingestion_transfer_intents SET state='registered' WHERE item_id=$1",
          [id],
        );
        const embedded = values.metadata!.artwork as
          { artifactId?: string } | undefined;
        if (embedded?.artifactId && (!group || group.role === "content"))
          await registerOptionalEmbeddedArtwork(
            client,
            id,
            embedded.artifactId,
            refs,
            (values.metadata!.authors as string[]) ?? [],
          );
        await this.finishGroup(client, id, refs);
        await this.queueCleanup(client, id);
        if (ownsTransaction) await client.query("COMMIT");
        return { workId: refs.workId, showId: refs.showId };
      }
      if (
        values.validation!.module === "movies" ||
        values.validation!.module === "tv"
      ) {
        const item = (
          await client.query(
            "SELECT * FROM ingest_items WHERE id=$1 FOR UPDATE",
            [id],
          )
        ).rows[0];
        const group = await groupBinding(client, id),
          stored = values.storage!;
        const db = drizzle(client, { schema });
        const fileId = await this.files.registerVerified(client, {
          id: randomUUID(),
          storageLocationId: String(stored.storageId),
          relativePath: String(stored.relativePath),
          size: Number(stored.size),
          checksum: stored.checksum ? String(stored.checksum) : null,
          sourceEvidence: stored.sourceEvidence as
            Record<string, unknown> | undefined,
          mediaType: String(values.validation!.mediaType),
        });
        const refs = await publishVideo(client, {
          owner: item.submitted_by_user_id,
          module: values.validation!.module,
          metadata: values.metadata!,
          matched: values.identification as unknown as IdentityMatch,
          group,
          fileId,
          format: String(
            values.validation!.extension ?? values.validation!.format,
          ),
        });
        await db.insert(schema.fileTechnicalMetadata).values({
          id: randomUUID(),
          fileId,
          extractor:
            values.validation!.format === "companion"
              ? "feylore.companion"
              : "feylore.video.local",
          payload: { ...values.metadata!, episodeIds: refs.episodeIds },
        });
        if (group?.role === "content") {
          await client.query(
            `WITH runtimes AS (
              SELECT e.work_id,ceil(sum((t.payload->>'durationSeconds')::numeric)) seconds
              FROM representations r JOIN creative_work_manifestations m ON m.id=r.manifestation_id JOIN creative_work_expressions e ON e.id=m.expression_id
              JOIN representation_files rf ON rf.representation_id=r.id AND rf.role='content' JOIN file_technical_metadata t ON t.file_id=rf.file_id
              WHERE r.id IN (SELECT representation_id FROM representation_files WHERE file_id=$1) AND jsonb_typeof(t.payload->'durationSeconds')='number' GROUP BY e.work_id
            ) UPDATE ${refs.workType === "movie" ? "movies" : "tv_episodes"} w SET runtime_seconds=r.seconds FROM runtimes r WHERE w.id=r.work_id AND NOT EXISTS(SELECT 1 FROM field_overrides WHERE subject_type=$2 AND subject_id=w.id AND field IN ('runtimeSeconds','runtime_seconds'))`,
            [fileId, refs.workType],
          );
        }
        await client.query(
          "UPDATE ingestion_publication_intents SET state='indexed',work_type=$3,work_id=$2 WHERE item_id=$1",
          [id, refs.workId, refs.workType],
        );
        await client.query(
          "UPDATE ingest_items SET work_type=$5,work_id=$2,file_id=$3,publication_state='published',execution_state='settled',destination_relative_path=$4 WHERE id=$1",
          [id, refs.workId, fileId, stored.relativePath, refs.workType],
        );
        await client.query(
          "UPDATE ingestion_transfer_intents SET state='registered' WHERE item_id=$1",
          [id],
        );
        await this.finishGroup(client, id, refs);
        await this.queueCleanup(client, id);
        if (ownsTransaction) await client.query("COMMIT");
        return { workId: refs.workId, episodeIds: refs.episodeIds };
      }
      const db = drizzle(client, { schema });
      const workType =
        values.validation!.workType === "album"
          ? "album"
          : values.validation!.workType === "audiobook"
            ? "audiobook"
            : "book";
      // Serialize incremental members on the group row, then load the durable
      // reviewer choice under the same publication transaction. A prior
      // member may have bound the group's canonical Work since confirmation.
      await client.query(
        `SELECT g.id FROM ingestion_groups g
         JOIN ingestion_group_members m ON m.group_id=g.id
         WHERE m.item_id=$1 FOR UPDATE OF g`,
        [id],
      );
      const group = await groupBinding(client, id);
      let matched = values.identification as unknown as IdentityMatch;
      const confirmed = (
        await client.query<{
          identity_resolution: { workType: string; workId: string } | null;
        }>(
          "SELECT identity_resolution FROM ingest_items WHERE id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0]?.identity_resolution;
      if (
        confirmed &&
        group?.work_id &&
        (confirmed.workId !== group.work_id || confirmed.workType !== workType)
      )
        throw new IdentityReviewError(
          "Confirmed Work conflicts with the group's canonical Work",
        );
      if (group?.work_id && matched.decision !== "exact")
        matched = {
          ...matched,
          decision: "edition",
          workId: group.work_id,
          expressionId: group.expression_id!,
          manifestationId: group.manifestation_id!,
        };
      if (
        matched.workId &&
        !(
          await client.query(
            `SELECT 1 FROM ingest_items i WHERE i.id=$1 AND (
              EXISTS (SELECT 1 FROM library_memberships lm WHERE lm.user_id=i.submitted_by_user_id AND lm.target_type=$3 AND lm.target_id=$2 FOR SHARE OF lm)
              OR ($3='book' AND EXISTS (SELECT 1 FROM physical_holdings h WHERE h.user_id=i.submitted_by_user_id AND h.work_type='book' AND h.work_id=$2 FOR SHARE OF h)))`,
            [id, matched.workId, workType],
          )
        ).rowCount
      )
        throw new IdentityReviewError("Identity is no longer accessible");
      const identity =
        workType === "album"
          ? pendingAlbumIdentity(
              matched.workId ??
                (await generateUniqueAlbumId(db as unknown as Database)),
            )
          : workType === "audiobook"
            ? pendingAudiobookIdentity(
                matched.workId ??
                  (await generateUniqueAudiobookId(db as unknown as Database)),
              )
            : pendingBookIdentity(
                matched.workId ??
                  (await generateUniqueBookId(db as unknown as Database)),
              );
      const expressionId = matched.expressionId ?? randomUUID(),
        manifestationId = matched.manifestationId ?? randomUUID();
      const asset = workType === "album" && group?.role !== "content" && group;
      const existingAsset = asset
        ? (
            await client.query(
              "SELECT id FROM representations WHERE manifestation_id=$1 AND domain_module='music' AND format='companion' ORDER BY id LIMIT 1",
              [manifestationId],
            )
          ).rows[0]?.id
        : undefined;
      const representationId = asset
        ? (existingAsset ?? randomUUID())
        : ((group?.work_id === identity.id &&
          (workType === "audiobook" ||
            ["books", "comics", "ttrpg"].includes(group.module))
            ? group.representation_id
            : null) ?? randomUUID());
      if (!matched.workId)
        await db
          .insert(
            workType === "album"
              ? schema.albums
              : workType === "audiobook"
                ? schema.audiobooks
                : schema.books,
          )
          .values({
            ...identity,
            title:
              (sourceBibliographicTitle(group) ? undefined : group?.title) ??
              String(
                workType === "album"
                  ? (values.metadata!.album ?? values.metadata!.title)
                  : values.metadata!.title,
              ),
          });
      if (!matched.expressionId)
        await db
          .insert(schema.creativeWorkExpressions)
          .values({ id: expressionId, workType, workId: identity.id });
      if (!matched.manifestationId)
        await db.insert(schema.creativeWorkManifestations).values({
          id: manifestationId,
          expressionId,
          externalIdType: matched.releaseId
            ? "musicbrainz_release"
            : matched.isbn
              ? "isbn"
              : undefined,
          externalId: matched.releaseId ?? matched.isbn,
        });
      if (
        asset ? !existingAsset : representationId !== group?.representation_id
      )
        await db.insert(schema.representations).values({
          id: representationId,
          manifestationId,
          format: asset ? "companion" : String(values.validation!.format),
          domainModule:
            workType === "album"
              ? "music"
              : workType === "audiobook"
                ? "audiobooks"
                : "books",
        });
      const stored = values.storage!;
      const fileId = await this.files.registerVerified(client, {
        id: randomUUID(),
        storageLocationId: String(stored.storageId),
        relativePath: String(stored.relativePath),
        size: Number(stored.size),
        checksum: stored.checksum ? String(stored.checksum) : null,
        sourceEvidence: stored.sourceEvidence as
          Record<string, unknown> | undefined,
        mediaType:
          typeof values.validation!.mediaType === "string"
            ? values.validation!.mediaType
            : null,
      });
      await db.insert(schema.representationFiles).values({
        representationId,
        fileId,
        role: group?.role ?? "content",
        sortOrder: group
          ? (group.disc_number ?? Number(values.metadata!.discNumber ?? 0)) *
              1000000 +
            (group.track_number ??
              Number(values.metadata!.trackNumber ?? group.position)) *
              1000 +
            group.position
          : 0,
      });
      if (workType === "album" && (!group || group.role === "content"))
        await publishMusicTrack(db as unknown as Database, {
          albumId: identity.id,
          representationId,
          metadata: values.metadata!,
          disc: group?.disc_number ?? undefined,
          track: group?.track_number ?? undefined,
          newAlbum: !matched.workId,
          artists: group?.definition.artists,
        });
      if (group?.role === "artwork") {
        const table =
          workType === "album"
            ? "albums"
            : workType === "book"
              ? "books"
              : "audiobooks";
        await client.query(
          `UPDATE ${table} SET cover_file_id=$2 WHERE id=$1 AND cover_file_id IS NULL AND NOT EXISTS(SELECT 1 FROM field_overrides WHERE subject_type=$3 AND subject_id=$1 AND field IN ('coverFileId','cover_file_id','cover'))`,
          [identity.id, fileId, workType],
        );
      }
      if (workType === "audiobook" || workType === "album")
        await db.insert(schema.fileTechnicalMetadata).values({
          id: randomUUID(),
          fileId,
          extractor:
            group?.role && group.role !== "content"
              ? "feylore.companion"
              : workType === "album"
                ? "feylore.music.tags"
                : "feylore.audio.tags",
          payload: values.metadata!,
        });
      const authors = values.metadata!.authors as string[];
      for (const [sortOrder, name] of matched.workId || workType === "album"
        ? []
        : authors.entries()) {
        if (workType === "audiobook")
          await db.insert(schema.audiobookAuthors).values({
            id: randomUUID(),
            audiobookId: identity.id,
            name,
            sortOrder,
          });
        else
          await db
            .insert(schema.bookAuthors)
            .values({ id: randomUUID(), bookId: identity.id, name, sortOrder });
      }
      if (workType === "audiobook" && !matched.workId) {
        for (const [sortOrder, name] of (
          (values.metadata!.narrators as string[] | undefined) ?? []
        ).entries())
          await db.insert(schema.audiobookNarrators).values({
            id: randomUUID(),
            audiobookId: identity.id,
            name,
            sortOrder,
          });
        for (const name of (values.metadata!.subjects as
          string[] | undefined) ?? [])
          await db
            .insert(schema.audiobookGenres)
            .values({ id: randomUUID(), audiobookId: identity.id, name });
      }
      const item = (
        await client.query(
          "SELECT submitted_by_user_id FROM ingest_items WHERE id=$1",
          [id],
        )
      ).rows[0];
      if (item.submitted_by_user_id)
        await db
          .insert(schema.libraryMemberships)
          .values({
            userId: item.submitted_by_user_id,
            targetType: workType,
            targetId: identity.id,
          })
          .onConflictDoNothing();
      if (!matched.workId && workType !== "album")
        await new PostgresSearchIndex(db as unknown as Database).upsert({
          entityType: workType,
          entityId: identity.id,
          title: group?.title ?? String(values.metadata!.title),
          body: authors.join(" "),
        });
      await client.query(
        "UPDATE ingestion_publication_intents SET state='indexed',work_type=$3,work_id=$2 WHERE item_id=$1",
        [id, identity.id, workType],
      );
      await client.query(
        "UPDATE ingest_items SET work_type=$5,work_id=$2,file_id=$3,publication_state='published',execution_state='settled',destination_relative_path=$4 WHERE id=$1",
        [id, identity.id, fileId, stored.relativePath, workType],
      );
      await client.query(
        "UPDATE ingestion_transfer_intents SET state='registered' WHERE item_id=$1",
        [id],
      );
      const embedded = values.metadata!.artwork as
        { artifactId?: string } | undefined;
      let artwork: Record<string, unknown> | undefined;
      if (
        (workType === "album" || workType === "audiobook") &&
        embedded?.artifactId &&
        (!group || group.role === "content")
      )
        artwork = await registerOptionalEmbeddedArtwork(
          client,
          id,
          embedded.artifactId,
          {
            workType,
            workId: identity.id,
            expressionId,
            manifestationId,
            representationId,
          },
          group?.definition.artists.length
            ? group.definition.artists
            : ((values.metadata!.authors as string[]) ?? []),
        );
      await this.queueCleanup(client, id);
      await publishTtrpgContext(client, id, identity.id);
      await this.finishGroup(client, id, {
        workId: identity.id,
        expressionId,
        manifestationId,
        representationId,
      });
      if (ownsTransaction) await client.query("COMMIT");
      return { workId: identity.id, ...(artwork ? { artwork } : {}) };
    } catch (error) {
      if (ownsTransaction) await client.query("ROLLBACK");
      throw error;
    } finally {
      if (ownsTransaction) client.release();
    }
  }
}
