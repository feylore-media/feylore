import { createRequire } from "node:module";
import { z } from "zod";
import type { CapabilityRegistry } from "../../capability-registry.js";
import { runBoundedProcessor } from "../../../jobs/processor-process.js";
import {
  DEFAULT_EPUB_VALIDATOR,
  PUBLICATION_VALIDATION_CONTRACT,
  publicationValidationInput,
  publicationValidationResult,
  type PublicationValidationResult,
} from "../../../../../shared/publication-validation.js";

export const STANDALONE_VERSION = "5.3.0-build3";
const configuration = z
  .object({
    timeoutMs: z.number().int().min(100).max(300000).default(30000),
    memoryMiB: z.number().int().min(256).max(2048).default(512),
    maxBytes: z
      .number()
      .int()
      .min(1024 * 1024)
      .max(4 * 1024 ** 3)
      .default(512 * 1024 ** 2),
  })
  .strict();

export function registerEpubcheckStandalone(registry: CapabilityRegistry) {
  let available = true;
  try {
    createRequire(import.meta.url).resolve(
      "epubcheck-standalone/epubcheck-engine.js",
    );
  } catch {
    available = false;
  }
  registry.register({
    descriptor: {
      pluginId: "feylore.epubcheck-standalone",
      id: DEFAULT_EPUB_VALIDATOR,
      implementationVersion: STANDALONE_VERSION,
      contractVersion: 1,
      configurationVersion: 1,
      stage: "conversion",
      operation: "publication-conformance",
      modules: ["books", "ttrpg"],
      formats: ["epub"],
      targets: ["epub-3.3"],
      positions: ["primary"],
      dependencies: [],
      incompatibilities: [],
      permissions: [],
      resource: "publication-conversion",
      cancellation: "cooperative",
      available,
      unavailableReason: available
        ? undefined
        : "Bundled epubcheck-standalone engine is unavailable",
      configuration: configuration.parse({}),
    },
    input: publicationValidationInput,
    output: publicationValidationResult,
    configuration,
    async execute(input, config, signal) {
      const value = publicationValidationInput.parse(input),
        limits = configuration.parse(config);
      const started = performance.now();
      try {
        const script = new URL(
          import.meta.url.endsWith(".ts") ? "./worker.ts" : "./worker.js",
          import.meta.url,
        );
        return await runBoundedProcessor<PublicationValidationResult>(
          script,
          { file: value.file, limits },
          value.workspace,
          limits,
          signal,
        );
      } catch (error) {
        return {
          contract: PUBLICATION_VALIDATION_CONTRACT,
          outcome: signal.aborted
            ? "cancelled"
            : (error as Error).message === "processor_unavailable"
              ? "unavailable"
              : "failed",
          valid: false,
          validator: {
            id: DEFAULT_EPUB_VALIDATOR,
            version: STANDALONE_VERSION,
          },
          summary: { fatals: 0, errors: 0, warnings: 0, infos: 0 },
          messages: [],
          truncated: false,
          durationMs: performance.now() - started,
          peakRssBytes: 0,
          reason: signal.aborted
            ? "validation_cancelled"
            : (error as Error).message === "processor_time_limit"
              ? "validation_time_limit"
              : "validator_execution_failed",
        };
      }
    },
  });
}
