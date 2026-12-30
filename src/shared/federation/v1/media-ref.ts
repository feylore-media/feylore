import { z } from "zod";

/**
 * Portable Work/Edition reference for federation. Strictly forbids local
 * file IDs, filesystem paths, representation IDs, streaming URLs, or ownership flags.
 */
export const federatedMediaRefSchema = z
  .object({
    title: z.string().min(1).max(500),
    domain: z.enum([
      "book",
      "audiobook",
      "comic",
      "movie",
      "tv_show",
      "tv_episode",
      "album",
      "track",
      "podcast",
      "podcast_episode",
    ]),
    creator: z.string().min(1).max(300).optional(),
    releaseYear: z.number().int().min(1000).max(3000).optional(),
    seasonNumber: z.number().int().min(0).max(500).optional(),
    episodeNumber: z.number().int().min(0).max(5000).optional(),
    identifiers: z
      .array(
        z
          .object({
            scheme: z.enum([
              "isbn10",
              "isbn13",
              "issn",
              "olid",
              "tmdb",
              "imdb",
              "tvdb",
              "musicbrainz",
              "podcast_guid",
              "wikidata",
              "hardcover",
            ]),
            value: z.string().min(1).max(128),
          })
          .strict(),
      )
      .max(20)
      .default([]),
    locatorLabel: z.string().min(1).max(120).optional(),
  })
  .strict();

export type FederatedMediaRef = z.infer<typeof federatedMediaRefSchema>;
