import {
  eligibleFormat,
  libraryFormatModule,
} from "../../../shared/media-formats.js";
import { executionScope } from "../../db/execution-fence.js";
import {
  definitionSnapshot,
  taskOverlapKey,
  configurationSnapshot,
} from "./scheduling.js";
import {
  formatTaskImportResultSummary,
  parseTaskImportResultSummary,
  type TaskPriority,
} from "../../../shared/task-platform.js";
import { ValidationError } from "../../../shared/errors.js";
import { builtInTasks, type TaskRegistry } from "./registry.js";
import { JobExecution } from "./execution.js";
import PgBoss from "pg-boss";
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import type { FileService } from "../files/service.js";
import type { BooksService } from "../books/service.js";
import type { AudiobooksService } from "../audiobooks/service.js";
import type { MusicService } from "../music/service.js";
import type { MoviesService } from "../movies/service.js";
import type { TvService } from "../tv/service.js";
import type { ComicsService } from "../comics/service.js";
import type { PodcastsService } from "../podcasts/service.js";
import type { PeopleService } from "../people/service.js";
import { runPersonMetadataResolution } from "../people/people-metadata-resolution.js";
import { PersonEnrichmentService } from "../people/enrichment.js";
import type { MetadataService } from "../metadata/service.js";
import type { MetadataPolicyService } from "../metadata/policy.js";
import type { MetadataCanonicalService } from "../metadata/canonical.js";
import type { MetadataProviderRegistry } from "../metadata/registry.js";
import type { CoverPipeline } from "../metadata/cover.js";
import type { MetadataFormattingService } from "../metadata/formatting.js";
import { runMetadataIngest } from "../metadata/ingest.js";
import type { MetadataPersistenceSyncService } from "../metadata/metadata-persistence-sync.js";
import { runDownloadPrepare } from "../downloads/prepare.js";
import type { DownloadService } from "../downloads/service.js";
import type { RepresentationService } from "../representations/service.js";
import type { EpubPublicationService } from "../books/epub-publication.js";
import type { PlaybackService } from "../playback/service.js";
import type { PostgresSearchIndex } from "../search/index.js";
import { JOB_TYPES } from "./types.js";
import { deriveTaskKey } from "./task-key.js";
import { listJobTasks, nextAttemptNumber } from "./task-summary.js";
import { runArtworkFetch } from "./handlers/artwork-fetch.js";
import { runSearchIndex } from "./handlers/search-index.js";
import { runPodcastFeedSyncJob } from "./handlers/podcast-feed-sync.js";
import { runPodcastEnclosureFetchJob } from "./handlers/podcast-enclosure-fetch.js";
import { runMediaProcess } from "./handlers/media-process.js";
import { runNotificationEmail } from "./handlers/notification-email.js";
import { runStatsBackfillJob } from "./handlers/stats-backfill.js";
import type { StatsFactRecorder } from "../stats/facts.js";
import type { MailService } from "../mail/service.js";

export { JOB_TYPES, type JobType } from "./types.js";
export {
  listJobTasks,
  retryJob,
  type JobTaskSummary,
  type JobsTasksSummary,
  type JobRunDetail,
} from "./task-summary.js";

const cancellationSignals = new Map<string, AbortController>();

export class JobService {
  private boss: PgBoss;
  private ready?: Promise<void>;
  readonly execution: JobExecution;

  constructor(
    private readonly db: Database,
    connectionString: string,
    registry: TaskRegistry = builtInTasks(),
    historyDays = 30,
  ) {
    this.boss = new PgBoss({
      connectionString,
      maintenanceIntervalSeconds: 600,
      monitorStateIntervalSeconds: 600,
    });
    this.execution = new JobExecution(
      db.$client,
      this.boss,
      registry,
      historyDays,
      connectionString,
    );
  }

  private async ensureProducerReady() {
    this.ready ??= this.boss
      .start()
      .then(() => undefined)
      .catch((error) => {
        this.ready = undefined;
        throw error;
      });
    await this.ready;
  }

  async start() {
    await this.ensureProducerReady();
  }

  async stop() {
    await this.execution.stop();
    await this.boss.stop({ graceful: true, wait: true });
    this.ready = undefined;
  }

  getBoss() {
    return this.boss;
  }

  async findActiveMetadataIngestJobForBook(
    bookId: string,
  ): Promise<string | null> {
    const rows = await this.db
      .select()
      .from(schema.jobRuns)
      .where(
        and(
          eq(schema.jobRuns.type, JOB_TYPES.METADATA_INGEST),
          or(
            eq(schema.jobRuns.status, "queued"),
            eq(schema.jobRuns.status, "running"),
          ),
        ),
      )
      .orderBy(desc(schema.jobRuns.createdAt))
      .limit(20);

    for (const row of rows) {
      const jobPayload = row.payload as Record<string, unknown>;
      if (jobPayload.bookId === bookId) return row.id;
    }
    return null;
  }

  async findActiveMetadataFetchJobForPerson(
    personId: string,
  ): Promise<string | null> {
    const rows = await this.db
      .select()
      .from(schema.jobRuns)
      .where(
        and(
          eq(schema.jobRuns.type, JOB_TYPES.PERSON_METADATA_FETCH),
          or(
            eq(schema.jobRuns.status, "queued"),
            eq(schema.jobRuns.status, "running"),
          ),
        ),
      )
      .orderBy(desc(schema.jobRuns.createdAt))
      .limit(20);

    for (const row of rows) {
      const jobPayload = row.payload as Record<string, unknown>;
      if (jobPayload.personId === personId) return row.id;
    }
    return null;
  }

  async enqueue(
    type: string,
    payload: Record<string, unknown> = {},
    options: {
      singletonKey?: string;
      operationKey?: string;
      correlationId?: string;
      priority?: TaskPriority;
      trigger?: "manual" | "event" | "cron" | "interval" | "adaptive";
      actorUserId?: string;
      configuration?: Record<string, unknown>;
      parentRunId?: string;
    } = {},
  ): Promise<string> {
    const definition = this.execution.registry.get(type);
    const input = definition.input.parse(payload);
    const reason = await this.execution.eligibility(
      type,
      input,
      options.actorUserId,
    );
    if (reason) throw new ValidationError(reason);
    const parent = options.parentRunId ?? executionScope.getStore()?.runId;
    if (parent) {
      // Serialize fan-out against the fenced parent; the parent row lock is held until its scope commits.
      const count = await this.db.$client.query(
        "SELECT count(*)::int n FROM job_runs WHERE parent_run_id=$1",
        [parent],
      );
      if (count.rows[0].n >= 128) throw new Error("parent_child_limit");
    }
    const id = generateId();
    const taskKey = deriveTaskKey(type, input, id);
    const attempts = await nextAttemptNumber(this.db, type, taskKey);
    const values = {
      id,
      type,
      taskKey,
      attempts,
      payload: input,
      actorUserId: options.actorUserId,
      parentRunId: parent,
      configurationSnapshot: configurationSnapshot(
        definition,
        options.configuration ?? {},
      ),
      definitionSnapshot: definitionSnapshot(definition),
      processorId: definition.capability ?? definition.key,
      triggerKind:
        options.trigger ??
        (definition.triggers?.includes("adaptive") ? "adaptive" : "event"),
      definitionVersion: definition.version,
      resource: definition.resource,
      priority: options.priority ?? definition.priority,
      operationKey: options.operationKey ?? id,
      singletonKey:
        options.singletonKey ??
        (definition.overlapScope === "instance"
          ? taskOverlapKey(type, {})
          : definition.overlapScope === "input"
            ? taskOverlapKey(type, input)
            : undefined),
      correlationId:
        options.correlationId ?? executionScope.getStore()?.correlationId ?? id,
    };
    const insert = (db: Pick<Database, "insert">) =>
      db
        .insert(schema.jobRuns)
        .values(values)
        .onConflictDoNothing()
        .returning({ id: schema.jobRuns.id });
    for (;;) {
      // The cancel operation stops the root before sweeping descendants.
      // Lock the same ancestors through commit so a late batch either joins
      // that sweep or observes the stop and never enters the queue.
      const inserted =
        parent && type === JOB_TYPES.LIBRARY_ASSOCIATE
          ? await this.db.transaction(async (tx) => {
              const { rows } = await tx.execute<{
                control_state: string;
                cancel_requested_at: Date | null;
              }>(sql`
            WITH RECURSIVE ancestors AS (
              SELECT id,parent_run_id FROM job_runs WHERE id=${parent}
              UNION ALL SELECT j.id,j.parent_run_id FROM job_runs j JOIN ancestors a ON j.id=a.parent_run_id
            )
            SELECT j.control_state,j.cancel_requested_at FROM job_runs j JOIN ancestors a ON a.id=j.id
            ORDER BY j.id FOR SHARE OF j`);
              if (
                rows.some(
                  (row) =>
                    row.control_state === "stopped" || row.cancel_requested_at,
                )
              ) {
                const scope = executionScope.getStore();
                if (scope?.runId === parent) scope.controller.abort();
                throw new ValidationError("Association cancelled");
              }
              return insert(tx);
            })
          : await insert(this.db);
      if (inserted.length) {
        void this.execution.notifyJobActivity();
        return id;
      }
      const existing = await this.db.query.jobRuns.findFirst({
        where: and(
          eq(schema.jobRuns.type, type),
          or(
            options.operationKey
              ? eq(schema.jobRuns.operationKey, options.operationKey)
              : undefined,
            values.singletonKey
              ? and(
                  eq(schema.jobRuns.singletonKey, values.singletonKey),
                  or(
                    eq(schema.jobRuns.status, "queued"),
                    eq(schema.jobRuns.status, "running"),
                  ),
                )
              : undefined,
          ),
        ),
      });
      if (existing) return existing.id;
      // A singleton may settle between the conflicting insert and the lookup.
    }
  }

  async getJob(id: string) {
    return this.db.query.jobRuns.findFirst({
      where: eq(schema.jobRuns.id, id),
    });
  }

  async list(options?: {
    type?: string;
    status?: (typeof schema.jobStatusEnum.enumValues)[number];
    taskKey?: string;
    limit?: number;
    cursor?: string;
  }) {
    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 100);
    const conditions = [];

    if (options?.type) {
      conditions.push(eq(schema.jobRuns.type, options.type));
    }
    if (options?.status) {
      conditions.push(eq(schema.jobRuns.status, options.status));
    }
    if (options?.taskKey) {
      conditions.push(eq(schema.jobRuns.taskKey, options.taskKey));
    }

    if (options?.cursor) {
      const cursorJob = await this.getJob(options.cursor);
      if (cursorJob) {
        conditions.push(
          or(
            lt(schema.jobRuns.createdAt, cursorJob.createdAt),
            and(
              eq(schema.jobRuns.createdAt, cursorJob.createdAt),
              lt(schema.jobRuns.id, cursorJob.id),
            ),
          )!,
        );
      }
    }

    const rows = await this.db
      .select()
      .from(schema.jobRuns)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(schema.jobRuns.createdAt), desc(schema.jobRuns.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? data[data.length - 1]?.id : undefined;

    return { data, nextCursor };
  }

  async recentAttempts(id: string) {
    return this.db
      .select()
      .from(schema.jobExecutionAttempts)
      .where(eq(schema.jobExecutionAttempts.runId, id))
      .orderBy(desc(schema.jobExecutionAttempts.startedAt))
      .limit(50);
  }

  async listTasks(options?: Parameters<typeof listJobTasks>[1]) {
    return listJobTasks(this.db, options);
  }

  async retry(id: string, actorUserId?: string) {
    const prior = await this.getJob(id);
    if (!prior || !["failed", "cancelled"].includes(prior.status)) return null;
    if (prior.type.startsWith("metadata.enrichment.")) return null;
    const payload = { ...prior.payload };
    delete payload.feyloreJobId;
    return this.enqueue(prior.type, payload, {
      configuration: prior.configurationSnapshot,
      actorUserId: actorUserId ?? prior.actorUserId ?? undefined,
      trigger: "manual",
      parentRunId: prior.parentRunId ?? undefined,
      correlationId: prior.correlationId,
      priority: prior.priority as TaskPriority,
    });
  }

  async updateStatus(
    id: string,
    status: (typeof schema.jobStatusEnum.enumValues)[number],
    extra?: { error?: string; progress?: number; logExcerpt?: string },
  ) {
    const execution = executionScope.getStore();
    if (execution?.runId === id) {
      if (status === "failed") execution.outcome = "permanent";
      if (status === "cancelled") execution.outcome = "cancelled";
      const resultSummary = parseTaskImportResultSummary(extra?.logExcerpt);
      if (extra?.progress !== undefined || resultSummary)
        await this.db
          .update(schema.jobRuns)
          .set({
            ...(extra?.progress === undefined
              ? {}
              : { progress: extra.progress }),
            ...(resultSummary
              ? { logExcerpt: formatTaskImportResultSummary(resultSummary) }
              : {}),
          })
          .where(eq(schema.jobRuns.id, id));
      return;
    }
    await this.db
      .update(schema.jobRuns)
      .set({
        status,
        error: extra?.error,
        progress: extra?.progress,
        logExcerpt: extra?.logExcerpt,
        updatedAt: new Date(),
        completedAt: ["completed", "failed", "cancelled"].includes(status)
          ? new Date()
          : undefined,
      })
      .where(
        and(
          eq(schema.jobRuns.id, id),
          isNull(schema.jobRuns.executionId),
          or(
            eq(schema.jobRuns.status, "queued"),
            eq(schema.jobRuns.status, "running"),
          ),
        ),
      );
  }

  async cancel(id: string) {
    const result = await this.db.$client.query(
      `UPDATE job_runs SET cancel_requested_at=now(),updated_at=now(),
        status=CASE WHEN status='queued' THEN 'cancelled'::job_status ELSE status END,
        outcome=CASE WHEN status='queued' THEN 'cancelled' ELSE outcome END,
        completed_at=CASE WHEN status='queued' THEN now() ELSE completed_at END
      WHERE id=$1 AND (status='queued' OR (status='running' AND type=ANY($2))) AND cancel_requested_at IS NULL
      RETURNING id`,
      [
        id,
        this.execution.registry
          .list()
          .filter((def) => def.cancellation === "cooperative")
          .map((def) => def.key),
      ],
    );
    if (result.rowCount) cancellationSignals.get(id)?.abort();
    return !!result.rowCount;
  }

  registerCancellation(jobId: string): AbortSignal {
    const execution = executionScope.getStore();
    if (execution?.runId === jobId) return execution.controller.signal;
    const controller = new AbortController();
    cancellationSignals.set(jobId, controller);
    return controller.signal;
  }

  clearCancellation(jobId: string) {
    cancellationSignals.delete(jobId);
  }

  isCancelled(signal: AbortSignal): boolean {
    return signal.aborted;
  }
}

export async function runLibraryScan(
  jobService: JobService,
  fileService: FileService,
  payload: { storageLocationId: string; feyloreJobId: string },
) {
  const { storageLocationId, feyloreJobId } = payload;
  const signal = jobService.registerCancellation(feyloreJobId);

  try {
    await jobService.updateStatus(feyloreJobId, "running");
    await fileService.loadStorageLocations();
    const adapter = fileService
      .getStorageService()
      .getAdapter(storageLocationId);
    const seenPaths = new Set<string>();

    for await (const discovered of adapter.walk()) {
      if (jobService.isCancelled(signal)) {
        await jobService.updateStatus(feyloreJobId, "cancelled");
        return;
      }
      seenPaths.add(discovered.relativePath);
      await fileService.scanDiscovered(storageLocationId, discovered);
    }

    await fileService.markMissing(storageLocationId, seenPaths);
    await jobService.updateStatus(feyloreJobId, "completed", {
      logExcerpt: `Scanned ${seenPaths.size} files`,
    });
  } catch (err) {
    if (jobService.isCancelled(signal)) {
      await jobService.updateStatus(feyloreJobId, "cancelled");
    } else {
      await jobService.updateStatus(feyloreJobId, "failed", {
        error: err instanceof Error ? err.message : "Unknown error",
      });
    }
  } finally {
    jobService.clearCancellation(feyloreJobId);
  }
}

export async function runLibraryAssociate(
  jobService: JobService,
  booksService: BooksService,
  audiobooksService: AudiobooksService,
  moviesService: MoviesService,
  musicService: MusicService,
  db: Database,
  payload: {
    fileIds?: string[];
    storageLocationId?: string;
    userId?: string;
    feyloreJobId: string;
  },
) {
  const { fileIds, storageLocationId, userId, feyloreJobId } = payload;
  const signal = jobService.registerCancellation(feyloreJobId);

  try {
    await jobService.updateStatus(feyloreJobId, "running");

    let ids = fileIds ?? [];
    if (ids.length === 0 && storageLocationId) {
      // Freeze the ordered inventory before dispatch. A retry must associate
      // exactly the same file IDs with every previously issued offset key.
      const { rows } = await db.$client.query<{ ids: string[] }>(
        `UPDATE job_runs SET payload=jsonb_set(coalesce(payload,'{}'),'{fileIds}',
          CASE WHEN jsonb_array_length(coalesce(payload->'fileIds','[]'))>0
            THEN payload->'fileIds'
            ELSE coalesce((SELECT jsonb_agg(id ORDER BY id) FROM files WHERE storage_location_id=$2),'[]') END)
          WHERE id=$1 RETURNING payload->'fileIds' AS ids`,
        [feyloreJobId, storageLocationId],
      );
      if (!rows.length) throw new Error("Missing association run");
      ids = rows[0].ids;
    }

    // Each new movie schedules metadata and media processing. Keep both
    // processing jobs and dispatch jobs below the per-parent limit of 128.
    // Larger inputs form a bounded tree, with stable keys for retries.
    const batchSize = 48;
    if (ids.length > batchSize) {
      const width = Math.max(batchSize, Math.ceil(ids.length / 96));
      const parent = await jobService.getJob(feyloreJobId);
      let batches = 0;
      for (let offset = 0; offset < ids.length; offset += width) {
        if (jobService.isCancelled(signal)) {
          await jobService.updateStatus(feyloreJobId, "cancelled");
          return;
        }
        await jobService.enqueue(
          JOB_TYPES.LIBRARY_ASSOCIATE,
          {
            fileIds: ids.slice(offset, offset + width),
            storageLocationId,
            userId,
          },
          {
            parentRunId: feyloreJobId,
            actorUserId: parent?.actorUserId ?? undefined,
            operationKey: `associate:${feyloreJobId}:${offset}`,
          },
        );
        batches++;
      }
      await jobService.updateStatus(feyloreJobId, "completed", {
        logExcerpt: `Queued ${batches} association batches for ${ids.length} files`,
      });
      return;
    }

    const handlers = {
      books: booksService,
      comics: booksService,
      audiobooks: audiobooksService,
      movies: moviesService,
      music: musicService,
      // These require context supplied by indexed import.
      podcasts: undefined,
      tv: undefined,
      ttrpg: undefined,
    };
    let associated = 0;
    let skipped = 0;

    for (const fileId of ids) {
      if (jobService.isCancelled(signal)) {
        await jobService.updateStatus(feyloreJobId, "cancelled");
        return;
      }
      // A generic scan has no episode, feed or campaign context. Never
      // reinterpret a configured library's files as a different domain.
      const destinations = await db
        .select({
          path: schema.files.relativePath,
          contentType: schema.libraries.contentType,
          intendedDomain: schema.libraries.intendedDomain,
          enabled: schema.libraries.enabled,
          libraryId: schema.libraries.id,
          rootId: schema.libraryWatchRoots.id,
          rootEnabled: schema.libraryWatchRoots.enabled,
          ownerId: schema.libraryWatchRoots.ownerUserId,
        })
        .from(schema.files)
        .leftJoin(
          schema.libraryWatchRoots,
          eq(
            schema.libraryWatchRoots.storageLocationId,
            schema.files.storageLocationId,
          ),
        )
        .leftJoin(
          schema.libraries,
          or(
            eq(
              schema.libraries.storageLocationId,
              schema.files.storageLocationId,
            ),
            eq(schema.libraries.id, schema.libraryWatchRoots.targetLibraryId),
          ),
        )
        .where(eq(schema.files.id, fileId));
      const file = destinations[0];
      if (
        !file ||
        destinations.some(
          (row) =>
            row.rootId &&
            (!row.rootEnabled || !row.ownerId || row.ownerId !== userId),
        )
      ) {
        skipped++;
        continue;
      }
      // Preserve the historical priority only on unbound storage.
      const configured = !!(file.libraryId || file.rootId);
      const candidates = configured
        ? destinations.filter((row) => row.enabled).map(libraryFormatModule)
        : (["books", "audiobooks", "movies", "music"] as const);
      const matches = new Set(
        candidates.filter(
          (module) => module && eligibleFormat(file.path, module),
        ),
      );
      const [module] = matches;
      const service =
        module && (!configured || matches.size === 1)
          ? handlers[module]
          : undefined;
      if (!service || (await service.associateFile(fileId, userId)).skipped)
        skipped++;
      else associated++;
    }

    await jobService.updateStatus(feyloreJobId, "completed", {
      logExcerpt: `Associated ${associated} files, skipped ${skipped}`,
    });
  } catch (err) {
    if (jobService.isCancelled(signal)) {
      await jobService.updateStatus(feyloreJobId, "cancelled");
    } else {
      await jobService.updateStatus(feyloreJobId, "failed", {
        error: err instanceof Error ? err.message : "Unknown error",
      });
    }
  } finally {
    jobService.clearCancellation(feyloreJobId);
  }
}

export async function registerJobHandlers(
  jobService: JobService,
  fileService: FileService,
  booksService: BooksService,
  audiobooksService: AudiobooksService,
  moviesService: MoviesService,
  tvService: TvService,
  comicsService: ComicsService,
  podcastsService: PodcastsService,
  peopleService: PeopleService,
  musicService: MusicService,
  metadataService: MetadataService,
  metadataPolicy: MetadataPolicyService,
  metadataCanonical: MetadataCanonicalService,
  metadataRegistry: MetadataProviderRegistry,
  metadataFormatting: MetadataFormattingService,
  coverPipeline: CoverPipeline,
  db: Database,
  downloads: DownloadService,
  representations: RepresentationService,
  epubPublication: EpubPublicationService,
  playback: PlaybackService,
  search: PostgresSearchIndex,
  processingHandlers?: {
    scan?: (
      payload: Record<string, unknown>,
      signal: AbortSignal,
    ) => Promise<void>;
    convert?: (
      payload: Record<string, unknown>,
      signal: AbortSignal,
    ) => Promise<void>;
    align?: (
      payload: Record<string, unknown>,
      signal: AbortSignal,
    ) => Promise<void>;
    organize?: (
      payload: Record<string, unknown>,
      signal: AbortSignal,
    ) => Promise<void>;
  },
  metadataPersistenceSync?: MetadataPersistenceSyncService,
  mail?: MailService,
  appUrl?: string,
  statsRecorder?: StatsFactRecorder,
) {
  await jobService.start();
  await jobService.execution.register(
    JOB_TYPES.METADATA_ENRICHMENT_CYCLE,
    async (_payload, signal) => {
      await metadataService.enrichment!.cycle(signal);
    },
  );
  await jobService.execution.register(
    JOB_TYPES.METADATA_ENRICHMENT_APPLY,
    async (payload, signal) => {
      await metadataService.enrichment!.processSubject(
        String(payload.subjectType),
        String(payload.subjectId),
        signal,
      );
    },
  );
  await jobService.execution.register(
    JOB_TYPES.METADATA_DATASET_IMPORT,
    async (payload, signal) => {
      await metadataRegistry.datasets!.run(
        String(payload.versionId),
        String(payload.userId),
        signal,
      );
    },
  );
  await jobService.execution.register(
    JOB_TYPES.METADATA_DATASET_CHECK,
    async (payload, signal) => {
      await metadataRegistry.datasets!.authorize(String(payload.userId));
      await metadataRegistry.datasets!.check(
        String(payload.providerKey),
        String(payload.datasetKey),
        signal,
      );
    },
  );
  await jobService.execution.register(
    JOB_TYPES.METADATA_DATASET_REMOVE,
    async (payload) => {
      await metadataRegistry.datasets!.authorize(String(payload.userId));
      await metadataRegistry.datasets!.remove(String(payload.versionId));
    },
  );
  await jobService.execution.register(
    JOB_TYPES.METADATA_CACHE_CLEANUP,
    async () => {
      await metadataRegistry.infrastructure?.cleanup();
      await metadataRegistry.datasets?.cleanup();
    },
  );
  await jobService.execution.register(
    JOB_TYPES.LIBRARY_SCAN,
    async (payload) => {
      await runLibraryScan(
        jobService,
        fileService,
        payload as {
          storageLocationId: string;
          feyloreJobId: string;
        },
      );
    },
  );

  await jobService.execution.register(
    JOB_TYPES.LIBRARY_ASSOCIATE,
    async (payload) => {
      await runLibraryAssociate(
        jobService,
        booksService,
        audiobooksService,
        moviesService,
        musicService,
        db,
        payload as {
          fileIds?: string[];
          storageLocationId?: string;
          userId?: string;
          feyloreJobId: string;
        },
      );
    },
  );

  await jobService.execution.register(
    JOB_TYPES.METADATA_INGEST,
    async (payload) => {
      await runMetadataIngest(
        jobService,
        db,
        fileService,
        metadataService,
        metadataPolicy,
        metadataCanonical,
        metadataRegistry,
        booksService,
        audiobooksService,
        musicService,
        moviesService,
        coverPipeline,
        payload as {
          fileId: string;
          bookId?: string;
          audiobookId?: string;
          albumId?: string;
          trackId?: string;
          movieId?: string;
          representationId: string;
          manifestationId?: string;
          userId?: string;
          feyloreJobId: string;
          mode?: "ingest" | "providers_only";
        },
        metadataFormatting,
      );
    },
  );

  await jobService.execution.register(
    JOB_TYPES.PERSON_METADATA_FETCH,
    async (payload) => {
      const data = payload as {
        personId: string;
        feyloreJobId: string;
        userId?: string;
      };
      if (!data.personId) return;
      try {
        await jobService.updateStatus(data.feyloreJobId, "running");
        const result = await runPersonMetadataResolution(
          metadataService,
          metadataPolicy,
          peopleService,
          { personId: data.personId, userId: data.userId },
        );
        await jobService.updateStatus(data.feyloreJobId, "completed", {
          logExcerpt: result.log.join(", "),
        });
      } catch (err) {
        await jobService.updateStatus(data.feyloreJobId, "failed", {
          error: err instanceof Error ? err.message : "Unknown error",
        });
      }
    },
  );

  const personEnrichment = new PersonEnrichmentService(db);

  await jobService.execution.register(
    JOB_TYPES.PERSON_ACTIVITY_REFRESH,
    async (payload) => {
      const data = payload as {
        personId: string;
        force?: boolean;
        feyloreJobId?: string;
      };
      if (!data.personId) return;
      if (data.feyloreJobId) {
        await jobService.updateStatus(data.feyloreJobId, "running");
      }
      try {
        const res = await personEnrichment.refreshPersonActivity(
          data.personId,
          {
            force: data.force,
          },
        );
        if (data.feyloreJobId) {
          await jobService.updateStatus(data.feyloreJobId, "completed", {
            logExcerpt: `releases:${res.newReleases},rss:${res.rssAdded}`,
            error: res.errors.length > 0 ? res.errors.join("; ") : undefined,
          });
        }
      } catch (err) {
        if (data.feyloreJobId) {
          await jobService.updateStatus(data.feyloreJobId, "failed", {
            error: err instanceof Error ? err.message : "Unknown error",
          });
        }
      }
    },
  );

  await jobService.execution.register(
    JOB_TYPES.PEOPLE_FOLLOWED_SWEEP,
    async (payload) => {
      const data = payload as { limit?: number; feyloreJobId?: string };
      if (data.feyloreJobId) {
        await jobService.updateStatus(data.feyloreJobId, "running");
      }
      try {
        const res = await personEnrichment.sweepFollowedPeople(
          jobService,
          data.limit ?? 25,
        );
        if (data.feyloreJobId) {
          await jobService.updateStatus(data.feyloreJobId, "completed", {
            logExcerpt: `enqueued:${res.enqueued}`,
          });
        }
      } catch (err) {
        if (data.feyloreJobId) {
          await jobService.updateStatus(data.feyloreJobId, "failed", {
            error: err instanceof Error ? err.message : "Unknown error",
          });
        }
      }
    },
  );

  if (metadataPersistenceSync) {
    await jobService.execution.register(
      JOB_TYPES.METADATA_PERSISTENCE_SYNC,
      async (payload) => {
        const data = payload as { bookId: string; feyloreJobId?: string };
        if (!data.bookId) return;
        const feyloreJobId = data.feyloreJobId;
        if (feyloreJobId) {
          await jobService.updateStatus(feyloreJobId, "running");
        }
        try {
          const result = await metadataPersistenceSync.syncBook(data.bookId);
          if (feyloreJobId) {
            await jobService.updateStatus(feyloreJobId, "completed", {
              logExcerpt: result.log.join(", "),
              error:
                result.errors.length > 0 ? result.errors.join("; ") : undefined,
            });
          }
        } catch (err) {
          if (feyloreJobId) {
            await jobService.updateStatus(feyloreJobId, "failed", {
              error: err instanceof Error ? err.message : "Unknown error",
            });
          }
        }
      },
    );
  }

  await jobService.execution.register(
    JOB_TYPES.DOWNLOAD_PREPARE,
    async (payload) => {
      await runDownloadPrepare(
        jobService,
        downloads,
        fileService,
        representations,
        epubPublication,
        playback,
        payload as {
          downloadId: string;
          fileId: string;
          userId: string;
          representationId?: string;
          feyloreJobId: string;
        },
      );
    },
  );

  if (processingHandlers) {
    if (processingHandlers.scan) {
      await jobService.execution.register(
        JOB_TYPES.INTAKE_SCAN,
        processingHandlers.scan,
      );
    }
    if (processingHandlers.convert) {
      await jobService.execution.register(
        JOB_TYPES.MEDIA_CONVERT,
        processingHandlers.convert,
      );
    }
    if (processingHandlers.align) {
      await jobService.execution.register(
        JOB_TYPES.MEDIA_ALIGN,
        processingHandlers.align,
      );
    }
    if (processingHandlers.organize) {
      await jobService.execution.register(
        JOB_TYPES.MEDIA_ORGANIZE,
        processingHandlers.organize,
      );
    }
  }

  await jobService.execution.register(
    JOB_TYPES.ARTWORK_FETCH,
    async (payload) => {
      await runArtworkFetch(
        jobService,
        coverPipeline,
        payload as {
          bookId: string;
          representationId: string;
          coverUrl: string;
          feyloreJobId: string;
        },
      );
    },
  );

  await jobService.execution.register(
    JOB_TYPES.SEARCH_INDEX,
    async (payload) => {
      await runSearchIndex(
        jobService,
        booksService,
        audiobooksService,
        podcastsService,
        musicService,
        moviesService,
        tvService,
        comicsService,
        payload as {
          entityType?: string;
          feyloreJobId: string;
        },
      );
    },
  );

  await jobService.execution.register(
    JOB_TYPES.PODCAST_FEED_SYNC,
    async (payload) => {
      await runPodcastFeedSyncJob(
        jobService,
        podcastsService,
        payload as { feedId: string; feyloreJobId: string },
      );
    },
  );

  await jobService.execution.register(
    JOB_TYPES.PODCAST_ENCLOSURE_FETCH,
    async (payload) => {
      await runPodcastEnclosureFetchJob(
        jobService,
        db,
        fileService,
        representations,
        payload as { episodeId: string; feyloreJobId: string },
      );
    },
  );

  await jobService.execution.register(
    JOB_TYPES.MEDIA_PROCESS,
    async (payload) => {
      await runMediaProcess(
        jobService,
        db,
        payload as {
          feyloreJobId: string;
          domain?: string;
          representationId?: string;
          fileId?: string;
        },
      );
    },
  );

  if (mail && appUrl) {
    await jobService.execution.register(
      JOB_TYPES.NOTIFICATION_EMAIL,
      async (payload) => {
        const data = payload as {
          notificationId: string;
          feyloreJobId: string;
        };
        if (!data.notificationId) return;
        // runNotificationEmail records the failure on the job run and
        // rethrows so pg-boss can schedule a retry.
        await runNotificationEmail(jobService, db, mail, appUrl, data);
      },
    );
  }

  if (statsRecorder) {
    await jobService.execution.register(
      JOB_TYPES.STATS_BACKFILL,
      async (payload) => {
        await runStatsBackfillJob(
          jobService,
          db,
          statsRecorder,
          payload as { userId?: string; feyloreJobId: string },
        );
      },
    );
  }
}
