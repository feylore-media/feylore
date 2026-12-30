import { and, eq } from "drizzle-orm";
import JSZip from "jszip";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { generateId } from "../../security/crypto.js";
import type { FileService } from "../files/service.js";
import {
  EXTRACTOR_EPUB_OPF,
  extractEpubOpfFromFile,
  readEpubContainer,
  parseOpf,
} from "../metadata/extractors/epub-opf.js";

export const EXTRACTOR_BOOK_TECHNICAL = "book-technical";

export interface BookTechnicalProperties {
  format: string;
  mediaType: string | null;
  fileSize: number;
  checksum?: string;
  pageCount?: number;
  durationSeconds?: number;
  epubVersion?: string;
  mediaOverlays?: boolean;
  layout?: "fixed" | "reflowable";
  readingDirection?: "ltr" | "rtl" | "auto";
  language?: string;
  hasNavigation?: boolean;
  validationStatus?: "valid" | "warnings" | "invalid" | "unchecked";
  drmStatus?: "none" | "encrypted" | "unknown";
  pdfVersion?: string;
  encrypted?: boolean;
  imageCount?: number;
  hasComicInfo?: boolean;
  inAppReaderSupported: boolean;
  mediaOverlaysSupported: boolean;
  downloadOnlyReason?: string;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|avif|bmp)$/i;

function epubVersionFromOpfXml(opfXml: string): string | undefined {
  const match = opfXml.match(/<package[^>]*\bversion="([^"]+)"/i);
  return match?.[1];
}

function readingDirectionFromOpfXml(
  opfXml: string,
): "ltr" | "rtl" | "auto" | undefined {
  const match = opfXml.match(
    /<spine[^>]*\bpage-progression-direction="([^"]+)"/i,
  );
  const dir = match?.[1]?.toLowerCase();
  if (dir === "rtl" || dir === "ltr" || dir === "default") {
    return dir === "default" ? "auto" : dir;
  }
  return "ltr";
}

function layoutFromReadingOrder(
  readingOrder: Array<{ properties?: string[] }>,
): "fixed" | "reflowable" {
  const isFixed = readingOrder.some((item) =>
    item.properties?.includes("rendition:layout-pre-paginated"),
  );
  return isFixed ? "fixed" : "reflowable";
}

function parsePdfFacts(buf: Buffer): {
  pdfVersion?: string;
  pageCount?: number;
  encrypted: boolean;
} {
  const head = buf.subarray(0, 64).toString("latin1");
  const versionMatch = head.match(/%PDF-(\d+\.\d+)/);
  const text = buf
    .subarray(0, Math.min(buf.length, 2 * 1024 * 1024))
    .toString("latin1");
  const encrypted = /\/Encrypt\b/.test(text);
  let pageCount: number | undefined;
  const countMatches = [
    ...text.matchAll(/\/Type\s*\/Pages[\s\S]{0,400}?\/Count\s+(\d+)/g),
  ];
  if (countMatches.length > 0) {
    const maxCount = Math.max(...countMatches.map((m) => Number(m[1])));
    if (Number.isFinite(maxCount) && maxCount > 0) pageCount = maxCount;
  }
  if (pageCount === undefined) {
    const pageObjs = text.match(/\/Type\s*\/Page\b(?!s)/g);
    if (pageObjs && pageObjs.length > 0) pageCount = pageObjs.length;
  }
  return {
    pdfVersion: versionMatch?.[1],
    pageCount,
    encrypted,
  };
}

/**
 * Extracts technical properties for EPUB, PDF, CBZ, MOBI/AZW3 and caches them in
 * `file_technical_metadata` so detail requests never repeatedly inspect publication archives.
 */
export async function extractAndCacheBookTechnicalMetadata(
  db: Database,
  files: FileService,
  fileId: string,
  format: string,
): Promise<Record<string, unknown>> {
  const fmt = format.toLowerCase();
  let payload: Record<string, unknown> = { format: fmt };

  try {
    if (fmt === "epub") {
      const { zip } = await extractEpubOpfFromFile(files, fileId);
      const { opfDir, opfXml } = await readEpubContainer(zip);
      const parsed = parseOpf(opfXml, opfDir);
      const hasEncryption = !!zip.file("META-INF/encryption.xml");
      const mediaOverlays = !!parsed.mediaOverlayMeta;
      const durationMatch = opfXml.match(
        /<meta[^>]*property="media:duration"[^>]*>([^<]+)<\/meta>/i,
      );
      let durationSeconds: number | undefined;
      if (durationMatch?.[1]) {
        const parts = durationMatch[1].trim().split(":").map(Number);
        if (parts.length === 3 && parts.every(Number.isFinite)) {
          durationSeconds = Math.round(
            parts[0]! * 3600 + parts[1]! * 60 + parts[2]!,
          );
        } else if (parts.length === 2 && parts.every(Number.isFinite)) {
          durationSeconds = Math.round(parts[0]! * 60 + parts[1]!);
        }
      }
      payload = {
        format: "epub",
        epubVersion: epubVersionFromOpfXml(opfXml) ?? "3.0",
        mediaOverlays,
        durationSeconds,
        layout: layoutFromReadingOrder(parsed.readingOrder),
        readingDirection: readingDirectionFromOpfXml(opfXml),
        language: parsed.language,
        hasNavigation: !!parsed.navHref,
        drmStatus: hasEncryption ? "encrypted" : "none",
        validationStatus: "unchecked",
      };
    } else if (fmt === "pdf") {
      const buf = await files.readBuffer(fileId);
      const pdf = parsePdfFacts(buf);
      payload = {
        format: "pdf",
        pdfVersion: pdf.pdfVersion,
        pageCount: pdf.pageCount,
        encrypted: pdf.encrypted,
        drmStatus: pdf.encrypted ? "encrypted" : "none",
      };
    } else if (fmt === "cbz") {
      const buf = await files.readBuffer(fileId);
      const zip = await JSZip.loadAsync(buf);
      const names = Object.keys(zip.files).filter((n) => !zip.files[n]?.dir);
      const imageCount = names.filter((n) => IMAGE_EXT_RE.test(n)).length;
      const hasComicInfo = names.some((n) => /(^|\/)comicinfo\.xml$/i.test(n));
      payload = {
        format: "cbz",
        pageCount: imageCount,
        imageCount,
        hasComicInfo,
        drmStatus: "none",
      };
    } else if (
      fmt === "cbr" ||
      fmt === "mobi" ||
      fmt === "azw3" ||
      fmt === "azw"
    ) {
      payload = {
        format: fmt,
        drmStatus: "unknown",
      };
    }
  } catch {
    // Keep minimal cached marker so repeated detail requests do not re-attempt failing archive parses
    payload = { format: fmt, parseFailed: true };
  }

  const extractor =
    fmt === "epub" ? EXTRACTOR_EPUB_OPF : EXTRACTOR_BOOK_TECHNICAL;
  const existing = await db.query.fileTechnicalMetadata.findFirst({
    where: and(
      eq(schema.fileTechnicalMetadata.fileId, fileId),
      eq(schema.fileTechnicalMetadata.extractor, extractor),
    ),
  });

  if (existing) {
    await db
      .update(schema.fileTechnicalMetadata)
      .set({
        payload: { ...(existing.payload ?? {}), ...payload },
        extractedAt: new Date(),
      })
      .where(eq(schema.fileTechnicalMetadata.id, existing.id));
  } else {
    await db.insert(schema.fileTechnicalMetadata).values({
      id: generateId(),
      fileId,
      extractor,
      payload,
    });
  }

  return payload;
}

export function buildTechnicalSummaryFromCachedPayload(
  format: string,
  fileMeta: {
    size: number;
    checksum: string | null;
    mediaType: string | null;
    unavailable?: boolean;
    missingAt?: string | null;
  },
  cachedPayload?: Record<string, unknown> | null,
): BookTechnicalProperties {
  const fmt = format.toLowerCase();
  const payload = cachedPayload ?? {};
  const isEpub = fmt === "epub";
  const isPdf = fmt === "pdf";
  const drmStatus =
    payload.drmStatus === "none" ||
    payload.drmStatus === "encrypted" ||
    payload.drmStatus === "unknown"
      ? payload.drmStatus
      : undefined;
  const unavailable = Boolean(fileMeta.unavailable || fileMeta.missingAt);
  const inAppReaderSupported =
    (isEpub || isPdf) && !unavailable && drmStatus !== "encrypted";
  const mediaOverlays =
    typeof payload.mediaOverlays === "boolean"
      ? payload.mediaOverlays
      : Boolean(payload.mediaOverlayMeta);

  let downloadOnlyReason: string | undefined;
  if (unavailable) {
    downloadOnlyReason = "File is currently unavailable in storage.";
  } else if (!isEpub && !isPdf) {
    downloadOnlyReason = `In-app reading is supported for EPUB and PDF in V1; ${fmt.toUpperCase()} files are available for download.`;
  } else if (drmStatus === "encrypted") {
    downloadOnlyReason =
      "DRM-protected EPUB cannot be rendered in the web reader.";
  }

  return {
    format: fmt,
    mediaType: fileMeta.mediaType,
    fileSize: fileMeta.size,
    checksum: fileMeta.checksum ?? undefined,
    pageCount:
      typeof payload.pageCount === "number" ? payload.pageCount : undefined,
    durationSeconds:
      typeof payload.durationSeconds === "number"
        ? payload.durationSeconds
        : undefined,
    epubVersion:
      typeof payload.epubVersion === "string" ? payload.epubVersion : undefined,
    mediaOverlays: isEpub ? mediaOverlays : undefined,
    layout:
      payload.layout === "fixed" || payload.layout === "reflowable"
        ? payload.layout
        : undefined,
    readingDirection:
      payload.readingDirection === "ltr" ||
      payload.readingDirection === "rtl" ||
      payload.readingDirection === "auto"
        ? payload.readingDirection
        : undefined,
    language:
      typeof payload.language === "string" ? payload.language : undefined,
    hasNavigation:
      typeof payload.hasNavigation === "boolean"
        ? payload.hasNavigation
        : typeof payload.navHref === "string"
          ? true
          : undefined,
    validationStatus:
      payload.validationStatus === "valid" ||
      payload.validationStatus === "warnings" ||
      payload.validationStatus === "invalid" ||
      payload.validationStatus === "unchecked"
        ? payload.validationStatus
        : undefined,
    drmStatus,
    pdfVersion:
      typeof payload.pdfVersion === "string" ? payload.pdfVersion : undefined,
    encrypted:
      typeof payload.encrypted === "boolean" ? payload.encrypted : undefined,
    imageCount:
      typeof payload.imageCount === "number" ? payload.imageCount : undefined,
    hasComicInfo:
      typeof payload.hasComicInfo === "boolean"
        ? payload.hasComicInfo
        : undefined,
    inAppReaderSupported,
    mediaOverlaysSupported: isEpub && mediaOverlays && !unavailable,
    downloadOnlyReason,
  };
}
