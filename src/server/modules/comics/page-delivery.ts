import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { AppConfig } from "../../config.js";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import { inspectArchive, readArchiveEntryBuffer } from "../media-extraction/archive.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";

const PAGE_IMAGE_RE = /\.(?:avif|gif|jpe?g|png|webp)$/i;
const PAGE_CACHE_MAX_BYTES = 64 * 1024 * 1024;
const PAGE_CACHE_MAX_ENTRIES = 48;

interface PageCacheValue {
  body: Buffer;
  contentType: string;
}

/** Authenticated, representation-scoped archive page access. Cache keys include
 * the backing file checksum and are checked only after membership authorization. */
export class ComicPageDeliveryService {
  private cache = new Map<string, PageCacheValue>();
  private cacheBytes = 0;

  constructor(
    private readonly db: Database,
    private readonly files: FileService,
    private readonly config: AppConfig,
  ) {}

  async getManifest(userId: string, comicId: string, representationId: string) {
    const source = await this.getSource(userId, comicId, representationId);
    const entries = await this.inspect(source.file.fullPath, source.format);
    const pageEntries = entries.filter((entry) => PAGE_IMAGE_RE.test(entry.name)).sort((a, b) => naturalCompare(a.name, b.name));
    const revision = createHash("sha256")
      .update(JSON.stringify(pageEntries.map((entry) => [entry.name, entry.size, entry.crc])))
      .digest("hex");
    const correctionsMatchContent = source.details.contentRevision === revision;
    const pages = pageEntries
      .map((entry, pageIndex) => ({
        pageIndex,
        href: entry.name,
        size: entry.size,
        contentType: contentTypeFor(entry.name),
        excluded: correctionsMatchContent && source.details.excludedPageIndices.includes(pageIndex),
      }));
    return {
      comicId,
      representationId,
      pageCount: pages.length,
      manualCoverPageIndex: correctionsMatchContent ? source.details.manualCoverPageIndex : null,
      contentRevision: revision,
      pages,
    };
  }

  async getPage(userId: string, comicId: string, representationId: string, pageIndex: number) {
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) throw new NotFoundError("Comic page not found");
    const source = await this.getSource(userId, comicId, representationId);
    const entries = (await this.inspect(source.file.fullPath, source.format))
      .filter((entry) => PAGE_IMAGE_RE.test(entry.name))
      .sort((a, b) => naturalCompare(a.name, b.name));
    const entry = entries[pageIndex];
    if (!entry) throw new NotFoundError("Comic page not found");

    const contentType = contentTypeFor(entry.name);
    const cacheKey = `${representationId}:${entry.name}:${entry.size}:${entry.crc}:${pageIndex}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      return { ...cached, pageIndex, href: entry.name };
    }

    const maxPageBytes = Math.min(PAGE_CACHE_MAX_BYTES, this.config.INGEST_ARCHIVE_MAX_EXPANDED_BYTES);
    if (entry.size > maxPageBytes) throw new ValidationError("Comic page exceeds the page delivery size limit");
    const body = await readArchiveEntryBuffer(source.file.fullPath, entry, maxPageBytes);
    this.cache.set(cacheKey, { body, contentType });
    this.cacheBytes += body.byteLength;
    while (this.cacheBytes > PAGE_CACHE_MAX_BYTES || this.cache.size > PAGE_CACHE_MAX_ENTRIES) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) break;
      this.cacheBytes -= this.cache.get(oldestKey)?.body.byteLength ?? 0;
      this.cache.delete(oldestKey);
    }
    return { body, contentType, pageIndex, href: entry.name };
  }

  private async getSource(userId: string, comicId: string, representationId: string) {
    const rows = await this.db
      .select({ representation: schema.representations, file: schema.files, details: schema.comicRepresentationDetails })
      .from(schema.comics)
      .innerJoin(schema.libraryMemberships, and(
        eq(schema.libraryMemberships.targetType, "comic"),
        eq(schema.libraryMemberships.targetId, schema.comics.id),
        eq(schema.libraryMemberships.userId, userId),
      ))
      .innerJoin(schema.creativeWorkExpressions, and(
        eq(schema.creativeWorkExpressions.workType, "comic"),
        eq(schema.creativeWorkExpressions.workId, schema.comics.id),
      ))
      .innerJoin(schema.creativeWorkManifestations, eq(schema.creativeWorkManifestations.expressionId, schema.creativeWorkExpressions.id))
      .innerJoin(schema.representations, eq(schema.representations.manifestationId, schema.creativeWorkManifestations.id))
      .innerJoin(schema.representationFiles, eq(schema.representationFiles.representationId, schema.representations.id))
      .innerJoin(schema.files, eq(schema.files.id, schema.representationFiles.fileId))
      .leftJoin(schema.comicRepresentationDetails, eq(schema.comicRepresentationDetails.representationId, schema.representations.id))
      .where(and(eq(schema.comics.id, comicId), eq(schema.representations.id, representationId), eq(schema.representations.status, "active")))
      .limit(1);
    const row = rows[0];
    if (!row || row.file.missingAt) throw new NotFoundError("Comic representation not found");
    const format = row.representation.format.toLowerCase();
    if (!(format === "cbz" || format === "cbr" || format === "cb7")) {
      throw new ValidationError("This comic representation does not contain archive pages");
    }
    const adapter = this.files.getStorageService().getAdapter(row.file.storageLocationId);
    const fullPath = await adapter.resolve(row.file.relativePath);
    const details = row.details;
    return {
      format: format === "cbz" ? undefined : format === "cbr" ? "rar" as const : "7z" as const,
      file: { ...row.file, fullPath },
      representation: row.representation,
      details: {
        excludedPageIndices: (details?.excludedPageIndices as number[] | undefined) ?? [],
        manualCoverPageIndex: details?.manualCoverPageIndex ?? null,
        contentRevision: details?.contentRevision ?? null,
      },
    };
  }

  private inspect(file: string, format: "rar" | "7z" | undefined) {
    return inspectArchive(file, this.config, { publicationMembers: true, format });
  }
}

function contentTypeFor(name: string) {
  const ext = name.split(".").at(-1)?.toLowerCase();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  return "image/avif";
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
function naturalCompare(a: string, b: string) {
  return collator.compare(a.replaceAll("\\", "/"), b.replaceAll("\\", "/"));
}
