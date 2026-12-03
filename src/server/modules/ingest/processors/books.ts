import path from "node:path";
import {
  inferFormatFromPath,
  titleFromPath,
} from "../../../../shared/subject.js";
import type { BooksService } from "../../books/service.js";
import type { FileService } from "../../files/service.js";
import type { MetadataService } from "../../metadata/service.js";
import type { MetadataPolicyService } from "../../metadata/policy.js";
import type { MetadataCanonicalService } from "../../metadata/canonical.js";
import type { MetadataProviderRegistry } from "../../metadata/registry.js";
import type { CoverPipeline } from "../../metadata/cover.js";
import type { JobService } from "../../jobs/service.js";
import type { LibraryService } from "../../libraries/service.js";
import type { RepresentationService } from "../../representations/service.js";
import type {
  DetectionResult,
  IdentificationResult,
  IngestContext,
  IngestDomainProcessor,
  MetadataResult,
  OrganizationResult,
} from "../domain-processor.js";
import { runBookMetadataResolution } from "../../metadata/book-metadata-resolution.js";
import { organizeIngestFile } from "./processing-organize.js";
import { IngestFileLifecycle } from "../file-lifecycle.js";
import type { ProcessingPolicyResolver } from "../../processing/policy-resolver.js";
import type { MetadataFormattingService } from "../../metadata/formatting.js";
import { resolveProcessingModuleFromFilename } from "../../processing/policy-resolver.js";
import type { CapabilityRegistry } from "../capability-registry.js";

const BOOK_EXTENSIONS = new Set([
  ".epub",
  ".pdf",
  ".cbz",
  ".cbr",
  ".mobi",
  ".azw3",
]);

export class BooksIngestProcessor implements IngestDomainProcessor {
  readonly domain = "book";
  private readonly fileLifecycle = new IngestFileLifecycle();

  constructor(
    private readonly books: BooksService,
    private readonly files: FileService,
    private readonly metadata: MetadataService,
    private readonly metadataPolicy: MetadataPolicyService,
    private readonly metadataCanonical: MetadataCanonicalService,
    private readonly metadataRegistry: MetadataProviderRegistry,
    private readonly coverPipeline: CoverPipeline,
    private readonly libraries: LibraryService,
    private readonly representations: RepresentationService,
    private readonly jobs: JobService,
    private readonly processingPolicyResolver: ProcessingPolicyResolver,
    private readonly metadataFormatting: MetadataFormattingService,
    private readonly capabilities: CapabilityRegistry,
  ) {}

  detect(
    filename: string,
    mediaType?: string | null,
    _hints?: import("../domain-router.js").DetectionHints,
  ): DetectionResult {
    const ext = path.extname(filename).toLowerCase();
    if (BOOK_EXTENSIONS.has(ext)) {
      return {
        domain: "book",
        contentType: "book",
        format: inferFormatFromPath(filename),
        confidence: "high",
      };
    }
    if (mediaType?.includes("epub") || mediaType?.includes("pdf")) {
      return {
        domain: "book",
        contentType: "book",
        format: inferFormatFromPath(filename),
        confidence: "low",
      };
    }
    return {
      domain: null,
      contentType: null,
      format: null,
      confidence: "none",
    };
  }

  canHandle(detection: DetectionResult): boolean {
    return detection.domain === "book" && detection.confidence !== "none";
  }

  async findDuplicateByChecksum(
    checksum: string,
  ): Promise<{ workType: string; workId: string } | null> {
    return this.books.findDuplicateBookByChecksum(checksum);
  }

  async identify(ctx: IngestContext): Promise<IdentificationResult> {
    const format = inferFormatFromPath(ctx.originalFilename);
    const title = titleFromPath(ctx.originalFilename);
    return {
      workType: "book",
      provisionalTitle: title,
      format,
    };
  }

  async createWorkRepresentation(
    ctx: IngestContext,
    identified: IdentificationResult,
  ) {
    if (!ctx.fileId) {
      throw new Error("Missing file for work representation");
    }
    const created = await this.books.createBookRepresentation({
      fileId: ctx.fileId,
      title:
        identified.provisionalTitle ?? titleFromPath(ctx.originalFilename),
      userId: ctx.userId ?? undefined,
    });
    return {
      workType: "book",
      workId: created.bookId,
      expressionId: created.expressionId,
      manifestationId: created.manifestationId,
      representationId: created.representationId,
    };
  }

  async resolveMetadata(ctx: IngestContext): Promise<MetadataResult> {
    const moduleId =
      resolveProcessingModuleFromFilename(ctx.originalFilename, "book") ??
      "books";
    const processingPolicy =
      await this.processingPolicyResolver.getPolicyForModule(moduleId);

    if (!processingPolicy.metadataProcessingEnabled) {
      const title = titleFromPath(ctx.originalFilename);
      ctx.metadata = { title, authors: [] };
      return {
        title,
        authors: [],
        metadataLog: ["metadata-processing-disabled"],
      };
    }

    if (
      !ctx.fileId ||
      !ctx.workId ||
      !ctx.representationId ||
      !ctx.manifestationId
    ) {
      throw new Error("Book identity not established before metadata resolution");
    }

    const result = await runBookMetadataResolution(
      this.files,
      this.metadata,
      this.metadataPolicy,
      this.metadataCanonical,
      this.metadataRegistry,
      this.books,
      this.coverPipeline,
      {
        fileId: ctx.fileId,
        bookId: ctx.workId,
        representationId: ctx.representationId,
        manifestationId: ctx.manifestationId,
        capabilities: this.capabilities,
        embeddedOnly: inferFormatFromPath(ctx.originalFilename) === "epub",
      },
      this.jobs,
      this.metadataFormatting,
    );

    const book = await this.books.getBook(ctx.workId);
    const authors = await this.books.getAuthorNames(ctx.workId);
    const seriesInfo = await this.books.getSeriesForBook(ctx.workId);
    const seriesName = seriesInfo?.name;

    ctx.metadata = {
      title: result.merged.title ?? book.title,
      authors,
      series: seriesName,
    };

    return {
      title: result.merged.title,
      authors,
      series: seriesName,
      metadataLog: result.log,
    };
  }

  async organize(ctx: IngestContext): Promise<OrganizationResult> {
    if (!ctx.fileId || !ctx.targetLibraryId || !ctx.representationId) {
      throw new Error("Missing file, library, or representation for organization");
    }

    const library = await this.libraries.getById(ctx.targetLibraryId);
    if (!library?.storageLocationId) {
      throw new Error("Library has no storage location configured");
    }

    const moduleId =
      resolveProcessingModuleFromFilename(ctx.originalFilename, "book") ??
      "books";
    return organizeIngestFile({
      ctx, moduleId,
      processingPolicyResolver: this.processingPolicyResolver,
      files: this.files,
      representations: this.representations,
      fileLifecycle: this.fileLifecycle,
      libraryStorageLocationId: library.storageLocationId,
      metadata: ctx.metadata,
      originalFilename: ctx.originalFilename,
    });
  }
}
