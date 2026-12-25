import type { MetadataSourceDescriptor } from "../../shared/metadata-contract/index.js";

/**
 * TMDB instance-level metadata provider.
 * Uses instance-configured API credentials only (never personal user credentials).
 */
export const tmdbDescriptor: MetadataSourceDescriptor = {
  id: "tmdb",
  name: "TMDB",
  mediaModules: ["video"],
  sourceType: "api",
  sourceCategory: "provider",
  fields: [
    "title",
    "description",
    "genres",
    "cover",
    "director",
    "cast",
    "releaseDate",
    "runtime",
    "rating",
    "studio",
  ],
  configSchema: [
    {
      key: "apiKey",
      label: "TMDB API Key or Read Access Token",
      type: "secret",
      required: true,
      description:
        "Instance-level TMDB v3 API key or v4 Read Access Token for metadata, artwork, and cast enrichment.",
    },
    {
      key: "language",
      label: "Metadata Language",
      type: "text",
      required: false,
      description: "BCP-47 language tag sent to TMDB (default: en-US).",
    },
  ],
  implemented: true,
};
