import { SystemSettingsService } from "../settings/system-service.js";
import { resolveEnabledProcessingModules } from "../../../shared/processing-policy.js";
import path from "node:path";
import { eq } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import * as schema from "../../db/schema.js";
import type { FileService } from "../files/service.js";
import type { ProcessingPolicyService } from "./policy-service.js";
import type { ProcessingModuleId } from "../../../shared/processing-policy.js";
import {
  buildDestinationRelativePath,
  SAMPLE_METADATA,
  type ProcessingTemplateMetadata,
} from "../../../shared/processing-templates.js";
import {
  eligibleFormat,
  libraryFormatModule,
} from "../../../shared/media-formats.js";
import { normalizeRelativePath } from "../../security/paths.js";
import { INGEST_STAGING_DIRECTORIES } from "../../../shared/ingest.js";
import { ForbiddenError, ValidationError } from "../../../shared/errors.js";

export async function previewStorage(
  db: Database,
  files: FileService,
  policies: ProcessingPolicyService,
  input: {
    moduleId: ProcessingModuleId;
    libraryId: string;
    filename: string;
    mountId?: string;
    metadata?: ProcessingTemplateMetadata;
    override?: unknown;
  },
) {
  if (
    !resolveEnabledProcessingModules(
      await new SystemSettingsService(db).getEnabledModules(),
    ).includes(input.moduleId)
  )
    throw new ValidationError("Module disabled");
  const library = await db.query.libraries.findFirst({
    where: eq(schema.libraries.id, input.libraryId),
  });
  if (!library?.enabled || libraryFormatModule(library) !== input.moduleId)
    throw new ValidationError("Eligible module library required");
  if (!eligibleFormat(input.filename, input.moduleId))
    throw new ValidationError("File type is unavailable for this module");
  const effective = await policies.resolveEffectivePolicy(
    input.moduleId,
    path.extname(input.filename).slice(1),
    input.mountId,
  );
  const policy = input.override
    ? policies.applyAuthorizedOverride(
        input.moduleId,
        effective.policy,
        input.override,
      )
    : effective.policy;
  const destinationId =
    policy.storage?.destinationStorageLocationId ?? library.storageLocationId;
  if (!destinationId)
    return {
      eligible: false,
      reason: "destination_unresolved",
      profile: effective.profile,
    };
  const assigned =
    destinationId === library.storageLocationId ||
    (
      await db.$client.query(
        "SELECT 1 FROM library_storage_locations WHERE library_id=$1 AND storage_location_id=$2",
        [library.id, destinationId],
      )
    ).rowCount;
  if (!assigned)
    throw new ForbiddenError("Destination is not assigned to this library");
  await files.loadStorageLocations();
  const destination = files.getStorageService().getAdapter(destinationId);
  const reference =
    policy.storage?.operation === "reference" || destination.kind !== "managed";
  if (reference)
    return {
      eligible: input.mountId === destinationId,
      operation: "reference",
      destinationStorageLocationId: destinationId,
      relativePath: input.filename,
      provisional: false,
      collision: false,
      profile: effective.profile,
      reason: "source_path_preserved",
    };
  const relativePath = normalizeRelativePath(
    buildDestinationRelativePath({
      pathTemplate: policy.fileOperations.organizeIntoLibrary
        ? policy.pathTemplate
        : "",
      titleTemplate: policy.titleTemplate,
      metadata: input.metadata ?? SAMPLE_METADATA[input.moduleId],
      moduleId: input.moduleId,
      extension: path.extname(input.filename).slice(1),
      renameFiles:
        policy.fileOperations.organizeIntoLibrary &&
        policy.fileOperations.renameFiles,
      originalFilename: input.filename,
    }),
  );
  if (INGEST_STAGING_DIRECTORIES.has(relativePath.split("/")[0]!.toLowerCase()))
    throw new ValidationError("Reserved staging namespace");
  const source = input.mountId
    ? files.getStorageService().getAdapter(input.mountId)
    : undefined;
  const operation = policy.storage?.operation ?? "copy";
  const retention = policy.storage?.retention ?? {
    mode:
      policy.sourceRetirement === "delete-after-publication"
        ? "retire"
        : "preserve",
  };
  const restrictions: string[] = [];
  if (!destination.operations.write)
    restrictions.push("destination_write_disabled");
  if (source && !source.hashEnabled)
    restrictions.push("managed_transfer_requires_hashing");
  if (
    operation === "hardlink" &&
    (!destination.operations.hardlink ||
      !source?.operations.hardlink ||
      source.kind === "read_only")
  )
    restrictions.push("hardlink_opt_in_required");
  if (
    ["retire", "period"].includes(retention.mode) &&
    (!source ||
      source.kind !== "managed" ||
      !source.operations.write ||
      !source.operations.move ||
      !source.operations.delete)
  )
    restrictions.push("source_retirement_unavailable");
  const collision =
    (await destination.exists(relativePath)) ||
    Boolean(
      (
        await db.$client.query(
          "SELECT 1 FROM ingestion_transfer_intents WHERE destination_storage_id=$1 AND destination_path=$2",
          [destinationId, relativePath],
        )
      ).rowCount,
    );
  return {
    eligible: !restrictions.length,
    restrictions,
    operation,
    destinationStorageLocationId: destinationId,
    relativePath,
    collision,
    provisional: !input.metadata,
    profile: effective.profile,
    retention,
    collisionBehavior: collision
      ? "append-intake-id"
      : "reserve-without-overwrite",
  };
}
