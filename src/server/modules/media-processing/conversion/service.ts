import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { Database } from "../../../db/client.js";
import type { AppConfig } from "../../../config.js";
import type { FileService } from "../../files/service.js";
import * as schema from "../../../db/schema.js";
import { NotFoundError, ValidationError } from "../../../../shared/errors.js";
import {
  DEFAULT_EPUB_VALIDATOR,
  PUBLICATION_VALIDATION_CONTRACT,
  type PublicationValidationResult,
} from "../../../../shared/publication-validation.js";
import { runBoundedProcessor } from "../../jobs/processor-process.js";
import { runPublicationTool } from "./process.js";
import {
  inspectArchive,
  verifyArchiveEntries,
} from "../../media-extraction/archive.js";
import {
  hashFileOnce,
  placeManagedFile,
} from "../../intake/storage-placement.js";
import { upsertFileRow } from "../../intake/identity-utils.js";

export const EPUBCHECK_VERSION = "5.3.0-build3";

export interface ConvertRepresentationResult {
  sourceRepresentationId: string;
  newRepresentationId: string;
  fileId: string;
  runtimeVersion: string;
  validation?: PublicationValidationResult;
}

/**
 * Independent publication conversion & optional EPUB validation service.
 * Works identically on newly arriving files (pre-registration) or already-registered media.
 */
export class MediaConversionService {
  constructor(
    private readonly db: Database,
    private readonly config: AppConfig,
    private readonly files: FileService,
  ) {}

  isEpubcheckAvailable(): boolean {
    try {
      createRequire(import.meta.url).resolve(
        "epubcheck-standalone/epubcheck-engine.js",
      );
      return true;
    } catch {
      return false;
    }
  }

  async convertFileToEpub(
    sourcePath: string,
    sourceFormat: "epub" | "fb2" | "mobi" | "azw" | "azw3",
    workDir: string,
    signal = new AbortController().signal,
  ): Promise<{
    outputPath: string;
    outputFilename: string;
    runtimeVersion: string;
  }> {
    const stem = path.basename(sourcePath, path.extname(sourcePath));
    const outputFilename = `${stem}.epub`;
    const outputPath = path.join(workDir, `converted-${randomUUID()}.epub`);
    const result = await runPublicationTool(
      sourceFormat === "epub"
        ? { tool: "storyteller", source: sourcePath, output: outputPath }
        : {
            tool: "foliate",
            sourceFormat,
            source: sourcePath,
            output: outputPath,
          },
      workDir,
      signal,
    );
    if (result.code !== 0) {
      throw new Error("publication_conversion_failed");
    }
    const entries = await inspectArchive(outputPath, this.config, { signal });
    await verifyArchiveEntries(outputPath, entries, signal);
    return {
      outputPath,
      outputFilename,
      runtimeVersion: result.stdout || "Foliate-js / Storyteller",
    };
  }

  async validateEpub(
    filePath: string,
    workDir: string,
    signal = new AbortController().signal,
  ): Promise<PublicationValidationResult> {
    if (!this.isEpubcheckAvailable()) {
      return {
        contract: PUBLICATION_VALIDATION_CONTRACT,
        outcome: "unavailable",
        valid: false,
        validator: {
          id: DEFAULT_EPUB_VALIDATOR,
          version: EPUBCHECK_VERSION,
        },
        summary: { fatals: 0, errors: 0, warnings: 0, infos: 0 },
        messages: [],
        truncated: false,
        durationMs: 0,
        peakRssBytes: 0,
        reason: "Bundled epubcheck-standalone engine is unavailable",
      };
    }
    const started = performance.now();
    const limits = {
      timeoutMs: 30000,
      memoryMiB: 512,
      maxBytes: 512 * 1024 * 1024,
    };
    try {
      const script = new URL(
        import.meta.url.endsWith(".ts")
          ? "./epubcheck-worker.ts"
          : "./epubcheck-worker.js",
        import.meta.url,
      );
      return await runBoundedProcessor<PublicationValidationResult>(
        script,
        { file: filePath, limits },
        workDir,
        limits,
        signal,
      );
    } catch (error) {
      return {
        contract: PUBLICATION_VALIDATION_CONTRACT,
        outcome: signal.aborted ? "cancelled" : "failed",
        valid: false,
        validator: {
          id: DEFAULT_EPUB_VALIDATOR,
          version: EPUBCHECK_VERSION,
        },
        summary: { fatals: 0, errors: 0, warnings: 0, infos: 0 },
        messages: [],
        truncated: false,
        durationMs: performance.now() - started,
        peakRssBytes: 0,
        reason:
          error instanceof Error ? error.message : "validator_execution_failed",
      };
    }
  }

  /**
   * Convert an existing registered representation to EPUB 3.3 and attach the result as
   * an additional Representation on the same Manifestation. Never deletes the original.
   */
  async convertRepresentation(
    representationId: string,
    options: { validateOutput?: boolean; signal?: AbortSignal } = {},
  ): Promise<ConvertRepresentationResult> {
    const signal = options.signal ?? new AbortController().signal;
    const row = (
      await this.db.$client.query<{
        rep_id: string;
        manifestation_id: string | null;
        domain_module: string;
        format: string;
        file_id: string;
        storage_location_id: string;
        relative_path: string;
      }>(
        `SELECT r.id rep_id, r.manifestation_id, r.domain_module, r.format,
                f.id file_id, f.storage_location_id, f.relative_path
         FROM representations r
         JOIN representation_files rf ON rf.representation_id = r.id
         JOIN files f ON f.id = rf.file_id
         WHERE r.id = $1 AND r.status = 'active'
         ORDER BY rf.sort_order ASC
         LIMIT 1`,
        [representationId],
      )
    ).rows[0];
    if (!row) throw new NotFoundError("Representation not found");

    const sourceFormat = row.format.toLowerCase();
    if (!["epub", "fb2", "mobi", "azw", "azw3"].includes(sourceFormat)) {
      throw new ValidationError(
        `Format "${row.format}" does not support EPUB conversion`,
      );
    }

    const storage = this.files.getStorageService();
    const sourceAdapter = storage.get(row.storage_location_id);
    const sourceFull = await sourceAdapter.resolve(row.relative_path);
    const managedId = await this.files.getManagedStorageLocationId();
    if (!managedId) {
      throw new NotFoundError("No managed storage location configured");
    }
    const managedAdapter = storage.get(managedId);

    const workDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "feylore-convert-"),
    );
    try {
      const converted = await this.convertFileToEpub(
        sourceFull,
        sourceFormat as "epub" | "fb2" | "mobi" | "azw" | "azw3",
        workDir,
        signal,
      );

      let validation: PublicationValidationResult | undefined;
      if (options.validateOutput) {
        validation = await this.validateEpub(
          converted.outputPath,
          workDir,
          signal,
        );
        if (validation.outcome === "invalid") {
          throw new ValidationError(
            "Converted EPUB failed conformance validation",
          );
        }
      }

      const hashed = await hashFileOnce(converted.outputPath, {
        hashEnabled: true,
        signal,
      });
      const targetRel = path.posix.join(
        "converted",
        `${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`,
        converted.outputFilename,
      );
      const placed = await placeManagedFile({
        sourceFullPath: converted.outputPath,
        sourceSize: hashed.size,
        sourceChecksum: hashed.checksum,
        destAdapter: managedAdapter,
        destStorageLocationId: managedId,
        targetRelativePath: targetRel,
        signal,
      });

      const client = await this.db.$client.connect();
      try {
        await client.query("BEGIN");
        const newFileId = await upsertFileRow(client, {
          storageLocationId: placed.storageLocationId,
          relativePath: placed.relativePath,
          size: placed.size,
          checksum: placed.checksum,
          mediaType: "application/epub+zip",
          mtimeMs: Date.now(),
        });
        const newRepId = randomUUID();
        await client.query(
          `INSERT INTO representations(id, manifestation_id, format, domain_module, status)
           VALUES($1, $2, 'epub', $3, 'active')`,
          [newRepId, row.manifestation_id, row.domain_module],
        );
        await client.query(
          `INSERT INTO representation_files(representation_id, file_id, role, sort_order)
           VALUES($1, $2, 'primary', 0)`,
          [newRepId, newFileId],
        );
        await client.query("COMMIT");

        // Suppress unused import warning if schema isn't directly referenced
        void schema;

        return {
          sourceRepresentationId: representationId,
          newRepresentationId: newRepId,
          fileId: newFileId,
          runtimeVersion: converted.runtimeVersion,
          validation,
        };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    } finally {
      await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
