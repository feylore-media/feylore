import { ProcessingDestinationResolver } from "../processing/destination-resolver.js";
import { deliverIngestionReports } from "../notifications/sources/ingestion-report.js";
import type { NotificationService } from "../notifications/service.js";
import { eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import path from "node:path";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { Readable } from "node:stream";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { AppConfig } from "../../config.js";
import type { JobService } from "../jobs/service.js";
import { generateId } from "../../security/crypto.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../../shared/errors.js";
import { authorizeIntake } from "./intake-authorization.js";
import { isPathContainedInRoot } from "../../security/paths.js";
import {
  INGEST_TEMP_FILE_PATTERNS,
  INGEST_UPLOAD_STAGING_PREFIX,
} from "../../../shared/ingest.js";
import { IngestItemService } from "./item-service.js";
import { IngestPipelineService } from "./pipeline.js";
import type { FileService } from "../files/service.js";
import type { LibraryService } from "../libraries/service.js";
import type { ProcessingPolicyResolver } from "../processing/policy-resolver.js";
import { IngestWatcher } from "./watcher.js";
import { recoverIncompleteIngestItems } from "./recovery.js";
import type { CapabilityRegistry } from "./capability-registry.js";
import type { MetadataService } from "../metadata/service.js";
import type { EnrichmentModule } from "../../../shared/metadata-enrichment.js";
import { SystemSettingsService } from "../settings/system-service.js";
import {
  discoverAutomaticGroup,
  probeGroupingMetadata,
  type GroupPlan,
} from "./automatic-groups.js";
import type { GroupDefinition } from "../../../shared/ingestion-groups.js";
import { IngestionStateService } from "./state-service.js";
import {
  eligibleFormat,
  formatCandidate,
  libraryFormatModule,
  MEDIA_FORMAT_POLICY_VERSION,
  type FormatModule,
} from "../../../shared/media-formats.js";
import {
  IngestionGroupService,
  watchedGroup,
  groupBinding,
} from "./group-service.js";

export class IngestService {
  readonly items: IngestItemService;
  private pipeline: IngestPipelineService | null = null;
  private reconciliationTimer?: ReturnType<typeof setInterval>;
  private reconciliation?: Promise<void>;
  private watcher: IngestWatcher | null = null;

  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly jobs: JobService,
    private readonly files: FileService,
    private readonly libraries: LibraryService,
    private readonly processingPolicyResolver: ProcessingPolicyResolver,
    readonly capabilities: CapabilityRegistry,
    private readonly metadata: MetadataService,
    private readonly notifications?: NotificationService,
  ) {
    this.items = new IngestItemService(db);
  }

  getPipeline(): IngestPipelineService {
    if (!this.pipeline) {
      this.pipeline = new IngestPipelineService(
        this.items,
        this.files,
        this.db,
        this.config,
        this.capabilities,
        this.metadata,
      );
    }
    return this.pipeline;
  }

  private async resolveWatchedGroup(
    item: NonNullable<Awaited<ReturnType<IngestItemService["getById"]>>>,
  ) {
    const root = await this.getRoot(item.sourceIngestRootId!);
    if (
      !root.enabled ||
      root.ownerUserId !== item.submittedByUserId ||
      root.defaultLibraryId !== item.targetLibraryId ||
      root.storageLocationId !== item.sourceStorageLocationId
    )
      throw new ValidationError("Watched intake authorization revoked");
    const library = await authorizeIntake(
      this.db,
      root.ownerUserId,
      root.defaultLibraryId,
    );
    await this.files.loadStorageLocations();
    const adapter = this.files
      .getStorageService()
      .getAdapter(root.storageLocationId);
    let recorded = (
      await this.db.$client.query(
        "SELECT evidence FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='intake-source'",
        [item.id],
      )
    ).rows[0]?.evidence;
    const module = libraryFormatModule(library)!;
    const selected = await this.processingPolicyResolver.getEffectivePolicy(
      module === "ttrpg" ? "books" : module,
      item.originalFilename,
      item.sourceStorageLocationId,
    );
    const policy = recorded?.processingPolicy ?? selected.policy;
    if (!recorded) {
      await new IngestionStateService(this.db).artifact(item.id, {
        key: "intake-source",
        owner: "source",
        lifecycle: "observed",
        storageId: item.sourceStorageLocationId,
        relativePath: item.sourcePath,
        checksum: item.sourceChecksum ?? undefined,
        size: item.sourceSize ?? undefined,
        evidence: {
          processingPolicy: policy,
          profile: selected.profile,
          enrichmentOverride: selected.enrichment,
        },
      });
      recorded = { processingPolicy: policy };
    }
    const explicit = await watchedGroup(adapter, item.sourcePath);
    let plan: GroupPlan | undefined = explicit ?? recorded?.groupPlan;
    if (!plan) {
      if (policy.automaticGrouping === false) return;
      const roots = (
        await this.db.$client.query(
          "SELECT r.owner_user_id,r.default_library_id,s.root_path FROM ingest_roots r JOIN storage_locations s ON s.id=r.storage_location_id WHERE r.enabled LIMIT 257",
        )
      ).rows;
      const boundaries = await Promise.all(
        roots.map(async (r) => ({
          ...r,
          base: await fs
            .realpath(r.root_path)
            .catch(() => path.resolve(r.root_path)),
        })),
      );
      const discovered =
        roots.length > 256
          ? { review: "authorization_scope_limit" }
          : await discoverAutomaticGroup({
              adapter,
              module,
              relativePath: item.sourcePath,
              allowed: async (relative) => {
                const full = await adapter.resolve(relative);
                return (
                  !boundaries.some(
                    (r) =>
                      isPathContainedInRoot(r.base, full) &&
                      (r.owner_user_id !== root.ownerUserId ||
                        r.default_library_id !== library.id),
                  ) &&
                  !(await this.files.isReservedDestination(
                    root.storageLocationId,
                    relative,
                  ))
                );
              },
              probe: (relative, filename) =>
                probeGroupingMetadata(
                  this.capabilities,
                  adapter,
                  relative,
                  filename,
                  module,
                ),
            });
      if (discovered && "review" in discovered) {
        // An observed copy of already published bytes is an identity decision,
        // not evidence of an unordered additional audiobook track.
        if (
          discovered.review === "member_order_ambiguous" &&
          policy.identityHashing !== "disabled" &&
          (await this.hasPublishedSourceMatch(item, module))
        )
          return;
        await this.db.$client.query(
          "UPDATE ingestion_artifacts SET evidence=evidence||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
          [item.id, { groupingReview: discovered.review }],
        );
        return;
      }
      plan = discovered;
    }
    if (!plan) return;
    const groups = new IngestionGroupService(this.db);
    const scope = `root:${root.id}:${plan.scope}`;
    let definition = plan.definition;
    const groupId = (
      await this.db.$client.query(
        "SELECT id FROM ingestion_groups WHERE owner_id=$1 AND library_id=$2 AND module=$3 AND source_scope=$4 AND group_key=$5",
        [
          root.ownerUserId,
          library.id,
          definition.module,
          scope,
          definition.key,
        ],
      )
    ).rows[0]?.id;
    for (const member of definition.members.filter(
      (m) => m.required && m.role === "content",
    )) {
      const memberPath = path.posix.join(
        plan.scope === "." ? "" : plan.scope,
        member.name,
      );
      const established = (
        await this.db.$client.query(
          "SELECT i.id,i.source_identity,i.source_ingest_root_id,gm.group_id FROM ingest_items i LEFT JOIN ingestion_group_members gm ON gm.item_id=i.id WHERE i.source_storage_location_id=$1 AND i.source_path=$2 AND i.submitted_by_user_id=$3 AND i.target_library_id=$4 AND i.id<>$5 AND (i.publication_state='published' OR EXISTS(SELECT 1 FROM job_runs j WHERE j.correlation_id=i.id)) ORDER BY i.created_at DESC LIMIT 1",
          [
            root.storageLocationId,
            memberPath,
            root.ownerUserId,
            library.id,
            item.id,
          ],
        )
      ).rows[0];
      const changedObservation =
        definition.inference &&
        memberPath === item.sourcePath &&
        established?.source_ingest_root_id === root.id &&
        established.source_identity !== item.sourceIdentity;
      if (
        established &&
        established.group_id !== groupId &&
        !changedObservation
      ) {
        await this.db.$client.query(
          "UPDATE ingestion_artifacts SET evidence=evidence||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
          [item.id, { groupingReview: "established_primary_requires_review" }],
        );
        return;
      }
    }
    if (definition.inference) {
      const old = (
        await this.db.$client.query(
          "SELECT definition FROM ingestion_groups WHERE owner_id=$1 AND library_id=$2 AND module=$3 AND source_scope=$4 AND group_key=$5",
          [
            root.ownerUserId,
            library.id,
            definition.module,
            scope,
            definition.key,
          ],
        )
      ).rows[0]?.definition as GroupDefinition | undefined;
      if (old)
        definition = {
          ...old,
          members: [
            ...old.members,
            ...definition.members.filter(
              (m) =>
                !old.members.some(
                  (p) =>
                    p.name.normalize("NFC").toLowerCase() ===
                    m.name.normalize("NFC").toLowerCase(),
                ),
            ),
          ],
        };
    }
    const frozen = { ...plan, definition };
    await this.db.$client.query(
      "UPDATE ingestion_artifacts SET evidence=(evidence-'groupingReview')||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
      [item.id, { groupPlan: frozen }],
    );
    const id = await groups.define(
      root.ownerUserId!,
      library.id,
      scope,
      definition,
      !!definition.inference,
    );
    await this.db.$client.query(
      "UPDATE ingestion_artifacts SET evidence=(evidence-'groupingReview')||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
      [item.id, { groupPlan: frozen, group: { id, name: plan.memberName } }],
    );
    await groups.attach(id, item.id, root.ownerUserId!, plan.memberName);
    // A companion observed before its primary is retried only after a fresh,
    // unambiguous plan binds that exact authorized source. Manual reviews stay put.
    if (definition.inference)
      for (const member of definition.members.filter(
        (m) => m.role !== "content" && !m.required,
      )) {
        const sourcePath = path.posix.join(
          plan.scope === "." ? "" : plan.scope,
          member.name,
        );
        const peers = (
          await this.db.$client.query(
            "SELECT id FROM ingest_items i WHERE source_storage_location_id=$1 AND source_path=$2 AND source_ingest_root_id=$3 AND submitted_by_user_id=$4 AND target_library_id=$5 AND publication_state='unpublished' AND error='automatic_grouping:unmatched_or_ambiguous_companion' AND NOT EXISTS(SELECT 1 FROM job_runs j WHERE j.correlation_id=i.id) LIMIT 1",
            [
              root.storageLocationId,
              sourcePath,
              root.id,
              root.ownerUserId,
              library.id,
            ],
          )
        ).rows;
        for (const peer of peers) {
          await groups.attach(id, peer.id, root.ownerUserId!, member.name);
          await this.db.$client.query(
            "UPDATE ingestion_artifacts SET evidence=(evidence-'groupingReview')||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
            [
              peer.id,
              {
                groupPlan: { ...frozen, memberName: member.name },
                group: { id, name: member.name },
              },
            ],
          );
          await this.items.retry(peer.id);
          await this.enqueueProcess(peer.id);
        }
      }
  }

  private async hasPublishedSourceMatch(
    item: NonNullable<Awaited<ReturnType<IngestItemService["getById"]>>>,
    module: FormatModule,
  ) {
    if (!item.sourceChecksum) return false;
    const workType =
      module === "audiobooks"
        ? "audiobook"
        : module === "music"
          ? "album"
          : module === "movies"
            ? "movie"
            : module === "tv"
              ? "tv_episode"
              : module === "podcasts"
                ? "podcast_episode"
                : "book";
    return !!(
      await this.db.$client.query(
        "SELECT id FROM ingest_items WHERE submitted_by_user_id=$1 AND target_library_id=$2 AND source_checksum=$3 AND publication_state='published' AND work_type=$4 AND file_id IS NOT NULL LIMIT 1",
        [
          item.submittedByUserId,
          item.targetLibraryId,
          item.sourceChecksum,
          workType,
        ],
      )
    ).rowCount;
  }

  private async resolveUploadGroup(
    item: NonNullable<Awaited<ReturnType<IngestItemService["getById"]>>>,
  ) {
    const batch = item.sourceIdentity.match(/^upload:([0-9a-f-]{36}):/i)?.[1];
    if (!batch) return;
    const library = await authorizeIntake(
      this.db,
      item.submittedByUserId,
      item.targetLibraryId,
    );
    const module = libraryFormatModule(library)!;
    const recorded =
      (
        await this.db.$client.query(
          "SELECT evidence FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='intake-source'",
          [item.id],
        )
      ).rows[0]?.evidence ?? {};
    const selected = await this.processingPolicyResolver.getEffectivePolicy(
      module === "ttrpg" ? "books" : module,
      item.originalFilename,
      item.sourceStorageLocationId,
    );
    const hasRecordedPolicy = Object.hasOwn(recorded, "processingPolicy");
    const policy = hasRecordedPolicy
      ? recorded.processingPolicy
      : selected.policy;
    await this.db.$client.query(
      "UPDATE ingestion_artifacts SET evidence=evidence||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
      [
        item.id,
        {
          processingPolicy: policy,
          profile: hasRecordedPolicy ? recorded.profile : selected.profile,
          enrichmentOverride: hasRecordedPolicy
            ? recorded.enrichmentOverride
            : selected.enrichment,
        },
      ],
    );
    if (policy.automaticGrouping === false) return;
    await this.files.loadStorageLocations();
    const adapter = this.files
      .getStorageService()
      .getAdapter(item.sourceStorageLocationId);
    const peers = (
      await this.db.$client.query(
        "SELECT id,source_path,original_filename FROM ingest_items WHERE source_identity LIKE $1 AND submitted_by_user_id=$2 AND target_library_id=$3 AND source_storage_location_id=$4 ORDER BY created_at LIMIT 129",
        [
          `upload:${batch}:%`,
          item.submittedByUserId,
          library.id,
          item.sourceStorageLocationId,
        ],
      )
    ).rows;
    const owned = new Set(peers.map((p) => p.source_path));
    let plan: GroupPlan | { review: string } | undefined = recorded.groupPlan;
    if (!plan)
      plan = await discoverAutomaticGroup({
        adapter,
        module,
        relativePath: item.sourcePath,
        boundary: path.posix.dirname(item.sourcePath),
        candidates: peers.map((p) => ({
          source: p.source_path,
          name: p.original_filename,
        })),
        allowed: async (relative) => owned.has(relative),
        probe: (relative, filename) =>
          probeGroupingMetadata(
            this.capabilities,
            adapter,
            relative,
            filename,
            module,
          ),
      });
    if (!plan) return;
    if (
      "review" in plan &&
      plan.review === "member_order_ambiguous" &&
      policy.identityHashing !== "disabled" &&
      (await this.hasPublishedSourceMatch(item, module))
    )
      return;
    if (
      "review" in plan ||
      new Set(
        peers.map((p) => p.original_filename.normalize("NFC").toLowerCase()),
      ).size !== peers.length
    ) {
      await this.db.$client.query(
        "UPDATE ingestion_artifacts SET evidence=evidence||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
        [
          item.id,
          {
            groupingReview:
              "review" in plan ? plan.review : "ambiguous_upload_names",
          },
        ],
      );
      return;
    }
    // Freeze before attachment so startup reconciliation can finish an interrupted intake.
    await this.db.$client.query(
      "UPDATE ingestion_artifacts SET evidence=evidence||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
      [item.id, { groupPlan: plan }],
    );
    const groups = new IngestionGroupService(this.db);
    const id = await groups.define(
      item.submittedByUserId!,
      library.id,
      `upload:${batch}`,
      plan.definition,
      true,
    );
    await this.db.$client.query(
      "UPDATE ingestion_artifacts SET evidence=(evidence-'groupingReview')||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
      [item.id, { group: { id, name: plan.memberName } }],
    );
    await groups.attach(id, item.id, item.submittedByUserId!, plan.memberName);
    for (const member of plan.definition.members.filter(
      (m) => !m.required && m.role !== "content",
    )) {
      const peer = peers.find(
        (p) => p.original_filename === member.name && p.id !== item.id,
      );
      if (
        !peer ||
        !(
          await this.db.$client.query(
            "SELECT id FROM ingest_items i WHERE id=$1 AND publication_state='unpublished' AND error='automatic_grouping:unmatched_or_ambiguous_companion' AND NOT EXISTS(SELECT 1 FROM job_runs j WHERE j.correlation_id=i.id)",
            [peer.id],
          )
        ).rowCount
      )
        continue;
      await groups.attach(id, peer.id, item.submittedByUserId!, member.name);
      await this.db.$client.query(
        "UPDATE ingestion_artifacts SET evidence=(evidence-'groupingReview')||$2::jsonb WHERE item_id=$1 AND artifact_key='intake-source'",
        [
          peer.id,
          {
            groupPlan: { ...plan, memberName: member.name },
            group: { id, name: member.name },
          },
        ],
      );
      await this.items.retry(peer.id);
      await this.enqueueProcess(peer.id);
    }
  }

  async enqueueProcess(ingestItemId: string) {
    let item = await this.items.getById(ingestItemId);
    if (!item) return;
    const recordedReview = (
      await this.db.$client.query(
        "SELECT evidence->>'groupingReview' reason FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='intake-source'",
        [item.id],
      )
    ).rows[0]?.reason;
    if (
      !item.policySnapshot &&
      (!recordedReview || item.retryCount > 0) &&
      !(await groupBinding(this.db.$client, item.id))
    ) {
      try {
        await authorizeIntake(
          this.db,
          item.submittedByUserId,
          item.targetLibraryId,
        );
        const groups = new IngestionGroupService(this.db);
        const requested = (
          await this.db.$client.query(
            "SELECT evidence->'group' requested FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='intake-source'",
            [item.id],
          )
        ).rows[0]?.requested;
        if (requested)
          await groups.attach(
            String(requested.id),
            item.id,
            item.submittedByUserId!,
            String(requested.name),
          );
        else if (item.sourceKind === "filesystem" && item.sourceIngestRootId) {
          const root = await this.getRoot(item.sourceIngestRootId);
          if (
            !root.enabled ||
            root.ownerUserId !== item.submittedByUserId ||
            root.defaultLibraryId !== item.targetLibraryId ||
            root.storageLocationId !== item.sourceStorageLocationId
          )
            throw new ValidationError("Watched intake authorization revoked");
          await this.resolveWatchedGroup(item);
        } else if (item.sourceKind === "upload")
          await this.resolveUploadGroup(item);
        item = (await this.items.getById(item.id))!;
      } catch (error) {
        await this.items.update(item.id, {
          terminalState: "needs_attention",
          error: "Group membership requires review",
        });
        await this.db
          .update(schema.ingestItems)
          .set({ executionState: "settled" })
          .where(eq(schema.ingestItems.id, item.id));
        throw error;
      }
    }
    const uploadBatch = item.sourceIdentity.match(
      /^upload:([0-9a-f-]{36}):/i,
    )?.[1];
    const library = item.targetLibraryId
      ? await this.libraries.getById(item.targetLibraryId)
      : null;
    const module =
      library?.contentType === "movies" || library?.contentType === "tv"
        ? library.contentType
        : library?.contentType === "music"
          ? "music"
          : library?.contentType === "audiobook"
            ? library.intendedDomain === "podcasts"
              ? "podcasts"
              : "audiobooks"
            : library?.intendedDomain === "comics"
              ? "comics"
              : "books";
    const intakeEvidence = (
      await this.db.$client.query(
        "SELECT evidence FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='intake-source'",
        [item.id],
      )
    ).rows[0]?.evidence;
    const hasRecordedPolicy = Object.hasOwn(
      intakeEvidence ?? {},
      "processingPolicy",
    );
    const selectedPolicy =
      await this.processingPolicyResolver.getEffectivePolicy(
        module,
        item.originalFilename,
        item.sourceStorageLocationId,
      );
    const processing = hasRecordedPolicy
      ? intakeEvidence?.processingPolicy
      : selectedPolicy.policy;
    const destinationId =
      processing.storage?.destinationStorageLocationId ??
      library?.storageLocationId;
    if (
      destinationId &&
      destinationId !== library?.storageLocationId &&
      !(
        await this.db.$client.query(
          "SELECT 1 FROM library_storage_locations WHERE library_id=$1 AND storage_location_id=$2",
          [library?.id, destinationId],
        )
      ).rowCount
    )
      throw new ValidationError(
        "Destination mount is not assigned to this library",
      );
    const destination = destinationId
      ? await this.db.query.storageLocations.findFirst({
          where: eq(schema.storageLocations.id, destinationId),
        })
      : null;
    const sourceLocation = await this.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.id, item.sourceStorageLocationId),
    });
    if (
      sourceLocation?.processingEnabled === false ||
      destination?.processingEnabled === false
    )
      throw new ValidationError("Mount processing is disabled");
    const reference =
      destination &&
      (destination.kind !== "managed" ||
        processing.storage?.operation === "reference");
    if (!reference && sourceLocation?.hashEnabled === false)
      throw new ValidationError(
        "Hash-disabled source requires reference-only ingestion",
      );
    if (
      reference &&
      (item.sourceKind !== "filesystem" ||
        item.sourceStorageLocationId !== destination.id)
    )
      throw new ValidationError(
        "Reference intake must originate in the destination mount",
      );
    if (reference)
      processing.identityHashing = destination.hashEnabled
        ? processing.identityHashing
        : "disabled";
    const retention = processing.storage?.retention ?? {
      mode: processing.originalRetention.enabled
        ? "archive"
        : processing.sourceRetirement === "delete-after-publication"
          ? "retire"
          : "preserve",
    };
    if (
      !processing.storage &&
      processing.originalRetention.enabled &&
      processing.originalRetention.archiveDestinationIntent
    ) {
      const locations = await this.db.$client.query(
        `SELECT s.id,s.name,s.root_path AS "rootPath",s.kind FROM storage_locations s
        WHERE s.kind='managed' AND (s.id=$1 OR EXISTS(SELECT 1 FROM library_storage_locations a WHERE a.library_id=$2 AND a.storage_location_id=s.id))`,
        [library?.storageLocationId, library?.id],
      );
      const resolved =
        new ProcessingDestinationResolver().resolveArchiveDestination(
          processing.originalRetention.archiveDestinationIntent,
          locations.rows,
        );
      if (!resolved.storageLocationId)
        throw new ValidationError(
          "Original archive destination is unresolved or ambiguous",
        );
      Object.assign(retention, {
        archiveStorageLocationId: resolved.storageLocationId,
      });
    }
    if (reference && retention.mode !== "preserve")
      throw new ValidationError("Reference sources must be preserved");
    const retire =
      !reference &&
      sourceLocation?.kind === "managed" &&
      libraryFormatModule(library ?? { contentType: null }) !== "ttrpg" &&
      ["retire", "period"].includes(retention.mode);
    if (
      ["retire", "period"].includes(retention.mode) &&
      (!retire ||
        !sourceLocation?.operations.move ||
        !sourceLocation.operations.delete)
    )
      throw new ValidationError(
        "Source retirement requires managed move and delete permissions",
      );
    if (
      processing.storage?.operation === "hardlink" &&
      (!destination?.operations.hardlink ||
        !sourceLocation?.operations.hardlink ||
        sourceLocation.kind === "read_only")
    )
      throw new ValidationError(
        "Hardlink requires explicit permission on both mounts",
      );
    const enrichmentModule = (
      library?.intendedDomain === "ttrpg" ? "ttrpg" : module
    ) as EnrichmentModule;
    const enrichmentOverride = hasRecordedPolicy
      ? intakeEvidence?.enrichmentOverride
      : selectedPolicy.enrichment;
    const enrichmentDefaults = enrichmentOverride
      ? (await this.metadata.enrichment?.settings())?.modules[enrichmentModule]
      : undefined;
    const enrichment = await this.metadata.enrichment?.intakePolicy(
      enrichmentModule,
      {
        userId: item.submittedByUserId,
        libraryId: item.targetLibraryId,
        rootId: item.sourceIngestRootId,
        batchId: item.batchId ?? uploadBatch ?? item.id,
      },
      enrichmentDefaults
        ? { ...enrichmentDefaults, ...enrichmentOverride }
        : undefined,
    );
    await new IngestionStateService(this.db).assignIntake(
      item.id,
      item.batchId ?? uploadBatch ?? item.id,
      item.submittedByUserId,
      {
        version: 1,
        formatPolicyVersion: MEDIA_FORMAT_POLICY_VERSION,
        module,
        eligibilityModule: library ? libraryFormatModule(library) : undefined,
        metadata: enrichment?.effectiveMode ?? "embedded-only",
        enrichment,
        storageMode: reference ? "reference" : "managed",
        destinationStorageId: destination?.id,
        derivativeStorageId:
          library?.organizationPolicy?.derivativeStorageLocationId,
        hashEnabled: destination?.hashEnabled ?? true,
        conversion: processing.conversion.enabled,
        enhancement:
          processing.readAlong?.enabled === true &&
          processing.readAlong.ctc?.automatic === true,
        retainOriginal: !retire,
        retirement: retire ? "delete-after-publication" : "preserve",
        sourceRetention: retention,
        destinationLibraryId: item.targetLibraryId,
        processing,
        profile: hasRecordedPolicy
          ? intakeEvidence?.profile
          : selectedPolicy.profile,
        authorization: {
          ownerId: item.submittedByUserId,
          libraryId: item.targetLibraryId,
          rootId: item.sourceIngestRootId,
        },
      },
    );
    if (!uploadBatch)
      await new IngestionStateService(this.db).closeBatch(
        item.batchId ?? item.id,
      );
    const review = (
      await this.db.$client.query(
        "SELECT evidence->>'groupingReview' reason FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='intake-source'",
        [item.id],
      )
    ).rows[0]?.reason;
    if (review && !(await groupBinding(this.db.$client, item.id))) {
      await this.items.update(item.id, {
        terminalState: "needs_attention",
        error: "automatic_grouping:" + review,
      });
      await this.db.$client.query(
        "UPDATE ingest_items SET execution_state='settled' WHERE id=$1",
        [item.id],
      );
      return;
    }
    await this.jobs.execution.replenishIngestion();
  }

  async listRoots() {
    return this.db.select().from(schema.ingestRoots);
  }

  async importIndexedFiles(
    ownerId: string,
    libraryId: string,
    module: "books" | "audiobooks" | "music" | "movies" | "tv" | "podcasts",
    fileIds: string[],
  ) {
    const library = await authorizeIntake(this.db, ownerId, libraryId);
    const actualModule = libraryFormatModule(library);
    if (
      actualModule !== module &&
      !(module === "books" && ["comics", "ttrpg"].includes(actualModule ?? ""))
    )
      throw new ValidationError("Import destination module mismatch");
    const roots = await this.listRoots();
    const sources = [];
    // Validate all source authorities before dispatching any part of this request.
    for (const id of fileIds) {
      const file = await this.files.getFile(id);
      await this.files.requireLibraryAccess(ownerId, id);
      const root = roots.find(
        (r) =>
          r.enabled &&
          r.ownerUserId === ownerId &&
          r.defaultLibraryId === libraryId &&
          r.storageLocationId === file.storageLocationId,
      );
      if (!root)
        throw new ValidationError(
          "Indexed import requires an owned watched source for this destination; otherwise use browser upload",
        );
      sources.push({ file, root });
    }
    const itemIds: string[] = [];
    for (const { file, root } of sources) {
      const result = await this.reconcileFilesystemFile({
        ingestRootId: root.id,
        storageLocationId: file.storageLocationId,
        relativePath: file.relativePath,
        originalFilename: path.basename(file.relativePath),
      });
      itemIds.push(result.item.id);
    }
    return itemIds;
  }

  async getRoot(id: string) {
    const row = await this.db.query.ingestRoots.findFirst({
      where: eq(schema.ingestRoots.id, id),
    });
    if (!row) throw new NotFoundError("Ingest root not found");
    return row;
  }

  async createRoot(input: {
    name: string;
    storageLocationId: string;
    enabled?: boolean;
    recursive?: boolean;
    contentTypeHint?: string;
    defaultLibraryId?: string;
    ownerUserId?: string;
  }) {
    if (input.enabled !== false) {
      await authorizeIntake(
        this.db,
        input.ownerUserId ?? null,
        input.defaultLibraryId ?? null,
      );
      const location = await this.db.query.storageLocations.findFirst({
        where: eq(schema.storageLocations.id, input.storageLocationId),
      });
      if (!location || !location.processingEnabled)
        throw new ValidationError("Enabled source storage required");
      const real = await fs.realpath(location.rootPath);
      const others = await this.db
        .select()
        .from(schema.ingestRoots)
        .innerJoin(
          schema.storageLocations,
          eq(schema.ingestRoots.storageLocationId, schema.storageLocations.id),
        );
      for (const other of others) {
        let candidate = path.resolve(other.storage_locations.rootPath);
        // An offline unrelated mount must not prevent registering a valid source.
        // Keep its configured scope reserved even while canonical lookup is unavailable.
        try {
          candidate = await fs.realpath(candidate);
        } catch (error) {
          if (
            !["ENOENT", "ENOTDIR"].includes(
              (error as NodeJS.ErrnoException).code ?? "",
            )
          )
            throw error;
        }
        if (
          isPathContainedInRoot(real, candidate) ||
          isPathContainedInRoot(candidate, real)
        )
          throw new ValidationError("Watched roots must not overlap");
      }
    }
    const id = generateId();
    await this.db.insert(schema.ingestRoots).values({
      id,
      name: input.name,
      storageLocationId: input.storageLocationId,
      enabled: input.enabled ?? true,
      recursive: input.recursive ?? true,
      contentTypeHint: input.contentTypeHint,
      defaultLibraryId: input.defaultLibraryId,
      ownerUserId: input.ownerUserId,
    });
    await this.reloadWatcher();
    return id;
  }

  async updateRoot(
    id: string,
    patch: Partial<{
      name: string;
      enabled: boolean;
      recursive: boolean;
      contentTypeHint: string | null;
      defaultLibraryId: string | null;
      ownerUserId: string | null;
    }>,
  ) {
    const root = await this.getRoot(id);
    if (patch.enabled ?? root.enabled)
      await authorizeIntake(
        this.db,
        patch.ownerUserId === undefined ? root.ownerUserId : patch.ownerUserId,
        patch.defaultLibraryId === undefined
          ? root.defaultLibraryId
          : patch.defaultLibraryId,
      );
    await this.db
      .update(schema.ingestRoots)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.ingestRoots.id, id));
    await this.reloadWatcher();
  }

  async deleteRoot(id: string) {
    await this.getRoot(id);
    await this.db
      .delete(schema.ingestRoots)
      .where(eq(schema.ingestRoots.id, id));
    await this.reloadWatcher();
  }

  async reloadWatcher() {
    if (!this.watcher) return;
    await this.watcher.stop();
    await this.watcher.start();
  }

  isTempFile(filename: string): boolean {
    return INGEST_TEMP_FILE_PATTERNS.some((re) => re.test(filename));
  }

  async reconcileFilesystemFile(params: {
    ingestRootId: string;
    storageLocationId: string;
    relativePath: string;
    originalFilename: string;
    checksum?: string;
    size?: number;
    mtime?: Date;
  }) {
    const root = await this.getRoot(params.ingestRootId);
    if (!root.enabled || root.storageLocationId !== params.storageLocationId)
      throw new ValidationError("Watched source mismatch");
    const library = await authorizeIntake(
      this.db,
      root.ownerUserId,
      root.defaultLibraryId,
    );
    if (
      await this.files.isReservedDestination(
        params.storageLocationId,
        params.relativePath,
      )
    )
      throw new ValidationError(
        "Reserved destination is not eligible for intake",
      );
    await this.files.loadStorageLocations();
    const adapter = this.files
      .getStorageService()
      .getAdapter(root.storageLocationId);
    const full = await adapter.resolve(params.relativePath);
    if (!root.recursive && params.relativePath.includes("/"))
      throw new ValidationError("Recursive intake disabled");
    const destination = this.files
      .getStorageService()
      .getAdapter(library.storageLocationId!);
    if (destination.kind === "managed" && !adapter.hashEnabled)
      throw new ValidationError(
        "Hash-disabled source requires reference-only ingestion",
      );
    const sourceRoot = await fs.realpath(
      path.dirname(await adapter.resolve("placeholder")),
    );
    const destinationRoot = await fs.realpath(
      path.dirname(await destination.resolve("placeholder")),
    );
    if (
      destination.kind === "managed" &&
      (isPathContainedInRoot(sourceRoot, destinationRoot) ||
        isPathContainedInRoot(destinationRoot, sourceRoot))
    )
      throw new ValidationError(
        "Intake and managed destination must not overlap",
      );
    const before = await fs.stat(full);
    if (!before.isFile() || before.size === 0)
      throw new ValidationError("Stable regular file required");
    if (before.size > this.config.INGEST_ARCHIVE_MAX_BYTES)
      throw new ValidationError("Intake file size limit");
    await delay(this.config.INGEST_STABILITY_MS);
    if (
      destination.kind !== "managed" &&
      root.storageLocationId !== library.storageLocationId
    )
      throw new ValidationError("Reference intake requires the library mount");
    const hash = adapter.hashEnabled ? createHash("sha256") : null;
    if (hash)
      for await (const chunk of createReadStream(full)) hash.update(chunk);
    const after = await fs.stat(full);
    if (
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      before.ino !== after.ino
    )
      throw new ValidationError("Source is still changing");
    const checksum = hash?.digest("hex");
    const canonical = await fs.realpath(full);
    const key = createHash("sha256")
      .update(
        process.platform === "win32" ? canonical.toLowerCase() : canonical,
      )
      .digest("hex");
    const observation = `${after.dev}:${after.ino}:${after.birthtimeMs}:${after.size}:${after.mtimeMs}:${after.ctimeMs}`;
    const sourceIdentity = `fs:${key}:${checksum ?? observation}`;

    const result = await this.items.reconcileDiscovered({
      sourceKind: "filesystem",
      sourceIdentity,
      sourcePath: params.relativePath,
      sourceStorageLocationId: params.storageLocationId,
      sourceIngestRootId: params.ingestRootId,
      originalFilename: params.originalFilename,
      sourceChecksum: checksum,
      sourceSize: after.size,
      sourceMtime: after.mtime,
      submittedByUserId: root.ownerUserId,
      targetLibraryId: root.defaultLibraryId,
    });

    // The original observation owns its batch/group and source authorization.
    // A repeated event or a newly overlapping root cannot regroup settled work.
    if (!result.enqueued) {
      if (
        result.item.error?.startsWith("automatic_grouping:") &&
        (await watchedGroup(adapter, params.relativePath))
      ) {
        await this.resolveWatchedGroup(
          (await this.items.getById(result.item.id))!,
        );
        await this.items.retry(result.item.id);
        await this.enqueueProcess(result.item.id);
        return {
          ...result,
          item: (await this.items.getById(result.item.id))!,
          enqueued: true,
        };
      }
      return result;
    }
    try {
      await this.resolveWatchedGroup(result.item);
    } catch (error) {
      await this.items.update(result.item.id, {
        terminalState: "needs_attention",
        error: "Group membership requires review",
      });
      await this.db
        .update(schema.ingestItems)
        .set({ executionState: "settled" })
        .where(eq(schema.ingestItems.id, result.item.id));
      throw error;
    }

    if (result.enqueued) {
      await this.enqueueProcess(result.item.id);
    }

    return result;
  }

  async reconcileUpload(params: {
    uploadId: string;
    storageLocationId: string;
    relativePath: string;
    originalFilename: string;
    size: number;
    checksum: string;
    userId?: string;
    targetLibraryId?: string;
    presetId?: string;
    quickImport?: boolean;
    clientFileId?: string;
    expectedPolicyRevision?: { id: string; version: number } | null;
    resolvedPolicy?: Awaited<
      ReturnType<ProcessingPolicyResolver["getEffectivePolicy"]>
    >;
    groupId?: string;
    memberName?: string;
  }) {
    const sourceIdentity = this.items.buildSourceIdentity({
      sourceKind: "upload",
      uploadId: params.uploadId,
      relativePath: params.clientFileId
        ? `client:${params.clientFileId}`
        : params.relativePath,
    });

    if (params.clientFileId) {
      const prior = await this.db.$client.query<{
        id: string;
        submitted_by_user_id: string;
        target_library_id: string | null;
        source_checksum: string | null;
        profile: { id?: string; version?: number } | null;
      }>(
        `SELECT i.id,i.submitted_by_user_id,i.target_library_id,i.source_checksum,
          a.evidence->'profile' AS profile
        FROM ingest_items i LEFT JOIN ingestion_artifacts a
          ON a.item_id=i.id AND a.artifact_key='intake-source'
        WHERE i.source_identity=$1 LIMIT 1`,
        [sourceIdentity],
      );
      if (prior.rowCount) {
        const existing = prior.rows[0]!;
        if (
          existing.submitted_by_user_id !== params.userId ||
          existing.target_library_id !== params.targetLibraryId ||
          existing.source_checksum !== params.checksum ||
          (existing.profile?.id ?? null) !==
            (params.expectedPolicyRevision?.id ?? null) ||
          (existing.profile?.version ?? null) !==
            (params.expectedPolicyRevision?.version ?? null)
        )
          throw new ConflictError(
            "Upload retry identity conflicts with an earlier file submission",
          );
        const item = await this.items.getById(existing.id);
        if (!item) throw new Error("Existing upload item disappeared");
        return { item, created: false, enqueued: false };
      }
    }

    const group = params.groupId
      ? await new IngestionGroupService(this.db).read(
          params.groupId,
          params.userId!,
        )
      : null;
    if (
      group &&
      params.targetLibraryId &&
      group.library_id !== params.targetLibraryId
    )
      throw new Error("Group destination mismatch");
    const defaultLibrary = group
      ? await this.libraries.getById(group.library_id)
      : params.targetLibraryId
        ? await this.libraries.getById(params.targetLibraryId)
        : await this.libraries.getDefaultBookLibrary();
    await authorizeIntake(
      this.db,
      params.userId ?? null,
      defaultLibrary?.id ?? null,
    );
    const destination = defaultLibrary?.storageLocationId
      ? await this.db.query.storageLocations.findFirst({
          where: eq(
            schema.storageLocations.id,
            defaultLibrary.storageLocationId,
          ),
        })
      : null;
    if (destination?.kind !== "managed")
      throw new ValidationError(
        "Browser uploads require managed destination storage",
      );

    const routeModule = defaultLibrary
      ? libraryFormatModule(defaultLibrary)
      : null;
    const processingModule = routeModule === "ttrpg" ? "books" : routeModule;
    const selectedPolicy = processingModule
      ? (params.resolvedPolicy ??
        (params.presetId
          ? await this.processingPolicyResolver.getEffectivePolicy(
              processingModule,
              params.originalFilename,
              params.storageLocationId,
              params.presetId,
            )
          : {
              policy:
                await this.processingPolicyResolver.getPolicyForModule(
                  processingModule,
                ),
              profile: null,
              enrichment: null,
            }))
      : null;
    const quickImport = params.quickImport ?? false;
    const processingPolicy = selectedPolicy
      ? {
          ...selectedPolicy.policy,
          ...(quickImport
            ? {
                metadataProcessingEnabled: true,
                conversion: { enabled: false, target: null },
                readAlong: {
                  ...selectedPolicy.policy.readAlong,
                  enabled: false,
                },
                originalRetention: {
                  enabled: false,
                  archiveFormat: "tar.gz" as const,
                  archiveDestinationIntent: null,
                },
                ...(selectedPolicy.policy.storage
                  ? {
                      storage: {
                        ...selectedPolicy.policy.storage,
                        operation:
                          selectedPolicy.policy.storage.operation === "move"
                            ? ("copy" as const)
                            : selectedPolicy.policy.storage.operation,
                        retention: {
                          ...selectedPolicy.policy.storage.retention,
                          mode: "preserve" as const,
                        },
                      },
                    }
                  : {}),
                sourceRetirement: "preserve" as const,
              }
            : {}),
        }
      : undefined;
    const enrichmentModule = (
      defaultLibrary?.intendedDomain === "ttrpg" ? "ttrpg" : routeModule
    ) as EnrichmentModule | null;
    const enrichmentSettings = await this.metadata.enrichment?.settings();
    const configuredEnrichment = enrichmentModule
      ? (selectedPolicy?.enrichment ??
        enrichmentSettings?.modules[enrichmentModule])
      : undefined;
    const enrichmentOverride = quickImport
      ? {
          ...(configuredEnrichment ?? {
            bulkThreshold: 500,
            requiredIdentity: ["title"] as string[],
            desiredFields: [] as string[],
          }),
          mode: "embedded-only" as const,
          bulkMode: "embedded-only" as const,
        }
      : configuredEnrichment;

    const client = await this.db.$client.connect();
    let result: Awaited<ReturnType<IngestItemService["reconcileDiscovered"]>>;
    try {
      await client.query("BEGIN");
      const intakeDb = drizzle(client, { schema }) as unknown as Database;
      result = await new IngestItemService(intakeDb).reconcileDiscovered({
        sourceKind: "upload",
        sourceIdentity,
        sourcePath: params.relativePath,
        sourceStorageLocationId: params.storageLocationId,
        originalFilename: params.originalFilename,
        sourceChecksum: params.checksum,
        sourceSize: params.size,
        submittedByUserId: params.userId,
        targetLibraryId: defaultLibrary?.id,
      });
      await new IngestionStateService(intakeDb).artifact(result.item.id, {
        key: "intake-source",
        owner: "source",
        lifecycle: "observed",
        storageId: params.storageLocationId,
        relativePath: params.relativePath,
        checksum: params.checksum,
        size: params.size,
        evidence: {
          algorithm: "sha256",
          ...(processingPolicy
            ? {
                processingPolicy,
                profile: selectedPolicy?.profile,
                enrichmentOverride,
              }
            : {}),
          ...(params.groupId
            ? {
                group: {
                  id: params.groupId,
                  name: params.memberName ?? params.originalFilename,
                },
              }
            : {}),
        },
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (!result.enqueued) return result;

    if (params.groupId) {
      try {
        await new IngestionGroupService(this.db).attach(
          params.groupId,
          result.item.id,
          params.userId!,
          params.memberName ?? params.originalFilename,
        );
      } catch {
        await this.items.update(result.item.id, {
          terminalState: "needs_attention",
          error: "Group membership requires review",
        });
        await this.db
          .update(schema.ingestItems)
          .set({ executionState: "settled" })
          .where(eq(schema.ingestItems.id, result.item.id));
        result.enqueued = false;
      }
    }

    if (result.enqueued) {
      try {
        await this.enqueueProcess(result.item.id);
      } catch {
        // The committed intake is durable; startup reconciliation retries dispatch.
        void this.jobs.execution.logs.record(
          "error",
          "ingestion",
          "ingest.dispatch.enqueue-failed",
          { ingestItemId: result.item.id },
        );
      }
    }

    return result;
  }

  async uploadDestinations(
    filename: string,
    userId: string,
    groupId?: string,
    memberName?: string,
  ) {
    const candidate = formatCandidate(filename);
    const group = groupId
      ? await new IngestionGroupService(this.db).read(groupId, userId)
      : null;
    const groupDefinition = group?.definition as GroupDefinition | undefined;
    const requestedMemberName = (memberName ?? filename)
      .replaceAll("\\", "/")
      .replace(/^\.\//, "")
      .toLowerCase();
    const declaredMembers =
      groupDefinition?.members.filter(
        (member) =>
          member.name
            .replaceAll("\\", "/")
            .replace(/^\.\//, "")
            .toLowerCase() === requestedMemberName,
      ) ?? [];
    const declaredMember =
      declaredMembers.length === 1 ? declaredMembers[0] : undefined;
    const libraries = await this.libraries.list();
    const destinations = [];
    for (const library of libraries) {
      if (!library.enabled || !library.storageLocationId) continue;
      const module = libraryFormatModule(library);
      if (!module) continue;
      if (group) {
        if (library.id !== group.library_id) continue;
        if (!candidate || !declaredMember) continue;
        if (declaredMember.role === "content") {
          if (
            candidate.role !== "media" ||
            !eligibleFormat(filename, group.module as FormatModule)
          )
            continue;
        } else if (
          declaredMember.role === "asset"
            ? !(
                eligibleFormat(filename, group.module as FormatModule) ||
                candidate.role === "artwork"
              )
            : candidate.role !== declaredMember.role
        )
          continue;
      } else if (
        !candidate ||
        !["media", "transport"].includes(candidate.role) ||
        (candidate.role === "media" &&
          (!candidate.modules.includes(module as never) ||
            !eligibleFormat(filename, module)))
      )
        continue;
      try {
        const authorized = await authorizeIntake(this.db, userId, library.id);
        const storage = await this.db.query.storageLocations.findFirst({
          where: eq(schema.storageLocations.id, authorized.storageLocationId!),
        });
        if (
          !storage ||
          storage.kind !== "managed" ||
          !storage.processingEnabled ||
          !storage.operations.write
        )
          continue;
        destinations.push({ id: library.id, name: library.name, module });
      } catch {
        // Only destinations the current submitter can actually use are returned.
      }
    }
    return destinations;
  }

  async uploadRetryState(
    uploadId: string,
    clientFileId: string,
    userId: string,
  ) {
    const sourceIdentity = this.items.buildSourceIdentity({
      sourceKind: "upload",
      uploadId,
      relativePath: `client:${clientFileId}`,
    });
    const result = await this.db.$client.query<{
      id: string;
      submitted_by_user_id: string;
      target_library_id: string | null;
      original_filename: string;
      profile: { id?: string; version?: number } | null;
    }>(
      `SELECT i.id,i.submitted_by_user_id,i.target_library_id,i.original_filename,
        a.evidence->'profile' AS profile
      FROM ingest_items i LEFT JOIN ingestion_artifacts a
        ON a.item_id=i.id AND a.artifact_key='intake-source'
      WHERE i.source_identity=$1 LIMIT 1`,
      [sourceIdentity],
    );
    const retry = result.rows[0];
    if (!retry) return null;
    if (retry.submitted_by_user_id !== userId)
      throw new ConflictError("Upload retry identity is unavailable");
    return retry;
  }

  getUploadStagingDir(uploadId: string): string {
    return path.posix.join(INGEST_UPLOAD_STAGING_PREFIX, uploadId);
  }

  async getUploadStorageLocationId() {
    const root = path.resolve(this.config.STORAGE_ROOT);
    const locations = await this.db.select().from(schema.storageLocations);
    const location = locations.find(
      (row) => row.kind === "managed" && path.resolve(row.rootPath) === root,
    );
    if (!location) return null;
    // Browser intake belongs to configured application staging, never whichever
    // unrelated managed mount happens to appear first in a query.
    try {
      await this.files.getStorageService().getAdapter(location.id).resolve("");
    } catch {
      return null;
    }
    return location.id;
  }

  async storeUploadFile(params: {
    uploadId: string;
    filename: string;
    data?: Buffer;
    stream?: Readable;
    storageLocationId: string;
  }) {
    const safeName = path.basename(params.filename.replaceAll("\\", "/"));
    const relativePath = path.posix.join(
      this.getUploadStagingDir(params.uploadId),
      `${generateId()}${path.extname(safeName).toLowerCase()}`,
    );
    const adapter = this.files
      .getStorageService()
      .getAdapter(params.storageLocationId);
    adapter.assertWritable();
    const full = await adapter.resolve(relativePath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const file = await fs.open(full, "wx");
    const hash = createHash("sha256");
    let size = 0;
    try {
      for await (const chunk of params.stream ?? [
        params.data ?? Buffer.alloc(0),
      ]) {
        size += chunk.length;
        if (size > this.config.MAX_UPLOAD_BYTES)
          throw new ValidationError("Upload exceeds maximum file size");
        hash.update(chunk);
        await file.writeFile(chunk);
      }
      if ((params.stream as Readable & { truncated?: boolean })?.truncated)
        throw new ValidationError("Truncated upload");
      await file.sync();
    } catch (error) {
      await file.close();
      await fs.unlink(full);
      throw error;
    }
    await file.close();
    return { relativePath, checksum: hash.digest("hex"), size, safeName };
  }

  async discardUploadFile(storageLocationId: string, relativePath: string) {
    const adapter = this.files
      .getStorageService()
      .getAdapter(storageLocationId);
    const full = await adapter.resolve(relativePath);
    try {
      await fs.unlink(full);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  async startWorkerSideEffects() {
    await new IngestionStateService(this.db).recoverAbandonedAttempts();
    const reconcile = () =>
      (this.reconciliation ??= new IngestionStateService(this.db)
        .recoverAbandonedAttempts()
        .then(() =>
          new IngestionStateService(this.db).reconcileCleanupDispatch(),
        )
        .then(() =>
          recoverIncompleteIngestItems(this.items, (id) =>
            this.enqueueProcess(id),
          ),
        )
        .then(() =>
          this.notifications
            ? deliverIngestionReports(this.db, this.notifications)
            : undefined,
        )
        .finally(() => {
          this.reconciliation = undefined;
        }));
    await reconcile();
    this.reconciliationTimer = setInterval(() => {
      void reconcile().catch(
        () =>
          void this.jobs.execution.logs.record(
            "error",
            "ingestion",
            "ingest.dispatch.reconcile-failed",
          ),
      );
    }, 5000);
    this.watcher = new IngestWatcher(
      this,
      this.db,
      this.files,
      this.config.INGEST_RECONCILE_MS,
      this.jobs.execution.logs,
    );
    await this.watcher.start();
  }

  async stopWorkerSideEffects() {
    clearInterval(this.reconciliationTimer);
    await this.reconciliation;
    await this.watcher?.stop();
  }

  async getUploadLimits() {
    const value = (
      await this.db.$client.query(
        "SELECT value FROM system_settings WHERE key='ingest.browser-upload'",
      )
    ).rows[0]?.value;
    return {
      maxUploadBytes: this.config.MAX_UPLOAD_BYTES,
      maxUploadFiles: Math.min(
        value?.maxUploadFiles ?? this.config.MAX_UPLOAD_FILES,
        this.config.MAX_UPLOAD_FILES,
      ),
    };
  }
}

export async function bootstrapIngestStorage(
  db: Database,
  config: AppConfig,
  files: FileService,
  libraries: LibraryService,
) {
  await files.loadStorageLocations();
  let existing = await db.select().from(schema.storageLocations);

  const ensureManagedLocation = async (
    rootPath: string,
    name: string,
    options?: { watchEnabled?: boolean },
  ): Promise<string> => {
    const resolved = path.resolve(rootPath);
    await fs.mkdir(resolved, { recursive: true });
    const match = existing.find((l) => path.resolve(l.rootPath) === resolved);
    if (match) return match.id;

    const id = generateId();
    await db.insert(schema.storageLocations).values({
      id,
      name,
      kind: "managed",
      rootPath: resolved,
      watchEnabled: options?.watchEnabled ?? false,
    });
    existing = await db.select().from(schema.storageLocations);
    return id;
  };

  await ensureManagedLocation(config.STORAGE_ROOT, "Application Storage");

  const ingestRootPath = config.INGEST_ROOT;
  const enabled = await new SystemSettingsService(db).getEnabledModules();
  const defaultLib = enabled.includes("books")
    ? await libraries.ensureDefaultBookLibrary(config.LIBRARY_BOOKS_ROOT)
    : null;
  if (enabled.includes("audiobooks")) {
    await libraries.ensureDefaultAudiobookLibrary(
      config.LIBRARY_AUDIOBOOKS_ROOT,
    );
  }

  let ingestStorageId: string | undefined;

  if (ingestRootPath) {
    ingestStorageId = await ensureManagedLocation(ingestRootPath, "Ingest", {
      watchEnabled: true,
    });
  }

  if (defaultLib) {
    await db
      .update(schema.ingestRoots)
      .set({ defaultLibraryId: defaultLib.id, updatedAt: new Date() })
      .where(isNull(schema.ingestRoots.defaultLibraryId));
  }

  if (ingestStorageId) {
    const root = await db.query.ingestRoots.findFirst({
      where: eq(schema.ingestRoots.storageLocationId, ingestStorageId),
    });
    if (!root) {
      const rootId = generateId();
      await db.insert(schema.ingestRoots).values({
        id: rootId,
        name: "Default Ingest",
        storageLocationId: ingestStorageId,
        defaultLibraryId: defaultLib?.id,
      });
    }
  }

  await files.loadStorageLocations();
}
