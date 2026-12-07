import { z } from "zod";
import { PERMISSIONS, type Permission } from "../../../shared/permissions.js";
import { JOB_TYPES } from "./types.js";
import { reprocessingTaskSchema } from "../../../shared/ingestion-reprocessing.js";
import { ctcPolicySchema } from "../../../shared/storyteller-ctc.js";

export type Outcome =
  "success" | "transient" | "permanent" | "blocked" | "cancelled";
export type TaskDefinition = {
  key: string;
  version: 1;
  queue: string;
  manualPermission?: Permission;
  input: z.ZodType<Record<string, unknown>>;
  resource: string;
  concurrency: number;
  priority: "interactive" | "bulk";
  cancellation: "cooperative" | "queued";
  // Only repeat handlers whose side effects can safely be replayed.
  maxAttempts: number;
};

export class TaskRegistry {
  private readonly definitions = new Map<string, TaskDefinition>();

  register(definition: TaskDefinition) {
    if (
      definition.version !== 1 ||
      !/^[a-z][a-z0-9.-]+$/.test(definition.key) ||
      !/^[a-z][a-z0-9.-]+$/.test(definition.queue) ||
      !Number.isSafeInteger(definition.concurrency) ||
      definition.concurrency < 1 ||
      !Number.isSafeInteger(definition.maxAttempts) ||
      definition.maxAttempts < 1 ||
      !definition.resource ||
      this.definitions.has(definition.key)
    )
      throw new Error("Invalid task definition");
    for (const other of this.definitions.values()) {
      if (
        other.queue === definition.queue ||
        (other.resource === definition.resource &&
          other.concurrency !== definition.concurrency)
      )
        throw new Error("Conflicting queue or resource definition");
    }
    this.definitions.set(definition.key, Object.freeze({ ...definition }));
  }

  get(key: string) {
    const definition = this.definitions.get(key);
    if (!definition) throw new Error("Unregistered task");
    return definition;
  }

  find(key: string) {
    return this.definitions.get(key);
  }

  list() {
    return [...this.definitions.values()];
  }
}

export function builtInTasks() {
  const registry = new TaskRegistry();
  const id = z.string().uuid();
  const workId = z.string().length(6);
  const inputs: Record<string, z.ZodRawShape> = {
    [JOB_TYPES.METADATA_ENRICHMENT_CYCLE]: {},
    [JOB_TYPES.METADATA_ENRICHMENT_APPLY]: {
      subjectType: z.enum([
        "book",
        "audiobook",
        "album",
        "movie",
        "tv_episode",
        "podcast_episode",
      ]),
      subjectId: z.string().min(1).max(64),
    },
    [JOB_TYPES.METADATA_DATASET_IMPORT]: { versionId: id },
    [JOB_TYPES.METADATA_DATASET_CHECK]: {
      providerKey: z.string().max(100),
      datasetKey: z.string().max(100),
    },
    [JOB_TYPES.METADATA_DATASET_REMOVE]: { versionId: id },
    [JOB_TYPES.METADATA_CACHE_CLEANUP]: {},
    [JOB_TYPES.LIBRARY_SCAN]: { storageLocationId: id },
    [JOB_TYPES.LIBRARY_ASSOCIATE]: {
      storageLocationId: id.optional(),
      fileIds: z.array(id).optional(),
    },
    [JOB_TYPES.INGEST_PROCESS]: { ingestItemId: id },
    [JOB_TYPES.INGEST_CONVERT]: {
      ingestItemId: id,
      reprocessing: reprocessingTaskSchema.optional(),
    },
    [JOB_TYPES.INGEST_REPROCESS]: reprocessingTaskSchema.shape,
    [JOB_TYPES.INGEST_ALIGN]: {
      ingestItemId: id,
      audiobookRepresentationId: id,
      policy: ctcPolicySchema,
      userId: id,
      emissionsArtifactId: id.optional(),
      importId: id.optional(),
    },
    [JOB_TYPES.INGEST_CLEANUP]: { ingestItemId: id },
    [JOB_TYPES.METADATA_INGEST]: {
      refreshCache: z.boolean().optional(),
      fileId: id,
      representationId: id,
      manifestationId: id.nullish(),
      bookId: workId.optional(),
      audiobookId: workId.optional(),
      albumId: workId.optional(),
      movieId: workId.optional(),
      trackId: z.string().optional(),
      mode: z.enum(["ingest", "providers_only"]).optional(),
    },
    [JOB_TYPES.PERSON_METADATA_FETCH]: { personId: workId },
    [JOB_TYPES.METADATA_PERSISTENCE_SYNC]: { bookId: workId },
    [JOB_TYPES.ARTWORK_FETCH]: {
      bookId: workId.optional(),
      audiobookId: workId.optional(),
      representationId: id,
      coverUrl: z.string(),
    },
    [JOB_TYPES.DOWNLOAD_PREPARE]: {
      downloadId: id,
      userId: id,
      fileId: id,
      representationId: id.optional(),
    },
    [JOB_TYPES.PODCAST_FEED_SYNC]: { feedId: id },
    [JOB_TYPES.PODCAST_ENCLOSURE_FETCH]: { episodeId: id },
    [JOB_TYPES.NOTIFICATION_EMAIL]: { notificationId: id },
    [JOB_TYPES.SEARCH_INDEX]: {
      entityType: z.string().max(40).optional(),
      entityId: z.string().max(64).optional(),
    },
    [JOB_TYPES.STATS_BACKFILL]: {},
    [JOB_TYPES.MEDIA_PROCESS]: {
      domain: z.string().optional(),
      representationId: id.optional(),
      fileId: id.optional(),
    },
  };
  for (const [key, shape] of Object.entries(inputs)) {
    const bulk = [
      JOB_TYPES.LIBRARY_SCAN,
      JOB_TYPES.SEARCH_INDEX,
      JOB_TYPES.INGEST_PROCESS,
      JOB_TYPES.INGEST_CONVERT,
      JOB_TYPES.INGEST_ALIGN,
      JOB_TYPES.INGEST_CLEANUP,
      JOB_TYPES.INGEST_REPROCESS,
      JOB_TYPES.STATS_BACKFILL,
      JOB_TYPES.METADATA_DATASET_IMPORT,
      JOB_TYPES.METADATA_DATASET_REMOVE,
    ] as string[];
    registry.register({
      key,
      version: 1,
      queue: key,
      input: z.object({ userId: id.optional(), ...shape }),
      manualPermission: key.startsWith("metadata.dataset.")
        ? PERMISSIONS.METADATA_PROVIDERS_WRITE
        : key.startsWith("metadata.enrichment.") ||
            key === JOB_TYPES.INGEST_PROCESS ||
            key === JOB_TYPES.INGEST_CONVERT ||
            key === JOB_TYPES.INGEST_ALIGN ||
            key === JOB_TYPES.INGEST_CLEANUP ||
            key === JOB_TYPES.INGEST_REPROCESS
          ? undefined
          : PERMISSIONS.JOBS_ENQUEUE,
      resource:
        key === JOB_TYPES.INGEST_ALIGN
          ? "publication-alignment"
          : key === JOB_TYPES.INGEST_CONVERT
            ? "publication-conversion"
            : key === JOB_TYPES.METADATA_ENRICHMENT_CYCLE
              ? "metadata-enrichment"
              : bulk.includes(key)
                ? "library"
                : "general",
      concurrency:
        key === JOB_TYPES.INGEST_ALIGN ||
        key === JOB_TYPES.METADATA_ENRICHMENT_CYCLE ||
        key === JOB_TYPES.INGEST_CONVERT
          ? 1
          : 2,
      priority:
        key.startsWith("metadata.enrichment.") || bulk.includes(key)
          ? "bulk"
          : "interactive",
      cancellation: "cooperative",
      maxAttempts:
        key === JOB_TYPES.INGEST_ALIGN ||
        key === JOB_TYPES.SEARCH_INDEX ||
        key === JOB_TYPES.INGEST_PROCESS ||
        key === JOB_TYPES.INGEST_CONVERT ||
        key === JOB_TYPES.INGEST_CLEANUP ||
        key === JOB_TYPES.INGEST_REPROCESS ||
        key === JOB_TYPES.METADATA_DATASET_IMPORT ||
        key.startsWith("metadata.enrichment.")
          ? 3
          : 1,
    });
  }
  return registry;
}
