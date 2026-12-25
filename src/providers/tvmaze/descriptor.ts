import type { MetadataSourceDescriptor } from "../../shared/metadata-contract/index.js";

/**
 * TVmaze instance-level metadata provider.
 * Keyless, zero-configuration public TV API with airing schedules and cast.
 */
export const tvmazeDescriptor: MetadataSourceDescriptor = {
  id: "tvmaze",
  name: "TVmaze",
  mediaModules: ["video"],
  sourceType: "api",
  sourceCategory: "provider",
  fields: [
    "title",
    "description",
    "genres",
    "cover",
    "cast",
    "releaseDate",
    "runtime",
    "rating",
    "studio",
  ],
  implemented: true,
};
