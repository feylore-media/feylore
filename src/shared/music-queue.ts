import { z } from "zod";
export const savedQueueSchema = z
  .object({
    ids: z.array(z.string().uuid()).min(1).max(500),
    index: z.number().int().nonnegative(),
  })
  .refine((value) => value.index < value.ids.length);
export type SavedQueue = z.infer<typeof savedQueueSchema>;
