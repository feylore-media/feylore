import { eq, and } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import type {
  EpubTechnicalSummary,
  RepresentationCapabilities,
} from "../../../shared/books.js";
import { EXTRACTOR_EPUB_OPF } from "../metadata/extractors/epub-opf.js";
import {
  EXTRACTOR_BOOK_TECHNICAL,
  buildTechnicalSummaryFromCachedPayload,
  extractAndCacheBookTechnicalMetadata,
  type BookTechnicalProperties,
} from "./technical-metadata.js";

export interface EpubRepresentationDetails {
  capabilities: RepresentationCapabilities;
  technical: EpubTechnicalSummary;
  properties: BookTechnicalProperties;
}

/**
 * Resolves cached technical metadata for any book representation format
 * (EPUB, PDF, CBZ, CBR, MOBI, AZW3). Reads `file_technical_metadata` without
 * repeatedly inspecting archives on every detail request. Only performs a
 * one-time backfill extraction if no complete cached record exists yet.
 */
export async function resolveEpubRepresentationDetails(
  db: Database,
  files: FileService,
  fileId: string,
  fileMeta: {
    size: number;
    checksum: string | null;
    mediaType: string | null;
    format?: string;
    unavailable?: boolean;
    missingAt?: string | null;
  },
): Promise<EpubRepresentationDetails | null> {
  const format = (fileMeta.format ?? "epub").toLowerCase();
  const extractor =
    format === "epub" ? EXTRACTOR_EPUB_OPF : EXTRACTOR_BOOK_TECHNICAL;

  const stored = await db.query.fileTechnicalMetadata.findFirst({
    where: and(
      eq(schema.fileTechnicalMetadata.fileId, fileId),
      eq(schema.fileTechnicalMetadata.extractor, extractor),
    ),
  });

  let payload = stored?.payload ?? null;
  const isComplete =
    payload !== null &&
    (payload.parseFailed === true ||
      (format === "epub"
        ? typeof payload.epubVersion === "string" &&
          typeof payload.layout === "string" &&
          (typeof payload.mediaOverlays === "boolean" ||
            payload.mediaOverlayMeta !== undefined)
        : typeof payload.format === "string"));

  if (!isComplete && !fileMeta.unavailable && !fileMeta.missingAt) {
    payload = await extractAndCacheBookTechnicalMetadata(
      db,
      files,
      fileId,
      format,
    );
  }

  const properties = buildTechnicalSummaryFromCachedPayload(
    format,
    fileMeta,
    payload,
  );

  const capabilities: RepresentationCapabilities = {};
  if (properties.epubVersion) capabilities.epubVersion = properties.epubVersion;
  if (properties.mediaOverlays === true) capabilities.mediaOverlays = true;
  if (properties.layout) capabilities.layout = properties.layout;

  const technical: EpubTechnicalSummary = {
    ...capabilities,
    readingDirection: properties.readingDirection,
    language: properties.language,
    hasNavigation: properties.hasNavigation,
    fileSize: properties.fileSize,
    checksum: properties.checksum,
    mediaType: properties.mediaType,
    validationStatus: properties.validationStatus,
    drmStatus: properties.drmStatus,
    pageCount: properties.pageCount,
    durationSeconds: properties.durationSeconds,
    pdfVersion: properties.pdfVersion,
    imageCount: properties.imageCount,
    inAppReaderSupported: properties.inAppReaderSupported,
    mediaOverlaysSupported: properties.mediaOverlaysSupported,
    downloadOnlyReason: properties.downloadOnlyReason,
  };

  return { capabilities, technical, properties };
}
