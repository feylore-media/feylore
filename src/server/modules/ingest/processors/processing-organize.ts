import path from "node:path";
import type { ProcessingModuleId } from "../../../../shared/processing-policy.js";
import type { ProcessingTemplateMetadata } from "../../../../shared/processing-templates.js";
import type { ProcessingPolicyResolver } from "../../processing/policy-resolver.js";
import type { FileService } from "../../files/service.js";
import type { RepresentationService } from "../../representations/service.js";
import { buildInPlaceDestinationPath } from "../organizers/books.js";
import { IngestFileLifecycle } from "../file-lifecycle.js";
import type { IngestContext, OrganizationResult } from "../domain-processor.js";
import { normalizeRelativePath } from "../../../security/paths.js";

export async function organizeIngestFile(params: {
  ctx: IngestContext;
  moduleId: ProcessingModuleId;
  processingPolicyResolver: ProcessingPolicyResolver;
  files: FileService;
  representations: RepresentationService;
  fileLifecycle: IngestFileLifecycle;
  libraryStorageLocationId: string;
  metadata: ProcessingTemplateMetadata;
  originalFilename: string;
}): Promise<OrganizationResult> {
  const {
    ctx,
    moduleId,
    processingPolicyResolver,
    files,
    representations,
    fileLifecycle,
    libraryStorageLocationId,
    metadata,
    originalFilename,
  } = params;

  if (!ctx.fileId || !ctx.representationId) {
    throw new Error("Missing file or representation for organization");
  }

  const processingPolicy =
    await processingPolicyResolver.getPolicyForModule(moduleId);

  const sourceFile = await files.getFile(ctx.fileId);
  const sourceAdapter = files
    .getStorageService()
    .getAdapter(sourceFile.storageLocationId);
  const destAdapter = files
    .getStorageService()
    .getAdapter(libraryStorageLocationId);

  const ext = path.extname(originalFilename).replace(/^\./, "") || "bin";

  const naming = processingPolicy.fileOperations.organizeIntoLibrary
    ? await processingPolicyResolver.buildIngestPath({
        moduleId,
        policy: processingPolicy,
        metadata,
        originalFilename,
        extension: ext,
      })
    : { relativePath: buildInPlaceDestinationPath(originalFilename), implementation: "core.in-place" };
  const destRelative = naming.relativePath;

  normalizeRelativePath(destRelative);

  const sameLocation = sourceFile.storageLocationId === libraryStorageLocationId;

  if (sameLocation && sourceFile.relativePath === destRelative) {
    await fileLifecycle.verifySource(sourceAdapter, sourceFile.relativePath, sourceFile.size, sourceFile.checksum ?? ctx.sourceChecksum);
    return {
      destinationRelativePath: destRelative,
      fileId: ctx.fileId,
      log: ["already-at-destination"],
    };
  }

  if (await files.findByRelativePath(libraryStorageLocationId, destRelative)) throw new Error("Destination already registered");
  const commit = await fileLifecycle.copyToDestination(
    sourceAdapter, destAdapter, sourceFile.relativePath, destRelative, sourceFile.size, sourceFile.checksum ?? ctx.sourceChecksum,
  );
  const fileId = await files.registerFileAtLocation({
    requireNew: true,
    storageLocationId: libraryStorageLocationId,
    relativePath: destRelative,
    size: commit.size,
    checksum: commit.checksum,
    mediaType: sourceFile.mediaType ?? undefined,
  });
  await representations.relinkContentFile(ctx.representationId, ctx.fileId, fileId);
  return { destinationRelativePath: destRelative, fileId, log: ["destination-verified", "source-retained", naming.implementation] };
}
