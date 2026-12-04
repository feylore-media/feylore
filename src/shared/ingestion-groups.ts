import { z } from "zod";

export const ingestionGroupDefinition = z
  .object({
    key: z.string().min(1).max(200),
    module: z.enum([
      "books",
      "comics",
      "audiobooks",
      "music",
      "movies",
      "tv",
      "podcasts",
      "ttrpg",
    ]),
    title: z.string().trim().min(1).max(500),
    publication: z.enum(["coordinated", "incremental"]).default("coordinated"),
    artists: z.array(z.string().trim().min(1).max(200)).max(32).default([]),
    inference: z
      .object({
        version: z.literal(1),
        strategy: z.string().min(1).max(64),
        evidence: z.array(z.string().max(200)).min(1).max(16),
      })
      .strict()
      .optional(),
    podcast: z
      .object({
        showTitle: z.string().trim().min(1).max(500),
        guid: z.string().trim().min(1).max(1024).optional(),
        episodeNumber: z.number().int().min(0).max(99999).optional(),
        seasonNumber: z.number().int().min(0).max(999).optional(),
        publishedAt: z.string().datetime({ offset: true }).optional(),
      })
      .strict()
      .optional(),
    ttrpg: z
      .object({
        resourceType: z
          .enum([
            "core-rulebook",
            "adventure",
            "supplement",
            "setting",
            "bestiary",
            "map",
            "handout",
            "publication",
          ])
          .default("publication"),
        system: z.string().trim().min(1).max(200).optional(),
        publisher: z.string().trim().min(1).max(200).optional(),
        edition: z.string().trim().min(1).max(200).optional(),
        series: z.string().trim().min(1).max(200).optional(),
        tags: z.array(z.string().trim().min(1).max(100)).max(64).default([]),
      })
      .strict()
      .optional(),
    video: z
      .object({
        releaseDate: z
          .string()
          .regex(/^\d{4}(?:-\d{2}-\d{2})?$/)
          .optional(),
        showTitle: z.string().trim().min(1).max(500).optional(),
        seasonNumber: z.number().int().min(0).max(999).optional(),
        episodeNumbers: z
          .array(z.number().int().min(0).max(99999))
          .min(1)
          .max(32)
          .optional(),
      })
      .strict()
      .optional(),
    members: z
      .array(
        z
          .object({
            name: z.string().min(1).max(1024),
            role: z
              .enum([
                "content",
                "artwork",
                "metadata",
                "grouping",
                "playlist",
                "subtitle",
                "show-artwork",
                "asset",
              ])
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
