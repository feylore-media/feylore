import { eq, isNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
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
import type { FileService } from "../files/service.js";
import type { LibraryService } from "../libraries/service.js";
import type { ProcessingPolicyResolver } from "../processing/policy-resolver.js";
import { IngestWatcher } from "./watcher.js";
import { recoverIncompleteIngestItems } from "./recovery.js";
import type { CapabilityRegistry } from "./capability-registry.js";
import { SystemSettingsService } from "../settings/system-service.js";
import { IngestionStateService } from "./state-service.js";
import {
  libraryFormatModule,
  MEDIA_FORMAT_POLICY_VERSION,
} from "../../../shared/media-formats.js";
import {
  IngestionGroupService,
  watchedGroup,
  groupBinding,
} from "./group-service.js";

export class IngestService {
  readonly items: IngestItemService;
  private pipeline: IngestPipelineService | null = null;
  private reconciliationTimer?: ReturnType<typeof setInterval>;
  private reconciliation?: Promise<void>;
  private watcher: IngestWatcher | null = null;

  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly jobs: JobService,
    private readonly files: FileService,
    private readonly libraries: LibraryService,
    private readonly processingPolicyResolver: ProcessingPolicyResolver,
    readonly capabilities: CapabilityRegistry,
  ) {
    this.items = new IngestItemService(db);
  }

  getPipeline(): IngestPipelineService {
    if (!this.pipeline) {
      this.pipeline = new IngestPipelineService(
        this.items,
        this.files,
        this.db,
        this.config,
        this.capabilities,
      );
    }
    return this.pipeline;
  }

  async enqueueProcess(ingestItemId: string) {
    let item = await this.items.getById(ingestItemId);
    if (!item) return;
    if (
      !item.policySnapshot &&
      !(await groupBinding(this.db.$client, item.id))
    ) {
      try {
        await authorizeIntake(
          this.db,
          item.submittedByUserId,
          item.targetLibraryId,
        );
        const groups = new IngestionGroupService(this.db);
        const requested = (
          await this.db.$client.query(
            "SELECT evidence->'group' requested FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key='intake-source'",
            [item.id],
          )
        ).rows[0]?.requested;
        if (requested)
          await groups.attach(
            String(requested.id),
            item.id,
            item.submittedByUserId!,
            String(requested.name),
          );
        else if (item.sourceKind === "filesystem" && item.sourceIngestRootId) {
          const root = await this.getRoot(item.sourceIngestRootId);
          if (
            !root.enabled ||
            root.ownerUserId !== item.submittedByUserId ||
            root.defaultLibraryId !== item.targetLibraryId ||
            root.storageLocationId !== item.sourceStorageLocationId
          )
            throw new ValidationError("Watched intake authorization revoked");
          await this.files.loadStorageLocations();
          const manifest = await watchedGroup(
            this.files.getStorageService().getAdapter(root.storageLocationId),
            item.sourcePath,
          );
          if (manifest) {
            const group = await groups.define(
              item.submittedByUserId!,
              item.targetLibraryId!,
              `root:${root.id}:${manifest.scope}`,
              manifest.definition,
            );
            await groups.attach(
              group,
              item.id,
              item.submittedByUserId!,
              manifest.memberName,
            );
          }
        }
        item = (await this.items.getById(item.id))!;
      } catch (error) {
        await this.items.update(item.id, {
          terminalState: "needs_attention",
          error: "Group membership requires review",
        });
        await this.db
          .update(schema.ingestItems)
          .set({ executionState: "settled" })
          .where(eq(schema.ingestItems.id, item.id));
        throw error;
      }
    }
    const uploadBatch = item.sourceIdentity.match(
      /^upload:([0-9a-f-]{36}):/i,
    )?.[1];
    const library = item.targetLibraryId
      ? await this.libraries.getById(item.targetLibraryId)
      : null;
    const module =
      library?.contentType === "movies" || library?.contentType === "tv"
        ? library.contentType
        : library?.contentType === "music"
          ? "music"
          : library?.contentType === "audiobook"
            ? library.intendedDomain === "podcasts"
              ? "podcasts"
              : "audiobooks"
            : library?.intendedDomain === "comics"
              ? "comics"
              : "books";
    const processing =
      await this.processingPolicyResolver.getPolicyForModule(module);
    const destination = library?.storageLocationId
      ? await this.db.query.storageLocations.findFirst({
          where: eq(schema.storageLocations.id, library.storageLocationId),
        })
      : null;
    const sourceLocation = await this.db.query.storageLocations.findFirst({
      where: eq(schema.storageLocations.id, item.sourceStorageLocationId),
    });
    const reference = destination && destination.kind !== "managed";
    if (!reference && sourceLocation?.hashEnabled === false)
      throw new ValidationError(
        "Hash-disabled source requires reference-only ingestion",
      );
    if (
      reference &&
      (item.sourceKind !== "filesystem" ||
        item.sourceStorageLocationId !== destination.id)
    )
      throw new ValidationError(
        "Reference intake must originate in the destination mount",
      );
    if (reference)
      processing.identityHashing = destination.hashEnabled
        ? processing.identityHashing
        : "disabled";
    const retire =
      !reference &&
      sourceLocation?.kind === "managed" &&
      libraryFormatModule(library ?? { contentType: null }) !== "ttrpg" &&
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
        storageMode: reference ? "reference" : "managed",
        destinationStorageId: destination?.id,
        derivativeStorageId:
          library?.organizationPolicy?.derivativeStorageLocationId,
        hashEnabled: destination?.hashEnabled ?? true,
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

  async importIndexedVideo(
    ownerId: string,
    libraryId: string,
    module: "movies" | "tv",
    fileIds: string[],
  ) {
    const library = await authorizeIntake(this.db, ownerId, libraryId);
    if (libraryFormatModule(library) !== module)
      throw new ValidationError("Import destination module mismatch");
    const roots = await this.listRoots();
    const sources = [];
    // Validate all source authorities before dispatching any part of this request.
    for (const id of fileIds) {
      const file = await this.files.getFile(id);
      await this.files.requireLibraryAccess(ownerId, id);
      const root = roots.find(
        (r) =>
          r.enabled &&
          r.ownerUserId === ownerId &&
          r.defaultLibraryId === libraryId &&
          r.storageLocationId === file.storageLocationId,
      );
      if (!root)
        throw new ValidationError(
          "Indexed video requires an owned watched source for this destination; otherwise use browser upload",
        );
      sources.push({ file, root });
    }
    const itemIds: string[] = [];
    for (const { file, root } of sources) {
      const result = await this.reconcileFilesystemFile({
        ingestRootId: root.id,
        storageLocationId: file.storageLocationId,
        relativePath: file.relativePath,
        originalFilename: path.basename(file.relativePath),
      });
      itemIds.push(result.item.id);
    }
    return itemIds;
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
    if (
      await this.files.isReservedDestination(
        params.storageLocationId,
        params.relativePath,
      )
    )
      throw new ValidationError(
        "Reserved destination is not eligible for intake",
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
    if (destination.kind === "managed" && !adapter.hashEnabled)
      throw new ValidationError(
        "Hash-disabled source requires reference-only ingestion",
      );
    const sourceRoot = await fs.realpath(
      path.dirname(await adapter.resolve("placeholder")),
    );
    const destinationRoot = await fs.realpath(
      path.dirname(await destination.resolve("placeholder")),
    );
    if (
      destination.kind === "managed" &&
      (isPathContainedInRoot(sourceRoot, destinationRoot) ||
        isPathContainedInRoot(destinationRoot, sourceRoot))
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
    if (
      destination.kind !== "managed" &&
      root.storageLocationId !== library.storageLocationId
    )
      throw new ValidationError("Reference intake requires the library mount");
    const hash = adapter.hashEnabled ? createHash("sha256") : null;
    if (hash)
      for await (const chunk of createReadStream(full)) hash.update(chunk);
    const after = await fs.stat(full);
    if (
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      before.ino !== after.ino
    )
      throw new ValidationError("Source is still changing");
    const checksum = hash?.digest("hex");
    const canonical = await fs.realpath(full);
    const key = createHash("sha256")
      .update(
        process.platform === "win32" ? canonical.toLowerCase() : canonical,
      )
      .digest("hex");
    const observation = `${after.dev}:${after.ino}:${after.birthtimeMs}:${after.size}:${after.mtimeMs}:${after.ctimeMs}`;
    const sourceIdentity = `fs:${key}:${checksum ?? observation}`;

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

    // The original observation owns its batch/group and source authorization.
    // A repeated event or a newly overlapping root cannot regroup settled work.
    if (!result.enqueued) return result;
    try {
      const manifest = await watchedGroup(adapter, params.relativePath);
      if (manifest) {
        const groups = new IngestionGroupService(this.db);
        const group = await groups.define(
          root.ownerUserId!,
          library.id,
          `root:${root.id}:${manifest.scope}`,
          manifest.definition,
        );
        await groups.attach(
          group,
          result.item.id,
          root.ownerUserId!,
          manifest.memberName,
        );
      }
    } catch (error) {
      await this.items.update(result.item.id, {
        terminalState: "needs_attention",
        error: "Group membership requires review",
      });
      await this.db
        .update(schema.ingestItems)
        .set({ executionState: "settled" })
        .where(eq(schema.ingestItems.id, result.item.id));
      throw error;
    }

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
    groupId?: string;
    memberName?: string;
  }) {
    const sourceIdentity = this.items.buildSourceIdentity({
      sourceKind: "upload",
      uploadId: params.uploadId,
      relativePath: params.relativePath,
    });

    const group = params.groupId
      ? await new IngestionGroupService(this.db).read(
          params.groupId,
          params.userId!,
        )
      : null;
    if (
      group &&
      params.targetLibraryId &&
      group.library_id !== params.targetLibraryId
    )
      throw new Error("Group destination mismatch");
    const defaultLibrary = group
      ? await this.libraries.getById(group.library_id)
      : params.targetLibraryId
        ? await this.libraries.getById(params.targetLibraryId)
        : await this.libraries.getDefaultBookLibrary();
    await authorizeIntake(
      this.db,
      params.userId ?? null,
      defaultLibrary?.id ?? null,
    );
    const destination = defaultLibrary?.storageLocationId
      ? await this.db.query.storageLocations.findFirst({
          where: eq(
            schema.storageLocations.id,
            defaultLibrary.storageLocationId,
          ),
        })
      : null;
    if (destination?.kind !== "managed")
      throw new ValidationError(
        "Browser uploads require managed destination storage",
      );

    const client = await this.db.$client.connect();
    let result: Awaited<ReturnType<IngestItemService["reconcileDiscovered"]>>;
    try {
      await client.query("BEGIN");
      const intakeDb = drizzle(client, { schema }) as unknown as Database;
      result = await new IngestItemService(intakeDb).reconcileDiscovered({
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
      await new IngestionStateService(intakeDb).artifact(result.item.id, {
        key: "intake-source",
        owner: "source",
        lifecycle: "observed",
        storageId: params.storageLocationId,
        relativePath: params.relativePath,
        checksum: params.checksum,
        size: params.size,
        evidence: {
          algorithm: "sha256",
          ...(params.groupId
            ? {
                group: {
                  id: params.groupId,
                  name: params.memberName ?? params.originalFilename,
                },
              }
            : {}),
        },
      });
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    if (!result.enqueued) return result;

    if (params.groupId) {
      try {
        await new IngestionGroupService(this.db).attach(
          params.groupId,
          result.item.id,
          params.userId!,
          params.memberName ?? params.originalFilename,
        );
      } catch (error) {
        await this.items.update(result.item.id, {
          terminalState: "needs_attention",
          error: "Group membership requires review",
        });
        await this.db
          .update(schema.ingestItems)
          .set({ executionState: "settled" })
          .where(eq(schema.ingestItems.id, result.item.id));
        throw error;
      }
    }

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
