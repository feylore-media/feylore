import { z } from "zod";

export const PUBLICATION_VALIDATION_CONTRACT =
  "feylore.publication-validation.v1";
export const DEFAULT_EPUB_VALIDATOR = "feylore.validate.epubcheck-standalone";
export const publicationValidationInput = z.object({
  contract: z.literal(PUBLICATION_VALIDATION_CONTRACT),
  file: z.string().min(1),
  workspace: z.string().min(1),
  format: z.literal("epub"),
  purpose: z.enum(["conversion", "media-overlay", "manual"]),
});
export const validationMessage = z.object({
  id: z.string(),
  severity: z.enum(["fatal", "error", "warning", "info"]),
  message: z.string().max(4096),
  resource: z.string().max(1024).optional(),
  line: z.number().optional(),
  column: z.number().optional(),
});
export const publicationValidationResult = z
  .object({
    contract: z.literal(PUBLICATION_VALIDATION_CONTRACT),
    outcome: z.enum(["valid", "invalid", "unavailable", "failed", "cancelled"]),
    valid: z.boolean(),
    validator: z.object({
      id: z.string(),
      version: z.string(),
      engineVersion: z.string().optional(),
    }),
    summary: z.object({
      fatals: z.number().int().nonnegative(),
      errors: z.number().int().nonnegative(),
      warnings: z.number().int().nonnegative(),
      infos: z.number().int().nonnegative(),
    }),
    messages: z.array(validationMessage).max(1000),
    truncated: z.boolean(),
    durationMs: z.number().nonnegative(),
    peakRssBytes: z.number().nonnegative(),
    reason: z.string().optional(),
  })
  .refine(
    (result) =>
      result.valid === (result.outcome === "valid") &&
      (!result.valid ||
        (result.summary.errors === 0 && result.summary.fatals === 0)),
    "Invalid validation outcome",
  );
export type PublicationValidationResult = z.infer<
  typeof publicationValidationResult
>;
