import { eq, isNull } from "drizzle-orm";
import path from "node:path";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import type { Readable } from "node:stream";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { AppConfig } from "../../config.js";
import type { JobService } from "../jobs/service.js";
import { generateId } from "../../security/crypto.js";
import { NotFoundError, ValidationError } from "../../../shared/errors.js";
import { authorizeIntake } from "./intake-authorization.js";
import { isPathContainedInRoot } from "../../security/paths.js";
import {
  INGEST_TEMP_FILE_PATTERNS,
  INGEST_UPLOAD_STAGING_PREFIX,
} from "../../../shared/ingest.js";
import { IngestItemService } from "./item-service.js";
import { IngestPipelineService } from "./pipeline.js";
import { IngestDomainRouter } from "./domain-router.js";
import { BooksIngestProcessor } from "./processors/books.js";
import { MusicIngestProcessor } from "./processors/music.js";
import { MoviesIngestProcessor } from "./processors/movies.js";
import { TvIngestProcessor } from "./processors/tv.js";
import { AudiobooksIngestProcessor } from "./processors/audiobooks.js";
import type { BooksService } from "../books/service.js";
import type { AudiobooksService } from "../audiobooks/service.js";
import type { MusicService } from "../music/service.js";
import type { MoviesService } from "../movies/service.js";
import type { TvService } from "../tv/service.js";
import type { FileService } from "../files/service.js";
import type { MetadataService } from "../metadata/service.js";
import type { MetadataPolicyService } from "../metadata/policy.js";
import type { MetadataCanonicalService } from "../metadata/canonical.js";
import type { MetadataProviderRegistry } from "../metadata/registry.js";
import type { CoverPipeline } from "../metadata/cover.js";
import type { LibraryService } from "../libraries/service.js";
import type { RepresentationService } from "../representations/service.js";
import type { ProcessingPolicyResolver } from "../processing/policy-resolver.js";
import type { MetadataFormattingService } from "../metadata/formatting.js";
import { IngestWatcher } from "./watcher.js";
import { recoverIncompleteIngestItems } from "./recovery.js";
import type { CapabilityRegistry } from "./capability-registry.js";
import { SystemSettingsService } from "../settings/system-service.js";
import { IngestionStateService } from "./state-service.js";
import {
  libraryFormatModule,
  MEDIA_FORMAT_POLICY_VERSION,
} from "../../../shared/media-formats.js";

export class IngestService {
  readonly items: IngestItemService;
  private readonly router: IngestDomainRouter;
  private pipeline: IngestPipelineService | null = null;
  private reconciliationTimer?: ReturnType<typeof setInterval>;
  private reconciliation?: Promise<void>;
  private watcher: IngestWatcher | null = null;
  private readonly workerId: string;

  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly jobs: JobService,
    private readonly files: FileService,
    private readonly books: BooksService,
    private readonly audiobooks: AudiobooksService,
    private readonly music: MusicService,
    private readonly movies: MoviesService,
    private readonly tv: TvService,
    private readonly metadata: MetadataService,
    private readonly metadataPolicy: MetadataPolicyService,
    private readonly metadataCanonical: MetadataCanonicalService,
    private readonly metadataRegistry: MetadataProviderRegistry,
    private readonly coverPipeline: CoverPipeline,
    private readonly libraries: LibraryService,
    private readonly representations: RepresentationService,
    private readonly processingPolicyResolver: ProcessingPolicyResolver,
    private readonly metadataFormatting: MetadataFormattingService,
    readonly capabilities: CapabilityRegistry,
  ) {
    this.items = new IngestItemService(db);
    const booksProcessor = new BooksIngestProcessor(
      books,
      files,
      metadata,
      metadataPolicy,
      metadataCanonical,
      metadataRegistry,
      coverPipeline,
      libraries,
      representations,
      jobs,
      processingPolicyResolver,
      metadataFormatting,
      capabilities,
    );
    const musicProcessor = new MusicIngestProcessor(
      music,
      files,
      metadata,
      metadataPolicy,
      coverPipeline,
      libraries,
      representations,
      jobs,
      processingPolicyResolver,
      metadataFormatting,
    );
    const moviesProcessor = new MoviesIngestProcessor(
      movies,
      files,
      metadata,
      metadataPolicy,
      coverPipeline,
      libraries,
      representations,
      jobs,
      processingPolicyResolver,
      metadataFormatting,
    );
    const tvProcessor = new TvIngestProcessor(
      tv,
      files,
      metadata,
      metadataPolicy,
      coverPipeline,
      libraries,
      representations,
      jobs,
      processingPolicyResolver,
    );
    const audiobooksProcessor = new AudiobooksIngestProcessor(
      db,
      audiobooks,
      files,
      metadata,
      metadataPolicy,
      coverPipeline,
      libraries,
      representations,
      jobs,
      processingPolicyResolver,
      metadataFormatting,
    );
    this.router = new IngestDomainRouter([
      booksProcessor,
      musicProcessor,
      moviesProcessor,
      tvProcessor,
      audiobooksProcessor,
    ]);
    this.workerId = `worker-${process.pid}`;
  }

  getPipeline(): IngestPipelineService {
    if (!this.pipeline) {
      this.pipeline = new IngestPipelineService(
        this.items,
        this.router,
        this.files,
        this.libraries,
        this.books,
        this.workerId,
        this.db,
        this.config,
        this.capabilities,
      );
    }
    return this.pipeline;
  }

  async enqueueProcess(ingestItemId: string) {
    const item = await this.items.getById(ingestItemId);
    if (!item) return;
    const uploadBatch = item.sourceIdentity.match(
      /^upload:([0-9a-f-]{36}):/i,
    )?.[1];
    const library = item.targetLibraryId
      ? await this.libraries.getById(item.targetLibraryId)
      : null;
    const module =
      library?.contentType === "audiobook"
        ? "audiobooks"
        : library?.intendedDomain === "comics"
          ? "comics"
          : "books";
    const processing =
      await this.processingPolicyResolver.getPolicyForModule(module);
    const retire =
      item.originalFilename.toLowerCase().endsWith(".epub") &&
      processing.sourceRetirement === "delete-after-publication" &&
      !processing.originalRetention.enabled;
    await new IngestionStateService(this.db).assignIntake(
      item.id,
      item.batchId ?? uploadBatch ?? item.id,
      item.submittedByUserId,
      {
        version: 1,
        formatPolicyVersion: MEDIA_FORMAT_POLICY_VERSION,
        module,
        eligibilityModule: library ? libraryFormatModule(library) : undefined,
        metadata: "embedded-only",
        conversion: false,
        enhancement: false,
        retainOriginal: !retire,
        retirement: retire ? "delete-after-publication" : "preserve",
        destinationLibraryId: item.targetLibraryId,
        processing,
        authorization: {
          ownerId: item.submittedByUserId,
          libraryId: item.targetLibraryId,
          rootId: item.sourceIngestRootId,
        },
      },
    );
    if (!uploadBatch)
      await new IngestionStateService(this.db).closeBatch(
        item.batchId ?? item.id,
      );
    await this.jobs.execution.replenishIngestion();
  }

  async listRoots() {
    return this.db.select().from(schema.ingestRoots);
  }

  async getRoot(id: string) {
    const row = await this.db.query.ingestRoots.findFirst({
      where: eq(schema.ingestRoots.id, id),
    });
    if (!row) throw new NotFoundError("Ingest root not found");
    return row;
  }

  async createRoot(input: {
    name: string;
    storageLocationId: string;
    enabled?: boolean;
    recursive?: boolean;
    contentTypeHint?: string;
    defaultLibraryId?: string;
    ownerUserId?: string;
  }) {
    if (input.enabled !== false) {
      await authorizeIntake(
        this.db,
        input.ownerUserId ?? null,
        input.defaultLibraryId ?? null,
      );
      const location = await this.db.query.storageLocations.findFirst({
        where: eq(schema.storageLocations.id, input.storageLocationId),
      });
      if (!location) throw new ValidationError("Source storage required");
      const real = await fs.realpath(location.rootPath);
      const others = await this.db
        .select()
        .from(schema.ingestRoots)
        .innerJoin(
          schema.storageLocations,
          eq(schema.ingestRoots.storageLocationId, schema.storageLocations.id),
        );
      for (const other of others) {
        const candidate = await fs.realpath(other.storage_locations.rootPath);
        if (
          isPathContainedInRoot(real, candidate) ||
          isPathContainedInRoot(candidate, real)
        )
          throw new ValidationError("Watched roots must not overlap");
      }
    }
    const id = generateId();
    await this.db.insert(schema.ingestRoots).values({
      id,
      name: input.name,
      storageLocationId: input.storageLocationId,
      enabled: input.enabled ?? true,
      recursive: input.recursive ?? true,
      contentTypeHint: input.contentTypeHint,
      defaultLibraryId: input.defaultLibraryId,
      ownerUserId: input.ownerUserId,
    });
    await this.reloadWatcher();
    return id;
  }

  async updateRoot(
    id: string,
    patch: Partial<{
      name: string;
      enabled: boolean;
      recursive: boolean;
      contentTypeHint: string | null;
      defaultLibraryId: string | null;
      ownerUserId: string | null;
    }>,
  ) {
    const root = await this.getRoot(id);
    if (patch.enabled ?? root.enabled)
      await authorizeIntake(
        this.db,
        patch.ownerUserId === undefined ? root.ownerUserId : patch.ownerUserId,
        patch.defaultLibraryId === undefined
          ? root.defaultLibraryId
          : patch.defaultLibraryId,
      );
    await this.db
      .update(schema.ingestRoots)
      .set({ ...patch, updatedAt: new Date() })
      .where(eq(schema.ingestRoots.id, id));
    await this.reloadWatcher();
  }

  async deleteRoot(id: string) {
    await this.getRoot(id);
    await this.db
      .delete(schema.ingestRoots)
      .where(eq(schema.ingestRoots.id, id));
    await this.reloadWatcher();
  }

  async reloadWatcher() {
    if (!this.watcher) return;
    await this.watcher.stop();
    await this.watcher.start();
  }

  isTempFile(filename: string): boolean {
    return INGEST_TEMP_FILE_PATTERNS.some((re) => re.test(filename));
  }

  async reconcileFilesystemFile(params: {
    ingestRootId: string;
    storageLocationId: string;
    relativePath: string;
    originalFilename: string;
    checksum?: string;
    size?: number;
    mtime?: Date;
  }) {
    const root = await this.getRoot(params.ingestRootId);
    if (!root.enabled || root.storageLocationId !== params.storageLocationId)
      throw new ValidationError("Watched source mismatch");
    const library = await authorizeIntake(
      this.db,
      root.ownerUserId,
      root.defaultLibraryId,
    );
    await this.files.loadStorageLocations();
    const adapter = this.files
      .getStorageService()
      .getAdapter(root.storageLocationId);
    const full = await adapter.resolve(params.relativePath);
    if (!root.recursive && params.relativePath.includes("/"))
      throw new ValidationError("Recursive intake disabled");
    const destination = this.files
      .getStorageService()
      .getAdapter(library.storageLocationId!);
    const sourceRoot = await fs.realpath(
      path.dirname(await adapter.resolve("placeholder")),
    );
    const destinationRoot = await fs.realpath(
      path.dirname(await destination.resolve("placeholder")),
    );
    if (
      isPathContainedInRoot(sourceRoot, destinationRoot) ||
      isPathContainedInRoot(destinationRoot, sourceRoot)
    )
      throw new ValidationError(
        "Intake and managed destination must not overlap",
      );
    const before = await fs.stat(full);
    if (!before.isFile() || before.size === 0)
      throw new ValidationError("Stable regular file required");
    if (before.size > this.config.INGEST_ARCHIVE_MAX_BYTES)
      throw new ValidationError("Intake file size limit");
    await delay(this.config.INGEST_STABILITY_MS);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(full)) hash.update(chunk);
    const after = await fs.stat(full);
    if (
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      before.ino !== after.ino
    )
      throw new ValidationError("Source is still changing");
    const checksum = hash.digest("hex");
    const canonical = await fs.realpath(full);
    const key = createHash("sha256")
      .update(
        process.platform === "win32" ? canonical.toLowerCase() : canonical,
      )
      .digest("hex");
    const sourceIdentity = `fs:${key}:${checksum}`;

    const result = await this.items.reconcileDiscovered({
      sourceKind: "filesystem",
      sourceIdentity,
      sourcePath: params.relativePath,
      sourceStorageLocationId: params.storageLocationId,
      sourceIngestRootId: params.ingestRootId,
      originalFilename: params.originalFilename,
      sourceChecksum: checksum,
      sourceSize: after.size,
      sourceMtime: after.mtime,
      submittedByUserId: root.ownerUserId,
      targetLibraryId: root.defaultLibraryId,
    });

    if (result.enqueued) {
      await this.enqueueProcess(result.item.id);
    }

    return result;
  }

  async reconcileUpload(params: {
    uploadId: string;
    storageLocationId: string;
    relativePath: string;
    originalFilename: string;
    size: number;
    checksum: string;
    userId?: string;
    targetLibraryId?: string;
  }) {
    const sourceIdentity = this.items.buildSourceIdentity({
      sourceKind: "upload",
      uploadId: params.uploadId,
      relativePath: params.relativePath,
    });

    const defaultLibrary = params.targetLibraryId
      ? await this.libraries.getById(params.targetLibraryId)
      : await this.libraries.getDefaultBookLibrary();
    await authorizeIntake(
      this.db,
      params.userId ?? null,
      defaultLibrary?.id ?? null,
    );

    const result = await this.items.reconcileDiscovered({
      sourceKind: "upload",
      sourceIdentity,
      sourcePath: params.relativePath,
      sourceStorageLocationId: params.storageLocationId,
      originalFilename: params.originalFilename,
      sourceChecksum: params.checksum,
      sourceSize: params.size,
      submittedByUserId: params.userId,
      targetLibraryId: defaultLibrary?.id,
    });

    if (result.enqueued) {
      await this.enqueueProcess(result.item.id);
    }

    return result;
  }

  getUploadStagingDir(uploadId: string): string {
    return path.posix.join(INGEST_UPLOAD_STAGING_PREFIX, uploadId);
  }

  async getUploadStorageLocationId() {
    const root = path.resolve(this.config.STORAGE_ROOT);
    const locations = await this.db.select().from(schema.storageLocations);
    const location = locations.find(
      (row) => row.kind === "managed" && path.resolve(row.rootPath) === root,
    );
    if (!location) return null;
    // Browser intake belongs to configured application staging, never whichever
    // unrelated managed mount happens to appear first in a query.
    try {
      await this.files.getStorageService().getAdapter(location.id).resolve("");
    } catch {
      return null;
    }
    return location.id;
  }

  async storeUploadFile(params: {
    uploadId: string;
    filename: string;
    data?: Buffer;
    stream?: Readable;
    storageLocationId: string;
  }) {
    const safeName = path.basename(params.filename.replaceAll("\\", "/"));
    const relativePath = path.posix.join(
      this.getUploadStagingDir(params.uploadId),
      `${generateId()}${path.extname(safeName).toLowerCase()}`,
    );
    const adapter = this.files
      .getStorageService()
      .getAdapter(params.storageLocationId);
    adapter.assertWritable();
    const full = await adapter.resolve(relativePath);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const file = await fs.open(full, "wx");
    const hash = createHash("sha256");
    let size = 0;
    try {
      for await (const chunk of params.stream ?? [
        params.data ?? Buffer.alloc(0),
      ]) {
        size += chunk.length;
        if (size > this.config.MAX_UPLOAD_BYTES)
          throw new ValidationError("Upload exceeds maximum file size");
        hash.update(chunk);
        await file.writeFile(chunk);
      }
      if ((params.stream as Readable & { truncated?: boolean })?.truncated)
        throw new ValidationError("Truncated upload");
      await file.sync();
    } catch (error) {
      await file.close();
      await fs.unlink(full);
      throw error;
    }
    await file.close();
    return { relativePath, checksum: hash.digest("hex"), size, safeName };
  }

  async startWorkerSideEffects() {
    await new IngestionStateService(this.db).recoverAbandonedAttempts();
    const reconcile = () =>
      (this.reconciliation ??= new IngestionStateService(this.db)
        .recoverAbandonedAttempts()
        .then(() =>
          new IngestionStateService(this.db).reconcileCleanupDispatch(),
        )
        .then(() =>
          recoverIncompleteIngestItems(this.items, (id) =>
            this.enqueueProcess(id),
          ),
        )
        .finally(() => {
          this.reconciliation = undefined;
        }));
    await reconcile();
    this.reconciliationTimer = setInterval(() => {
      void reconcile().catch(() =>
        console.error(
          JSON.stringify({ event: "ingest.dispatch.reconcile_failed" }),
        ),
      );
    }, 5000);
    this.watcher = new IngestWatcher(
      this,
      this.db,
      this.files,
      this.config.INGEST_RECONCILE_MS,
    );
    await this.watcher.start();
  }

  async stopWorkerSideEffects() {
    clearInterval(this.reconciliationTimer);
    await this.reconciliation;
    await this.watcher?.stop();
  }

  getUploadLimits() {
    return {
      maxUploadBytes: this.config.MAX_UPLOAD_BYTES,
      maxUploadFiles: this.config.MAX_UPLOAD_FILES,
    };
  }
}

export async function bootstrapIngestStorage(
  db: Database,
  config: AppConfig,
  files: FileService,
  libraries: LibraryService,
) {
  await files.loadStorageLocations();
  let existing = await db.select().from(schema.storageLocations);

  const ensureManagedLocation = async (
    rootPath: string,
    name: string,
    options?: { watchEnabled?: boolean },
  ): Promise<string> => {
    const resolved = path.resolve(rootPath);
    await fs.mkdir(resolved, { recursive: true });
    const match = existing.find((l) => path.resolve(l.rootPath) === resolved);
    if (match) return match.id;

    const id = generateId();
    await db.insert(schema.storageLocations).values({
      id,
      name,
      kind: "managed",
      rootPath: resolved,
      watchEnabled: options?.watchEnabled ?? false,
    });
    existing = await db.select().from(schema.storageLocations);
    return id;
  };

  await ensureManagedLocation(config.STORAGE_ROOT, "Application Storage");

  const ingestRootPath = config.INGEST_ROOT;
  const enabled = await new SystemSettingsService(db).getEnabledModules();
  const defaultLib = enabled.includes("books")
    ? await libraries.ensureDefaultBookLibrary(config.LIBRARY_BOOKS_ROOT)
    : null;
  if (enabled.includes("audiobooks")) {
    await libraries.ensureDefaultAudiobookLibrary(
      config.LIBRARY_AUDIOBOOKS_ROOT,
    );
  }

  let ingestStorageId: string | undefined;

  if (ingestRootPath) {
    ingestStorageId = await ensureManagedLocation(ingestRootPath, "Ingest", {
      watchEnabled: true,
    });
  }

  if (defaultLib) {
    await db
      .update(schema.ingestRoots)
      .set({ defaultLibraryId: defaultLib.id, updatedAt: new Date() })
      .where(isNull(schema.ingestRoots.defaultLibraryId));
  }

  if (ingestStorageId) {
    const root = await db.query.ingestRoots.findFirst({
      where: eq(schema.ingestRoots.storageLocationId, ingestStorageId),
    });
    if (!root) {
      const rootId = generateId();
      await db.insert(schema.ingestRoots).values({
        id: rootId,
        name: "Default Ingest",
        storageLocationId: ingestStorageId,
        defaultLibraryId: defaultLib?.id,
      });
    }
  }

  await files.loadStorageLocations();
}
