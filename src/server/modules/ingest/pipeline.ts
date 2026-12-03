import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import JSZip from "jszip";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import { eq } from "drizzle-orm";
import type { AppConfig } from "../../config.js";
import type { IngestItemService } from "./item-service.js";
import type { IngestDomainRouter } from "./domain-router.js";
import type { FileService } from "../files/service.js";
import type { LibraryService } from "../libraries/service.js";
import type { BooksService } from "../books/service.js";
import { IngestionStateService } from "./state-service.js";
import { executionScope } from "../../db/execution-fence.js";
import {
  INGESTION_STAGES,
  type IngestionStage,
} from "../../../shared/ingestion-capabilities.js";
import type { CapabilityRegistry } from "./capability-registry.js";
import { readEpubContainer } from "../metadata/extractors/epub-opf.js";
import { IngestFileLifecycle } from "./file-lifecycle.js";
import { normalizeRelativePath } from "../../security/paths.js";
import {
  generateUniqueBookId,
  pendingBookIdentity,
} from "../books/identity.js";
import { PostgresSearchIndex } from "../search/index.js";

export class IngestPipelineService {
  constructor(
    private readonly items: IngestItemService,
    _router: IngestDomainRouter,
    private readonly files: FileService,
    _libraries: LibraryService,
    _books: BooksService,
    _workerId: string,
    private readonly db: Database,
    _config: AppConfig,
    private readonly capabilities: CapabilityRegistry,
  ) {}

  async process(id: string): Promise<void> {
    const execution = executionScope.getStore();
    if (!execution)
      throw new Error("Ingestion requires shared execution ownership");
    const state = new IngestionStateService(this.db);
    const item = await this.items.getById(id);
    if (!item || item.status === "completed") return;
    await this.db.update(schema.ingestItems).set({ executionState: "running" }).where(eq(schema.ingestItems.id,id));
    await state.recoverAbandonedAttempts();
    const policy = item.policySnapshot;
    if (
      !policy ||
      policy.metadata !== "embedded-only" ||
      !policy.retainOriginal
    )
      throw new Error("Unsupported import policy");
    await this.files.loadStorageLocations();
    const source = this.files
      .getStorageService()
      .getAdapter(item.sourceStorageLocationId);
    const verify = new IngestFileLifecycle();
    const observed = await verify.verifySource(source, item.sourcePath);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ ...observed, policy }))
      .digest("hex");
    const recovered = await state.recover(id);
    const previous = recovered.attempts.filter(
      (row) => row.outcome === "completed" || row.outcome === "skipped",
    );
    if (previous.some((row) => row.checkpoint?.fingerprint !== fingerprint)) {
      if (recovered.transfer || recovered.publication)
        throw new Error("Changed input requires transfer review");
      await this.db.$client.query(
        "UPDATE ingestion_stage_attempts SET outcome='blocked',reason='input_changed' WHERE item_id=$1 AND outcome IN ('completed','skipped')",
        [id],
      );
    }
    const values: Record<string, Record<string, unknown>> = {};
    let chain = fingerprint;
    for (const stage of INGESTION_STAGES) {
      execution.controller.signal.throwIfAborted();
      // The fenced query checks the live owner before accepting any cached result.
      await this.db.$client.query("SELECT id FROM ingest_items WHERE id=$1", [
        id,
      ]);
      const inputHash = chain;
      const cached = previous.find(
        (row) =>
          row.stage === stage &&
          row.checkpoint?.fingerprint === fingerprint &&
          row.checkpoint?.inputHash === inputHash,
      );
      if (cached) {
        if (stage === "storage") {
          const stored = cached.checkpoint.result;
          const destination = this.files
            .getStorageService()
            .getAdapter(stored.storageId);
          if (destination.kind !== "managed")
            throw new Error("Destination permission changed");
          await verify.verifySource(
            destination,
            stored.relativePath,
            observed.size,
            observed.checksum,
          );
        }
        values[stage] = cached.checkpoint.result;
        chain = `${fingerprint}:${stage}`;
        continue;
      }
      const implementation =
        stage === "extraction"
          ? "feylore.epub.opf"
          : stage === "organization"
            ? "feylore.naming.templates"
            : "feylore.core";
      const attempt = await state.startAttempt(
        id,
        stage as IngestionStage,
        stage,
        {
          id: implementation,
          version: "1.0.0",
          contractVersion: "1",
          configurationVersion: "1",
        },
      );
      try {
        const result = await this.executeStage(stage, id, values, observed);
        execution.controller.signal.throwIfAborted();
        const checkpoint = { fingerprint, inputHash, result };
        await state.checkpoint(
          attempt,
          stage === "conversion" || stage === "enhancement"
            ? "skipped"
            : "completed",
          checkpoint,
          stage === "conversion" || stage === "enhancement"
            ? "policy_disabled"
            : undefined,
        );
        values[stage] = result;
        chain = `${fingerprint}:${stage}`;
      } catch (error) {
        await state.checkpoint(attempt, "failed", {}, "stage_failed");
        throw error;
      }
    }
    await this.items.update(id, {
      status: "completed",
      progress: 100,
      fileLifecycle: "destination_verified",
    });
  }

  private async executeStage(
    stage: IngestionStage,
    id: string,
    values: Record<string, Record<string, unknown>>,
    observed: { size: number; checksum: string },
  ): Promise<Record<string, unknown>> {
    const item = (await this.items.getById(id))!;
    const state = new IngestionStateService(this.db);
    const signal = executionScope.getStore()!.controller.signal;
    const source = this.files
      .getStorageService()
      .getAdapter(item.sourceStorageLocationId);
    switch (stage) {
      case "discovery":
        return {
          sourceIdentity: item.sourceIdentity,
          policy: item.policySnapshot,
        };
      case "validation": {
        if (!item.originalFilename.toLowerCase().endsWith(".epub"))
          throw new Error("Unsupported format");
        const data = await fs.readFile(await source.resolve(item.sourcePath));
        const zip = await JSZip.loadAsync(data);
        if (
          (await zip.file("mimetype")?.async("string")) !==
          "application/epub+zip"
        )
          throw new Error("Invalid EPUB container");
        await readEpubContainer(zip);
        return { format: "epub", ...observed };
      }
      case "extraction": {
        const zip = await JSZip.loadAsync(
          await fs.readFile(await source.resolve(item.sourcePath)),
        );
        const { opfXml, opfDir } = await readEpubContainer(zip);
        const results = await this.capabilities.execute(
          {
            module: "books",
            format: "epub",
            operation: "opf-metadata",
            before: [],
            primary: "feylore.epub.opf",
            after: [],
          },
          { xml: opfXml, directory: opfDir },
          signal,
        );
        return results.at(-1)!.value as Record<string, unknown>;
      }
      case "identification":
        return { decision: "new-representation", checksum: observed.checksum };
      case "metadata":
        return {
          title: values.extraction!.title,
          authors: values.extraction!.authors,
        };
      case "conversion":
      case "enhancement":
        return { reason: "policy_disabled" };
      case "organization": {
        const processing = item.policySnapshot!.processing as {
          pathTemplate: string;
          titleTemplate: string;
          fileOperations: { renameFiles: boolean };
        };
        const results = await this.capabilities.execute(
          {
            module: "books",
            format: "epub",
            operation: "destination-name",
            before: [],
            primary: "feylore.naming.templates",
            after: [],
          },
          {
            pathTemplate: processing.pathTemplate,
            titleTemplate: processing.titleTemplate,
            metadata: values.metadata,
            moduleId: "books",
            extension: "epub",
            renameFiles: processing.fileOperations.renameFiles,
            originalFilename: item.originalFilename,
          },
          signal,
        );
        const path = (results.at(-1)!.value as { relativePath: string })
          .relativePath;
        normalizeRelativePath(path);
        const library = await this.db.query.libraries.findFirst({
          where: eq(schema.libraries.id, item.targetLibraryId!),
        });
        if (!library?.storageLocationId)
          throw new Error("Destination library required");
        const destination = this.files
          .getStorageService()
          .getAdapter(library.storageLocationId);
        if (destination.kind !== "managed")
          throw new Error("Managed destination required");
        const artifactId = await state.artifact(id, {
          key: observed.checksum,
          owner: "source",
          lifecycle: "verified",
          storageId: item.sourceStorageLocationId,
          relativePath: item.sourcePath,
          ...observed,
          evidence: { algorithm: "sha256" },
        });
        const existingTransfer = (await state.recover(id)).transfer;
        if (!existingTransfer && (await destination.exists(path)))
          throw new Error("Destination collision");
        await state.reserveTransfer(
          id,
          artifactId,
          library.storageLocationId,
          path,
          `.ingest/${id}.epub`,
        );
        return { relativePath: path, storageId: library.storageLocationId };
      }
      case "storage": {
        const transfer = (await state.recover(id)).transfer;
        const destination = this.files
          .getStorageService()
          .getAdapter(transfer.destination_storage_id);
        const lifecycle = new IngestFileLifecycle();
        if (transfer.state === "reserved") {
          // A partial owned temporary copy can be discarded while the source remains intact.
          if (await destination.exists(transfer.temporary_path))
            await destination.delete(transfer.temporary_path);
          await lifecycle.copyToDestination(
            source,
            destination,
            item.sourcePath,
            transfer.temporary_path,
            observed.size,
            observed.checksum,
          );
          await state.updateTransfer(id, "reserved", "prepared", observed);
          await state.updateTransfer(id, "prepared", "verified", observed);
        } else if (transfer.state === "prepared") {
          await lifecycle.verifySource(
            destination,
            transfer.temporary_path,
            observed.size,
            observed.checksum,
          );
          await state.updateTransfer(id, "prepared", "verified", observed);
        }
        const current = (await state.recover(id)).transfer;
        if (current.state === "verified") {
          if (!(await destination.exists(current.destination_path))) {
            await destination.finalizeOwnedCopy(
              current.temporary_path,
              current.destination_path,
            );
          }
          await lifecycle.verifySource(
            destination,
            current.destination_path,
            observed.size,
            observed.checksum,
          );
          await state.updateTransfer(id, "verified", "finalized", observed);
        }
        await lifecycle.verifySource(
          destination,
          current.destination_path,
          observed.size,
          observed.checksum,
        );
        const artifactId = await state.artifact(id, {
          key: "destination",
          owner: "managed",
          lifecycle: "verified",
          storageId: current.destination_storage_id,
          relativePath: current.destination_path,
          ...observed,
          evidence: { algorithm: "sha256" },
        });
        await state.publicationIntent(id, artifactId);
        return { artifactId, ...values.organization, ...observed };
      }
      case "publication": {
        const stored = values.storage!;
        const destination = this.files
          .getStorageService()
          .getAdapter(String(stored.storageId));
        if (destination.kind !== "managed")
          throw new Error("Destination permission changed");
        await new IngestFileLifecycle().verifySource(
          destination,
          String(stored.relativePath),
          observed.size,
          observed.checksum,
        );
        return this.publish(id, values);
      }
    }
  }

  private async publish(
    id: string,
    values: Record<string, Record<string, unknown>>,
  ) {
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      const intent = (
        await client.query(
          "SELECT * FROM ingestion_publication_intents WHERE item_id=$1 FOR UPDATE",
          [id],
        )
      ).rows[0];
      if (intent.state !== "pending") {
        await client.query("COMMIT");
        return { workId: intent.work_id };
      }
      const db = drizzle(client, { schema });
      const identity = pendingBookIdentity(
        await generateUniqueBookId(db as unknown as Database),
      );
      const expressionId = randomUUID(),
        manifestationId = randomUUID(),
        representationId = randomUUID(),
        fileId = randomUUID();
      await db
        .insert(schema.books)
        .values({ ...identity, title: String(values.metadata!.title) });
      await db
        .insert(schema.creativeWorkExpressions)
        .values({ id: expressionId, workType: "book", workId: identity.id });
      await db
        .insert(schema.creativeWorkManifestations)
        .values({ id: manifestationId, expressionId });
      await db
        .insert(schema.representations)
        .values({
          id: representationId,
          manifestationId,
          format: "epub",
          domainModule: "books",
        });
      const stored = values.storage!;
      await db
        .insert(schema.files)
        .values({
          id: fileId,
          storageLocationId: String(stored.storageId),
          relativePath: String(stored.relativePath),
          size: Number(stored.size),
          checksum: String(stored.checksum),
        });
      await db
        .insert(schema.representationFiles)
        .values({ representationId, fileId, role: "content" });
      const authors = values.metadata!.authors as string[];
      for (const [sortOrder, name] of authors.entries())
        await db
          .insert(schema.bookAuthors)
          .values({ id: randomUUID(), bookId: identity.id, name, sortOrder });
      const item = (
        await client.query(
          "SELECT submitted_by_user_id FROM ingest_items WHERE id=$1",
          [id],
        )
      ).rows[0];
      if (item.submitted_by_user_id)
        await db
          .insert(schema.libraryMemberships)
          .values({
            userId: item.submitted_by_user_id,
            targetType: "book",
            targetId: identity.id,
          });
      await new PostgresSearchIndex(db as unknown as Database).upsert({
        entityType: "book",
        entityId: identity.id,
        title: String(values.metadata!.title),
        body: authors.join(" "),
      });
      await client.query(
        "UPDATE ingestion_publication_intents SET state='indexed',work_type='book',work_id=$2 WHERE item_id=$1",
        [id, identity.id],
      );
      await client.query(
        "UPDATE ingest_items SET work_type='book',work_id=$2,file_id=$3,publication_state='published',execution_state='settled',destination_relative_path=$4 WHERE id=$1",
        [id, identity.id, fileId, stored.relativePath],
      );
      await client.query("COMMIT");
      return { workId: identity.id };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
}
