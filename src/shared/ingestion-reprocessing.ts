import { z } from "zod";
import { moduleProcessingPolicySchema } from "./processing-policy.js";

export const reprocessingTaskSchema = z
  .object({
    ingestItemId: z.uuid(),
    userId: z.uuid(),
    operation: z.enum(["metadata", "conversion", "organization", "storage"]),
    policy: moduleProcessingPolicySchema,
  })
  .strict();
