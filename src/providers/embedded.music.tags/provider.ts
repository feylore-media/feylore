import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataProvider,
} from "../../shared/metadata-contract/index.js";
import { embeddedMusicTagsDescriptor } from "./descriptor.js";

/** Music tag extraction runs in ingest pipeline; provider fetch is a no-op stub. */
export const embeddedMusicTagsProvider: MetadataProvider = {
  key: embeddedMusicTagsDescriptor.id,
  contractVersion: METADATA_PROVIDER_CONTRACT,
  plugin: {
    version: "1.0.0",
    upstreamId: "embedded.music.tags",
    lookupMethods: [],
  },
  descriptor: embeddedMusicTagsDescriptor,
  async fetch() {
    return null;
  },
};
