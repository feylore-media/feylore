import { z } from "zod";

export const PUBLICATION_CONVERSION_CONTRACT =
  "feylore.publication-conversion.v1";
export const conversionFormats = [
  "epub",
  "mobi",
  "azw",
  "azw3",
  "fb2",
] as const;
export const conversionPolicySchema = z.object({
  enabled: z.boolean(),
  target: z.literal("epub-3.3").nullable(),
  implementations: z
    .partialRecord(
      z.enum(conversionFormats),
      z.string().regex(/^[a-z][a-z0-9.-]+$/),
    )
    .optional(),
  skipCompliant: z.boolean().optional(),
  failurePolicy: z.enum(["publish-original", "review"]).optional(),
  allowExternalDerivatives: z.boolean().optional(),
  validator: z
    .object({
      implementation: z.string().regex(/^[a-z][a-z0-9.-]+$/),
      configuration: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});
export const conversionInputSchema = z.object({
  contract: z.literal(PUBLICATION_CONVERSION_CONTRACT),
  source: z.string().min(1),
  sourceFormat: z.enum(conversionFormats),
  output: z.string().min(1),
  workspace: z.string().min(1),
  target: z.literal("epub-3.3"),
  sourceMetadata: z
    .object({
      identifiers: z
        .array(z.object({ id: z.string(), value: z.string() }))
        .max(1000),
    })
    .optional(),
});
export const conversionOutputSchema = z.object({
  contract: z.literal(PUBLICATION_CONVERSION_CONTRACT),
  output: z.string(),
  runtimeVersion: z.string(),
  target: z.literal("epub-3.3"),
});
export type ConversionPolicy = z.infer<typeof conversionPolicySchema>;
export type ConversionInput = z.infer<typeof conversionInputSchema>;
