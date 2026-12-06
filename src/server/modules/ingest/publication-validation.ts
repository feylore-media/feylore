import {
  DEFAULT_EPUB_VALIDATOR,
  PUBLICATION_VALIDATION_CONTRACT,
  publicationValidationResult,
  type PublicationValidationResult,
} from "../../../shared/publication-validation.js";
import type { CapabilityRegistry } from "./capability-registry.js";

/** Select exactly one primary validator. Archive safety is the caller's core gate. */
export async function validatePublication(
  registry: CapabilityRegistry,
  input: {
    file: string;
    workspace: string;
    purpose: "conversion" | "media-overlay" | "manual";
  },
  signal: AbortSignal,
  selection: { implementation?: string; configuration?: unknown } = {},
): Promise<PublicationValidationResult> {
  const implementation = selection.implementation ?? DEFAULT_EPUB_VALIDATOR;
  const descriptor = registry.list().find((d) => d.id === implementation);
  if (!descriptor?.available)
    return {
      contract: PUBLICATION_VALIDATION_CONTRACT,
      outcome: "unavailable",
      valid: false,
      validator: {
        id: implementation,
        version: descriptor?.implementationVersion ?? "unknown",
      },
      summary: { fatals: 0, errors: 0, warnings: 0, infos: 0 },
      messages: [],
      truncated: false,
      durationMs: 0,
      peakRssBytes: 0,
      reason:
        descriptor?.unavailableReason ?? "Selected validator is not registered",
    };
  try {
    const results = await registry.execute(
      {
        module: "books",
        format: "epub",
        target: "epub-3.3",
        operation: "publication-conformance",
        primary: implementation,
        before: [],
        after: [],
        ...(selection.configuration === undefined
          ? {}
          : { configuration: { [implementation]: selection.configuration } }),
      },
      { ...input, format: "epub", contract: PUBLICATION_VALIDATION_CONTRACT },
      signal,
    );
    const result = publicationValidationResult.parse(results.at(-1)!.value);
    if (
      result.validator.id !== implementation ||
      result.validator.version !== descriptor.implementationVersion
    )
      throw new Error("Validator provenance mismatch");
    return result;
  } catch {
    if (signal.aborted) throw new Error("Publication validation cancelled");
    return {
      contract: PUBLICATION_VALIDATION_CONTRACT,
      outcome: "failed",
      valid: false,
      validator: {
        id: implementation,
        version: descriptor.implementationVersion,
      },
      summary: { fatals: 0, errors: 0, warnings: 0, infos: 0 },
      messages: [],
      truncated: false,
      durationMs: 0,
      peakRssBytes: 0,
      reason: "validator_execution_failed",
    };
  }
}
