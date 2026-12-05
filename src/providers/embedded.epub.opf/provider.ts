import {
  METADATA_PROVIDER_CONTRACT,
  type MetadataProvider,
} from "../../shared/metadata-contract/index.js";
import { embeddedEpubOpfDescriptor } from "./descriptor.js";

/** OPF extraction runs in ingest pipeline; provider fetch is a no-op stub. */
export const embeddedEpubOpfProvider: MetadataProvider = {
  key: embeddedEpubOpfDescriptor.id,
  contractVersion: METADATA_PROVIDER_CONTRACT,
  plugin: {
    version: "1.0.0",
    upstreamId: "embedded.epub.opf",
    lookupMethods: [],
  },
  descriptor: embeddedEpubOpfDescriptor,
  async fetch() {
    return null;
  },
};
