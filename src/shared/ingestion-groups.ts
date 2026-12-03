import { z } from "zod";

export const ingestionGroupDefinition = z
  .object({
    key: z.string().min(1).max(200),
    module: z.enum(["audiobooks", "music"]),
    title: z.string().trim().min(1).max(500),
    publication: z.enum(["coordinated", "incremental"]).default("coordinated"),
    artists: z.array(z.string().trim().min(1).max(200)).max(32).default([]),
    members: z
      .array(
        z
          .object({
            name: z.string().min(1).max(1024),
            role: z
              .enum(["content", "artwork", "metadata", "grouping", "playlist"])
              .default("content"),
            disc: z.number().int().min(1).max(999).optional(),
            track: z.number().int().min(1).max(99999).optional(),
            required: z.boolean().default(true),
          })
          .strict(),
      )
      .min(1)
      .max(128),
  })
  .strict();
export type GroupDefinition = z.infer<typeof ingestionGroupDefinition>;
