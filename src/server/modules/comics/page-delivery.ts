import { createHash } from "node:crypto";
import {
  pageIndexFor,
  transformPage,
  transforms,
  trailingHalf,
} from "./page-layout.js";
import { and, eq, sql, asc } from "drizzle-orm";
import type { AppConfig } from "../../config.js";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import {
  type ArchiveEntry,
  inspectArchive,
  readArchiveEntryBuffer,
} from "../media-extraction/archive.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";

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
  private pendingPages = new Map<string, Promise<Buffer>>();
  private indexes = new Map<
    string,
    { entries: ArchiveEntry[]; weight: number }
  >();
  private indexBytes = 0;

  constructor(
    private readonly db: Database,
    private readonly files: FileService,
    private readonly config: AppConfig,
  ) {}

  async getManifest(userId: string, comicId: string, representationId: string) {
    const source = await this.getSource(userId, comicId, representationId);
    const entries = await this.inspect(
      source.file.fullPath,
      source.format,
      source.key,
    );
    const { images, revision } = pageIndexFor(entries);
    const correctionsMatchContent = source.details.contentRevision === revision;
    const layout = correctionsMatchContent ? source.details.layout : null;
    const edits = new Map(layout?.edits?.map((e) => [e.index, e]));
    const excluded = new Set(
      correctionsMatchContent ? source.details.excludedPageIndices : [],
    );
    const pages = (layout?.order ?? images.map((_, i) => i)).flatMap(
      (index) => {
        const entry = images[index]!,
          edit = edits.get(index);
        const identity = createHash("sha256")
          .update(JSON.stringify([entry.name, entry.size, entry.crc]))
          .digest("hex");
        return (edit?.split ? [index, index + trailingHalf] : [index]).map(
          (pageIndex) => ({
            pageIndex,
            sourceIndex: index,
            contentRevision: revision,
            splitHalf: edit?.split
              ? (pageIndex === index) === (edit.split === "ltr")
                ? "left"
                : "right"
              : null,
            resourceFingerprint: edit?.split
              ? identity +
                ":" +
                (edit.rotation ?? 0) +
                ":" +
                ((pageIndex === index) === (edit.split === "ltr")
                  ? "left"
                  : "right")
              : identity,
            solo: edit?.solo ?? false,
            split: !!edit?.split,
            href: entry.name,
            size: entry.size,
            contentType: transforms(edit)
              ? "image/png"
              : contentTypeFor(entry.name),
            excluded: excluded.has(index),
          }),
        );
      },
    );
    return {
      comicId,
      representationId,
      layout,
      sourceCount: images.length,
      revisionMismatch:
        !!source.details.contentRevision && !correctionsMatchContent,
      pageCount: pages.length,
      manualCoverPageIndex: correctionsMatchContent
        ? source.details.manualCoverPageIndex
        : null,
      contentRevision: revision,
      pages,
    };
  }

  async getPage(
    userId: string,
    comicId: string,
    representationId: string,
    pageIndex: number,
  ) {
    if (!Number.isSafeInteger(pageIndex) || pageIndex < 0)
      throw new NotFoundError("Comic page not found");
    const source = await this.getSource(userId, comicId, representationId);
    const { images, revision } = pageIndexFor(
      await this.inspect(source.file.fullPath, source.format, source.key),
    );
    const index = pageIndex % trailingHalf;
    const edit =
      source.details.contentRevision === revision
        ? source.details.layout?.edits?.find((e) => e.index === index)
        : undefined;
    const entry = images[index];
    if (
      !entry ||
      pageIndex >= 2 * trailingHalf ||
      (pageIndex >= trailingHalf && !edit?.split)
    )
      throw new NotFoundError("Comic page not found");
    const contentType = transforms(edit)
      ? "image/png"
      : contentTypeFor(entry.name);
    const cacheKey = JSON.stringify([source.key, pageIndex, edit]);
    const cached = this.cache.get(cacheKey);
    if (cached) {
      this.cache.delete(cacheKey);
      this.cache.set(cacheKey, cached);
      return { ...cached, pageIndex, href: entry.name };
    }

    const maxPageBytes = Math.min(
      PAGE_CACHE_MAX_BYTES,
      this.config.INGEST_ARCHIVE_MAX_EXPANDED_BYTES,
    );
    if (entry.size > maxPageBytes)
      throw new ValidationError(
        "Comic page exceeds the page delivery size limit",
      );
    // Readers may request a cover and the same first page concurrently.
    let pending = this.pendingPages.get(cacheKey);
    if (!pending) {
      pending = readArchiveEntryBuffer(
        source.file.fullPath,
        entry,
        maxPageBytes,
      ).then((body) =>
        edit && transforms(edit)
          ? transformPage(body, edit, pageIndex >= trailingHalf)
          : body,
      );
      if (this.pendingPages.size < PAGE_CACHE_MAX_ENTRIES)
        this.pendingPages.set(cacheKey, pending);
    }
    let body: Buffer;
    try {
      body = await pending;
    } finally {
      if (this.pendingPages.get(cacheKey) === pending)
        this.pendingPages.delete(cacheKey);
    }
    if (this.cache.has(cacheKey))
      return { body, contentType, pageIndex, href: entry.name };
    this.cache.set(cacheKey, { body, contentType });
    this.cacheBytes += body.byteLength;
    while (
      this.cacheBytes > PAGE_CACHE_MAX_BYTES ||
      this.cache.size > PAGE_CACHE_MAX_ENTRIES
    ) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) break;
      this.cacheBytes -= this.cache.get(oldestKey)?.body.byteLength ?? 0;
      this.cache.delete(oldestKey);
    }
    return { body, contentType, pageIndex, href: entry.name };
  }

  private async getSource(
    userId: string,
    comicId: string,
    representationId: string,
  ) {
    const rows = await this.db
      .select({
        representation: schema.representations,
        file: schema.files,
        details: schema.comicRepresentationDetails,
      })
      .from(schema.comics)
      .innerJoin(
        schema.libraryMemberships,
        and(
          eq(schema.libraryMemberships.targetType, "comic"),
          eq(schema.libraryMemberships.targetId, schema.comics.id),
          eq(schema.libraryMemberships.userId, userId),
        ),
      )
      .innerJoin(
        schema.creativeWorkExpressions,
        and(
          eq(schema.creativeWorkExpressions.workType, "comic"),
          eq(schema.creativeWorkExpressions.workId, schema.comics.id),
        ),
      )
      .innerJoin(
        schema.creativeWorkManifestations,
        eq(
          schema.creativeWorkManifestations.expressionId,
          schema.creativeWorkExpressions.id,
        ),
      )
      .innerJoin(
        schema.representations,
        eq(
          schema.representations.manifestationId,
          schema.creativeWorkManifestations.id,
        ),
      )
      .innerJoin(
        schema.representationFiles,
        and(
          eq(
            schema.representationFiles.representationId,
            schema.representations.id,
          ),
          sql`(${schema.representationFiles.role} is null or ${schema.representationFiles.role}='primary')`,
        ),
      )
      .innerJoin(
        schema.files,
        eq(schema.files.id, schema.representationFiles.fileId),
      )
      .leftJoin(
        schema.comicRepresentationDetails,
        eq(
          schema.comicRepresentationDetails.representationId,
          schema.representations.id,
        ),
      )
      .where(
        and(
          eq(schema.comics.id, comicId),
          eq(schema.representations.id, representationId),
          eq(schema.representations.status, "active"),
        ),
      )
      .orderBy(asc(schema.representationFiles.sortOrder))
      .limit(1);
    const row = rows[0];
    if (
      !row ||
      row.file.missingAt ||
      row.representation.removedAt ||
      row.representation.unavailableAt
    )
      throw new NotFoundError("Comic representation not found");
    const format = row.representation.format.toLowerCase();
    if (!(format === "cbz" || format === "cbr" || format === "cb7")) {
      throw new ValidationError(
        "This comic representation does not contain archive pages",
      );
    }
    const adapter = this.files
      .getStorageService()
      .getAdapter(row.file.storageLocationId);
    const fullPath = await adapter.resolve(row.file.relativePath);
    const stat = await adapter.stat(row.file.relativePath);
    const key = [
      representationId,
      format,
      row.file.id,
      row.file.checksum,
      stat.size,
      stat.mtimeMs,
      stat.ctimeMs,
    ].join(":");
    const details = row.details;
    return {
      format:
        format === "cbz"
          ? undefined
          : format === "cbr"
            ? ("rar" as const)
            : ("7z" as const),
      key,
      file: { ...row.file, fullPath },
      representation: row.representation,
      details: {
        layout: details?.layout,
        excludedPageIndices:
          (details?.excludedPageIndices as number[] | undefined) ?? [],
        manualCoverPageIndex: details?.manualCoverPageIndex ?? null,
        contentRevision: details?.contentRevision ?? null,
      },
    };
  }

  private async inspect(
    file: string,
    format: "rar" | "7z" | undefined,
    key: string,
  ) {
    const hit = this.indexes.get(key);
    if (hit) {
      this.indexes.delete(key);
      this.indexes.set(key, hit);
      return hit.entries;
    }
    const entries = await inspectArchive(file, this.config, {
      publicationMembers: true,
      format,
    });
    // Bound both large directories and long names. Never retain extracted archives.
    const weight = entries.reduce(
      (total, entry) => total + 256 + 2 * entry.name.length,
      0,
    );
    const budget = 2 * 1024 * 1024;
    if (weight <= budget && !this.indexes.has(key)) {
      this.indexes.set(key, { entries, weight });
      this.indexBytes += weight;
      while (this.indexBytes > budget || this.indexes.size > 32) {
        const oldest = this.indexes.keys().next().value!;
        this.indexBytes -= this.indexes.get(oldest)!.weight;
        this.indexes.delete(oldest);
      }
    }
    return entries;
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
