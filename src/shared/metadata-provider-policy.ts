import { z } from "zod";

export const metadataProviderPolicySchema = z.object({
  positiveTtlMs: z
    .number()
    .int()
    .min(0)
    .max(31_536_000_000)
    .default(7 * 86_400_000),
  negativeTtlMs: z.number().int().min(0).max(604_800_000).default(3_600_000),
  maxEntries: z.number().int().min(1).max(100_000).default(10_000),
  maxBytes: z.number().int().min(1024).max(1_073_741_824).default(104_857_600),
  maxEntryBytes: z.number().int().min(128).max(5_242_880).default(1_048_576),
  claimLeaseMs: z.number().int().min(300).max(300_000).default(120_000),
  coalesceWaitMs: z.number().int().min(100).max(120_000).default(30_000),
  concurrency: z.number().int().min(1).max(16).default(2),
  interactiveReserve: z.number().int().min(1).max(16).default(1),
  requestsPerWindow: z.number().int().min(1).max(100_000).default(60),
  windowMs: z.number().int().min(100).max(86_400_000).default(60_000),
  dailyBudget: z.number().int().min(1).max(1_000_000).default(10_000),
  minIntervalMs: z.number().int().min(0).max(60_000).default(250),
  maxWaitMs: z.number().int().min(100).max(30_000).default(2_000),
  requestLeaseMs: z.number().int().min(300).max(120_000).default(30_000),
  failureThreshold: z.number().int().min(1).max(100).default(3),
  backoffMs: z.number().int().min(100).max(60_000).default(1_000),
  maxBackoffMs: z.number().int().min(100).max(3_600_000).default(60_000),
  circuitMs: z.number().int().min(100).max(86_400_000).default(60_000),
});
export type MetadataProviderPolicy = z.infer<
  typeof metadataProviderPolicySchema
>;
// Unwrap defaults before making fields optional: a PATCH must preserve omitted settings.
export const metadataProviderPolicyPatchSchema: z.ZodType<
  Partial<MetadataProviderPolicy>
> = z
  .object(
    Object.fromEntries(
      Object.entries(metadataProviderPolicySchema.shape).map(([key, field]) => [
        key,
        field.unwrap().optional(),
      ]),
    ),
  )
  .strict();
