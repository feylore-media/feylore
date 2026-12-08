import fs from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { DOMParser } from "@xmldom/xmldom";
import type pg from "pg";
import type { Database } from "../../db/client.js";
import type { AppConfig } from "../../config.js";
import { executionScope } from "../../db/execution-fence.js";
import { ForbiddenError } from "../../../shared/errors.js";
import {
  conversionFormats,
  conversionPolicySchema,
  PUBLICATION_CONVERSION_CONTRACT,
  type ConversionPolicy,
} from "../../../shared/publication-conversion.js";
import {
  CapabilityDisabledError,
  type CapabilityRegistry,
} from "./capability-registry.js";
import { IngestionStateService } from "./state-service.js";
import { StorageAdapter } from "../storage/adapter.js";
import { IngestFileLifecycle } from "./file-lifecycle.js";
import {
  inspectArchive,
  readArchiveEntry,
  verifyArchiveEntries,
} from "./archive.js";
import { lockIntakeAuthorization } from "./intake-authorization.js";
import { validatePublication } from "./publication-validation.js";
import type { PublicationValidationResult } from "../../../shared/publication-validation.js";
import { IdentityReviewError } from "./identity.js";
import {
  DEFAULT_RESOURCE_POLICY,
  RESOURCE_POLICY_KEY,
  resourcePolicySchema,
} from "../../../shared/resource-policy.js";

class ValidationExecutionError extends Error {
  constructor(readonly validation: PublicationValidationResult) {
    super(
      validation.reason ??
        (validation.outcome === "invalid"
          ? "conversion_conformance_failed"
          : "conformance_validator_unavailable"),
    );
  }
}

export function converterFor(
  format: string,
  policy: ConversionPolicy,
  registry: CapabilityRegistry,
  module = "books",
) {
  const applicable = registry
    .list()
    .filter(
      (d) =>
        d.operation === "publication-convert" &&
        d.available &&
        d.modules.includes(module) &&
        d.formats.includes(format) &&
        d.targets?.includes("epub-3.3"),
    );
  return (
    policy.implementations?.[
      format as keyof NonNullable<ConversionPolicy["implementations"]>
    ] ?? (applicable.length === 1 ? applicable[0]!.id : undefined)
  );
}
const identity = (stat: Awaited<ReturnType<typeof fs.lstat>>) => ({
  ino: String(stat.ino),
  dev: String(stat.dev),
  birthtimeMs: stat.birthtimeMs,
});
const same = (
  expected: Record<string, unknown>,
  stat: Awaited<ReturnType<typeof fs.lstat>>,
) =>
  expected.ino === String(stat.ino) &&
  expected.dev === String(stat.dev) &&
  expected.birthtimeMs === stat.birthtimeMs;

/** Stage 06 owns derivatives; transfer and canonical publication remain core stages. */
export class IngestionConversionService {
  constructor(
    private db: Database,
    private capabilities: CapabilityRegistry,
    private config: AppConfig,
  ) {}

  async stage(
    id: string,
    format: string,
    source: StorageAdapter,
    staging: StorageAdapter,
    stagingId: string,
    observed: { size: number; checksum: string },
    reprocessing?: {
      policy: import("../../../shared/publication-conversion.js").ConversionPolicy;
      sourcePath: string;
    },
  ) {
    const execution = executionScope.getStore()!;
    const storedItem = (
      await this.db.$client.query("SELECT * FROM ingest_items WHERE id=$1", [
        id,
      ])
    ).rows[0];
    const item = {
      ...storedItem,
      source_path: reprocessing?.sourcePath ?? storedItem.source_path,
    };
    const policy = conversionPolicySchema.parse(
      reprocessing?.policy ?? item.policy_snapshot.processing.conversion,
    );
    if (
      !policy.enabled ||
      (item.policy_snapshot.convertedFrom && !reprocessing)
    )
      return { outcome: "skipped", reason: "policy_disabled" };
    if (!(conversionFormats as readonly string[]).includes(format))
      return { outcome: "skipped", reason: "format_not_applicable" };
    if (
      item.policy_snapshot.storageMode === "reference" &&
      !policy.allowExternalDerivatives
    )
      return { outcome: "skipped", reason: "external_conversion_disabled" };
    const run = (
      await this.db.$client.query("SELECT type FROM job_runs WHERE id=$1", [
        execution.runId,
      ])
    ).rows[0];
    if (run.type !== "ingest.convert" && !reprocessing) {
      await this.db.$client.query(
        `INSERT INTO job_runs(id,type,task_key,operation_key,correlation_id,resource,priority,payload)
        VALUES(gen_random_uuid(),'ingest.convert',$1,$2,$4::uuid,'publication-conversion','bulk',$3) ON CONFLICT DO NOTHING`,
        [id, item.dispatch_key, JSON.stringify({ ingestItemId: id }), id],
      );
      return { waiting: true, reason: "conversion_dispatched" };
    }
    const implementation =
      (
        item.policy_snapshot
          .processing as import("../../../shared/processing-policy.js").ModuleProcessingPolicy
      ).operationSelections?.["publication-convert"]?.primary ??
      converterFor(
        format,
        policy,
        this.capabilities,
        String(item.policy_snapshot.module),
      );
    const producer = (
      await this.db.$client.query(
        "SELECT id FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='conversion' AND execution_id=$2 AND outcome='running' ORDER BY started_at DESC LIMIT 1",
        [id, execution.attemptId],
      )
    ).rows[0]?.id;
    const operationKey = createHash("sha256")
      .update(
        JSON.stringify({
          source: observed,
          sourceIdentity: item.source_identity,
          policy,
          implementation,
          contract: PUBLICATION_CONVERSION_CONTRACT,
        }),
      )
      .digest("hex");
    const reusable = (
      await this.db.$client.query(
        "SELECT * FROM ingestion_artifacts WHERE item_id=$1 AND artifact_key=$2 AND lifecycle='verified'",
        [id, "conversion:output:" + operationKey],
      )
    ).rows[0];
    if (reusable) {
      await this.verifyArtifact(reusable, staging);
      return {
        outcome: "completed",
        reason: "verified_conversion_reused",
        artifactId: reusable.id,
        implementation,
        ...reusable.evidence.conversion,
      };
    }
    await this.cleanup(id, true);
    let workspace: string | undefined;
    try {
      if (!implementation) throw new Error("conversion_unsupported");
      if (
        !this.capabilities
          .list()
          .some((d) => d.id === implementation && d.available)
      )
        throw new Error("converter_unavailable");
      if (observed.size > this.limit())
        throw new Error("conversion_input_limit");
      const reservation = await this.db.$client.connect();
      let directoryId: string;
      const relative = `.ingest-convert/${id}/${randomUUID()}`;
      try {
        await reservation.query("BEGIN");
        await reservation.query("SELECT pg_advisory_xact_lock(1178949965)");
        const used = Number(
          (
            await reservation.query(`SELECT coalesce(sum(size),0) bytes FROM ingestion_artifacts WHERE owner='temporary' AND lifecycle<>'retired'
          AND ((artifact_key LIKE 'extract:%' AND relative_path ~ '^\\.ingest-extract/[^/]+$') OR artifact_key LIKE 'conversion:workspace:%' OR artifact_key LIKE 'alignment:workspace:%')`)
          ).rows[0].bytes,
        );
        const configured = await reservation.query(
          "SELECT value FROM system_settings WHERE key=$1",
          [RESOURCE_POLICY_KEY],
        );
        const resources = resourcePolicySchema.parse(
          configured.rows[0]?.value ?? DEFAULT_RESOURCE_POLICY,
        );
        if (
          used + this.limit() >
          Math.min(
            this.config.INGEST_TEMP_MAX_BYTES,
            resources.temporaryStorage.maxBytes,
          )
        )
          throw new Error("conversion_temporary_quota");
        const disk = await fs.statfs(await staging.resolve(""));
        if (
          disk.bavail * disk.bsize <
          this.limit() + resources.temporaryStorage.minimumFreeBytes
        )
          throw new Error("conversion_disk_space");
        directoryId = randomUUID();
        await reservation.query(
          "INSERT INTO ingestion_artifacts(id,item_id,artifact_key,owner,lifecycle,storage_id,relative_path,size,evidence,producer_attempt_id) VALUES($1,$2,$3,'temporary','prepared',$4,$5,$6,$7,$8)",
          [
            directoryId,
            id,
            "conversion:workspace:" + execution.attemptId,
            stagingId,
            relative,
            this.limit(),
            { operationKey },
            producer,
          ],
        );
        await reservation.query("COMMIT");
      } catch (error) {
        await reservation.query("ROLLBACK");
        throw error;
      } finally {
        reservation.release();
      }
      workspace = await staging.resolve(relative);
      await fs.mkdir(path.dirname(workspace), { recursive: true });
      await fs.mkdir(workspace);
      await this.db.$client.query(
        "UPDATE ingestion_artifacts SET evidence=evidence||$2::jsonb WHERE id=$1",
        [directoryId!, identity(await fs.lstat(workspace))],
      );
      await this.authorize(id, staging, stagingId);
      const original = await source.resolve(item.source_path),
        before = await fs.lstat(original);
      const input = path.join(workspace, "source." + format),
        output = path.join(workspace, "output.epub");
      await fs.copyFile(original, input, 1);
      await new IngestFileLifecycle().verifySource(
        source,
        item.source_path,
        observed.size,
        observed.checksum,
      );
      const sourceStat = await fs.lstat(original);
      if (
        !same(identity(before), sourceStat) ||
        before.mtimeMs !== sourceStat.mtimeMs ||
        before.ctimeMs !== sourceStat.ctimeMs
      )
        throw new Error("conversion_source_changed");
      let sourcePackage:
        Awaited<ReturnType<IngestionConversionService["package"]>> | undefined;
      if (format === "epub") {
        sourcePackage = await this.package(input, execution.controller.signal);
        if (
          sourcePackage.version.startsWith("3") &&
          policy.skipCompliant !== false
        ) {
          const check = await this.check(
            input,
            workspace,
            execution.controller.signal,
            policy.validator,
          );
          if (check.valid)
            return {
              outcome: "skipped",
              reason: "already_compliant",
              validation: check,
            };
        }
      }
      const selected = await this.capabilities.withSelections(
        (
          item.policy_snapshot
            .processing as import("../../../shared/processing-policy.js").ModuleProcessingPolicy
        ).operationSelections,
        () =>
          this.capabilities.execute(
            {
              module: String(item.policy_snapshot.module),
              format,
              operation: "publication-convert",
              target: "epub-3.3",
              before: [],
              primary: implementation,
              after: [],
            },
            {
              contract: PUBLICATION_CONVERSION_CONTRACT,
              source: input,
              sourceFormat: format,
              output,
              workspace,
              target: "epub-3.3",
              sourceMetadata: sourcePackage
                ? { identifiers: sourcePackage.identifierEntries }
                : undefined,
            },
            execution.controller.signal,
          ),
      );
      const converted = selected.at(-1)!.value as {
        output: string;
        runtimeVersion: string;
      };
      if (converted.output !== output)
        throw new Error("conversion_output_ownership");
      const publication = await this.package(
        output,
        execution.controller.signal,
      );
      const validation = await this.check(
        output,
        workspace,
        execution.controller.signal,
        policy.validator,
      );
      if (!publication.version.startsWith("3") || !validation.valid)
        throw new ValidationExecutionError(validation);
      if (sourcePackage && implementation === "feylore.convert.storyteller") {
        for (const identifier of sourcePackage.identifiers)
          if (!publication.identifiers.includes(identifier))
            throw new Error("conversion_identifiers_lost");
        if (
          JSON.stringify(sourcePackage.spine) !==
          JSON.stringify(publication.spine)
        )
          throw new Error("conversion_reading_order_changed");
      }
      const handle = await fs.open(output, "r+");
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
      const verified = await new IngestFileLifecycle().verifySource(
        staging,
        relative + "/output.epub",
      );
      await this.authorize(id, staging, stagingId);
      await new IngestFileLifecycle().verifySource(
        source,
        item.source_path,
        observed.size,
        observed.checksum,
      );
      const after = await fs.lstat(original);
      if (
        !same(identity(before), after) ||
        before.mtimeMs !== after.mtimeMs ||
        before.ctimeMs !== after.ctimeMs
      )
        throw new Error("conversion_source_changed");
      const evidence = {
        ...identity(await fs.lstat(output)),
        source: {
          size: observed.size,
          checksum: observed.checksum || undefined,
          ...identity(before),
        },
        conversion: {
          contract: PUBLICATION_CONVERSION_CONTRACT,
          target: "epub-3.3",
          implementation,
          implementationVersion: selected.at(-1)!.implementationVersion,
          configuration: policy,
          runtimeVersion: converted.runtimeVersion,
          validation,
          operationKey,
        },
      };
      const artifactId = await new IngestionStateService(this.db).artifact(id, {
        key: "conversion:output:" + operationKey,
        owner: "temporary",
        lifecycle: "verified",
        storageId: stagingId,
        relativePath: relative + "/output.epub",
        ...verified,
        evidence,
        attemptId: producer,
      });
      return { outcome: "completed", artifactId, ...evidence.conversion };
    } catch (error) {
      execution.controller.signal.throwIfAborted();
      if (
        error instanceof ForbiddenError ||
        error instanceof CapabilityDisabledError
      )
        throw error;
      if (policy.failurePolicy === "review")
        throw Object.assign(
          new IdentityReviewError("Required publication conversion failed", {
            cause: error,
          }),
          error instanceof ValidationExecutionError
            ? { validation: error.validation }
            : {},
        );
      return {
        outcome: "fallback",
        reason: (error as NodeJS.ErrnoException).code
          ? `conversion_io_${(error as NodeJS.ErrnoException).code!.toLowerCase()}`
          : error instanceof Error && /^[a-z_]+$/.test(error.message)
            ? error.message
            : "conversion_failed",
        implementation,
        ...(error instanceof ValidationExecutionError
          ? { validation: error.validation }
          : {}),
      };
    } finally {
      // Verified outputs survive until their ordinary child item's publication.
      if (workspace) await this.cleanup(id, true);
    }
  }
  private limit() {
    const value = Number(process.env.CONVERSION_MAX_BYTES ?? 512 * 1024 ** 2);
    if (
      !Number.isSafeInteger(value) ||
      value < 1024 ** 2 ||
      value > 4 * 1024 ** 3
    )
      throw new Error("Invalid conversion temp limit");
    return value;
  }
  private async authorize(
    id: string,
    adapter: StorageAdapter,
    storageId: string,
  ) {
    const client = await this.db.$client.connect();
    try {
      await client.query("BEGIN");
      await lockIntakeAuthorization(client, id);
      const row = (
        await client.query(
          "SELECT * FROM storage_locations WHERE id=$1 FOR SHARE",
          [storageId],
        )
      ).rows[0];
      const item = (
        await client.query(
          "SELECT policy_snapshot FROM ingest_items WHERE id=$1",
          [id],
        )
      ).rows[0];
      const library = (
        await client.query(
          "SELECT organization_policy FROM libraries WHERE id=($1::jsonb->>'destinationLibraryId')::uuid FOR SHARE",
          [item.policy_snapshot],
        )
      ).rows[0];
      if (
        row?.kind !== "managed" ||
        !row.operations.write ||
        path.resolve(row.root_path) !== (await adapter.resolve(""))
      )
        throw new ForbiddenError("Conversion managed storage revoked");
      if (
        item.policy_snapshot.storageMode === "reference" &&
        library?.organization_policy?.derivativeStorageLocationId !== storageId
      )
        throw new ForbiddenError("Derivative destination revoked");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  private async check(
    file: string,
    workspace: string,
    signal: AbortSignal,
    selection?: ConversionPolicy["validator"],
  ) {
    const result = await validatePublication(
      this.capabilities,
      { file, workspace, purpose: "conversion" },
      signal,
      selection,
    );
    if (!["valid", "invalid"].includes(result.outcome))
      throw new ValidationExecutionError(result);
    return result;
  }
  private async package(file: string, signal: AbortSignal) {
    const entries = await inspectArchive(file, this.config, { signal });
    await verifyArchiveEntries(file, entries, signal);
    const read = async (name: string) => {
      const entry = entries.find((e) => e.name === name);
      if (!entry) throw new Error("EPUB resource missing");
      return readArchiveEntry(file, entry, 8 * 1024 ** 2, signal);
    };
    const xml = await read("META-INF/container.xml");
    if (/<!ENTITY|<!DOCTYPE/i.test(xml))
      throw new Error("Unsafe EPUB container");
    const container = new DOMParser().parseFromString(xml, "text/xml"),
      root = container
        .getElementsByTagName("rootfile")[0]
        ?.getAttribute("full-path");
    if (!root) throw new Error("EPUB package missing");
    const opf = await read(root);
    if (/<!ENTITY|<!DOCTYPE/i.test(opf)) throw new Error("Unsafe EPUB package");
    const doc = new DOMParser().parseFromString(opf, "text/xml");
    const manifest = Array.from(doc.getElementsByTagName("item"));
    return {
      version: doc.documentElement?.getAttribute("version") ?? "",
      entries,
      identifiers: Array.from(
        doc.getElementsByTagNameNS(
          "http://purl.org/dc/elements/1.1/",
          "identifier",
        ),
      ).map((e) => e.textContent),
      identifierEntries: Array.from(
        doc.getElementsByTagNameNS(
          "http://purl.org/dc/elements/1.1/",
          "identifier",
        ),
      ).map((e) => ({
        id: e.getAttribute("id") ?? "",
        value: e.textContent ?? "",
      })),
      spine: Array.from(doc.getElementsByTagName("itemref"))
        .filter((e) => e.getAttribute("linear") !== "no")
        .map((e) =>
          decodeURIComponent(
            manifest
              .find((m) => m.getAttribute("id") === e.getAttribute("idref"))
              ?.getAttribute("href") ?? "",
          ),
        ),
    };
  }
  private async verifyArtifact(
    artifact: {
      relative_path: string;
      size: number;
      checksum: string;
      evidence: Record<string, unknown>;
    },
    adapter: StorageAdapter,
  ) {
    const stat = await fs.lstat(await adapter.resolve(artifact.relative_path));
    if (!stat.isFile() || !same(artifact.evidence, stat))
      throw new Error("Converted artifact ownership changed");
    await new IngestFileLifecycle().verifySource(
      adapter,
      artifact.relative_path,
      Number(artifact.size),
      artifact.checksum,
    );
  }

  async cleanup(id: string, incompleteOnly = false) {
    const rows = (
      await this.db.$client.query(
        `SELECT a.* FROM ingestion_artifacts a WHERE a.item_id=$1 AND a.artifact_key LIKE 'conversion:workspace:%' AND a.lifecycle<>'retired'
      AND NOT EXISTS(SELECT 1 FROM ingestion_artifacts output WHERE output.item_id=a.item_id AND output.lifecycle='verified' AND output.relative_path LIKE a.relative_path||'/%'
        AND ($2 OR EXISTS(SELECT 1 FROM ingest_items child WHERE child.source_artifact_id=output.id AND (child.publication_state<>'published' OR child.status<>'completed'))))`,
        [id, incompleteOnly],
      )
    ).rows;
    for (const artifact of rows) {
      const location = (
        await this.db.$client.query(
          "SELECT * FROM storage_locations WHERE id=$1",
          [artifact.storage_id],
        )
      ).rows[0];
      if (
        location?.kind !== "managed" ||
        !location.operations.write ||
        !location.operations.delete
      )
        throw new ForbiddenError("Conversion cleanup storage revoked");
      const adapter = new StorageAdapter({
        id: location.id,
        name: location.name,
        rootPath: location.root_path,
        kind: location.kind,
      });
      if (!artifact.relative_path.startsWith(`.ingest-convert/${id}/`))
        throw new Error("Conversion cleanup boundary");
      const full = await adapter.resolve(artifact.relative_path);
      let stat;
      try {
        stat = await fs.lstat(full);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      if (stat) {
        if (!stat.isDirectory() || !same(artifact.evidence, stat)) continue;
        executionScope.getStore()!.controller.signal.throwIfAborted();
        await fs.rm(full, { recursive: true, force: true });
      }
      await this.db.$client.query(
        "UPDATE ingestion_artifacts SET lifecycle='retired' WHERE item_id=$1 AND (id=$2 OR relative_path LIKE $3)",
        [id, artifact.id, artifact.relative_path + "/%"],
      );
    }
  }

  async publishDerivative(
    client: Pick<pg.PoolClient, "query">,
    id: string,
    alignedArtifactId?: string,
    explicit?: {
      reprocessing: boolean;
      processing: import("../../../shared/processing-policy.js").ModuleProcessingPolicy;
    },
  ) {
    const parent = (
      await client.query(
        "SELECT * FROM ingest_items WHERE id=$1 AND publication_state='published'",
        [id],
      )
    ).rows[0];
    if (
      !parent ||
      parent.policy_snapshot.enhancedFrom ||
      (parent.policy_snapshot.convertedFrom &&
        !alignedArtifactId &&
        !explicit?.reprocessing)
    )
      return;
    const attempt = alignedArtifactId
      ? { artifactId: alignedArtifactId }
      : (
          await client.query(
            "SELECT checkpoint->'result' result FROM ingestion_stage_attempts WHERE item_id=$1 AND stage='conversion' AND outcome='completed' ORDER BY started_at DESC LIMIT 1",
            [id],
          )
        ).rows[0]?.result;
    if (!attempt?.artifactId) return;
    if (
      (
        await client.query(
          "SELECT 1 FROM ingest_items WHERE source_artifact_id=$1",
          [attempt.artifactId],
        )
      ).rowCount
    )
      return;
    const artifact = (
      await client.query(
        "SELECT * FROM ingestion_artifacts WHERE id=$1 AND item_id=$2 AND owner='temporary' AND lifecycle='verified' FOR SHARE",
        [attempt.artifactId, id],
      )
    ).rows[0];
    if (!artifact)
      throw new Error("Conversion publication artifact unavailable");
    const childPolicy = {
      ...parent.policy_snapshot,
      metadata: "embedded-only",
      enrichment: parent.policy_snapshot.enrichment
        ? {
            ...parent.policy_snapshot.enrichment,
            mode: "embedded-only",
            effectiveMode: "embedded-only",
          }
        : undefined,
      conversion: false,
      storageMode: "managed",
      hashEnabled: true,
      destinationStorageId: artifact.storage_id,
      retainOriginal: true,
      retirement: "preserve",
      sourceRetention: { mode: "preserve" },
      [alignedArtifactId ? "enhancedFrom" : "convertedFrom"]: {
        itemId: id,
        artifactId: artifact.id,
      },
      processing: {
        ...(explicit?.processing ?? parent.policy_snapshot.processing),
        conversion: { enabled: false, target: null },
        automaticGrouping: false,
        readAlong: { enabled: false },
      },
      authorization: {
        ...parent.policy_snapshot.authorization,
        parentItemId: id,
        sourceArtifactId: artifact.id,
      },
    };
    await client.query(
      `INSERT INTO ingest_items(id,source_kind,source_identity,source_path,source_storage_location_id,source_checksum,source_size,original_filename,submitted_by_user_id,target_library_id,parent_item_id,source_artifact_id,batch_id,policy_snapshot,status)
      VALUES(gen_random_uuid(),'derived',$1,$2,$3,$4,$5,$12,$6,$7,$8,$9,$10,$11,'queued') ON CONFLICT(source_identity) DO NOTHING`,
      [
        "artifact:" + artifact.id,
        artifact.relative_path,
        artifact.storage_id,
        artifact.checksum,
        artifact.size,
        parent.submitted_by_user_id,
        parent.target_library_id,
        id,
        artifact.id,
        parent.batch_id,
        childPolicy,
        alignedArtifactId ? "read-along.epub" : "converted.epub",
      ],
    );
  }
  async matchDerivative(id: string, checksum: string) {
    const row = (
      await this.db.$client.query(
        `SELECT p.work_id,p.work_type,r.manifestation_id,m.expression_id FROM ingest_items i JOIN ingest_items p ON p.id=i.parent_item_id AND p.publication_state='published'
      JOIN representation_files rf ON rf.file_id=p.file_id JOIN representations r ON r.id=rf.representation_id JOIN creative_work_manifestations m ON m.id=r.manifestation_id WHERE i.id=$1 AND coalesce(i.policy_snapshot->'enhancedFrom'->>'itemId',i.policy_snapshot->'convertedFrom'->>'itemId')=p.id::text`,
        [id],
      )
    ).rows[0];
    if (!row)
      throw new Error("Converted representation requires published origin");
    const existing = (
      await this.db.$client.query(
        `SELECT r.id,f.id file_id,f.storage_location_id,f.relative_path,f.checksum,f.size FROM representations r JOIN representation_files rf ON rf.representation_id=r.id JOIN files f ON f.id=rf.file_id
      WHERE r.manifestation_id=$1 AND r.format='epub' AND f.checksum=$2 ORDER BY r.id LIMIT 1`,
        [row.manifestation_id, checksum],
      )
    ).rows[0];
    return {
      decision: existing ? "exact" : "edition",
      workId: row.work_id,
      workType: row.work_type,
      expressionId: row.expression_id,
      manifestationId: row.manifestation_id,
      ...(existing
        ? {
            representationId: existing.id,
            fileId: existing.file_id,
            storageId: existing.storage_location_id,
            relativePath: existing.relative_path,
            checksum: existing.checksum,
            size: Number(existing.size),
          }
        : {}),
    };
  }
}
