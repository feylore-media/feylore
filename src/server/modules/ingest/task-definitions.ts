import { z } from "zod";
import { reprocessingTaskSchema } from "../../../shared/ingestion-reprocessing.js";
import type { TaskRegistry } from "../jobs/registry.js";
import { ctcPolicySchema } from "../../../shared/storyteller-ctc.js";

/** Bundled implementations contribute definitions; the shared runner owns all dispatch. */
export function registerPublicationProcessingTasks(registry: TaskRegistry) {
  registry.register({
    key: "ingest.convert",
    owner: "ingestion",
    capability: "feylore.convert.storyteller",
    implementation: {
      id: "feylore.storyteller",
      version: "1.0.0",
      contractVersion: 1,
    },
    version: 1,
    queue: "ingest.convert",
    input: z.object({
      ingestItemId: z.uuid(),
      reprocessing: reprocessingTaskSchema.optional(),
      userId: z.uuid().optional(),
    }),
    triggers: ["event"],
    resource: "publication-conversion",
    concurrency: 1,
    priority: "bulk",
    cancellation: "cooperative",
    maxAttempts: 3,
  });
  registry.register({
    key: "ingest.align",
    owner: "ingestion",
    capability: "feylore.storyteller.ctc",
    implementation: {
      id: "feylore.storyteller.ctc",
      version: "0.2.18",
      contractVersion: 1,
    },
    version: 1,
    queue: "ingest.align",
    input: z.object({
      ingestItemId: z.uuid(),
      audiobookRepresentationId: z.uuid(),
      policy: ctcPolicySchema,
      userId: z.uuid(),
      emissionsArtifactId: z.uuid().optional(),
      importId: z.uuid().optional(),
    }),
    triggers: ["event"],
    resource: "publication-alignment",
    concurrency: 1,
    priority: "bulk",
    cancellation: "cooperative",
    maxAttempts: 3,
  });
}
