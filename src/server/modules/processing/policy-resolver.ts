import path from "node:path";
import type { ProcessingPolicyService } from "./policy-service.js";
import type {
  ModuleProcessingPolicy,
  ProcessingModuleId,
} from "../../../shared/processing-policy.js";
import {
  buildDestinationRelativePath,
  type ProcessingTemplateMetadata,
} from "../../../shared/processing-templates.js";
import type { CapabilityRegistry } from "../ingest/capability-registry.js";
import { createBundledCapabilities } from "../ingest/bundled-capabilities.js";
import { executionScope } from "../../db/execution-fence.js";

const COMICS_EXTENSIONS = new Set([".cbz", ".cbr"]);

export function resolveProcessingModuleFromFilename(
  filename: string,
  domain: string,
): ProcessingModuleId | null {
  const ext = path.extname(filename).toLowerCase();
  if (COMICS_EXTENSIONS.has(ext)) return "comics";
  switch (domain) {
    case "book":
      return "books";
    case "audiobook":
      return "audiobooks";
    case "music":
      return "music";
    case "movies":
      return "movies";
    case "tv":
      return "tv";
    default:
      return null;
  }
}

export class ProcessingPolicyResolver {
  constructor(
    private readonly policies: ProcessingPolicyService,
    private readonly capabilities: CapabilityRegistry = createBundledCapabilities(),
  ) {}

  async getPolicyForModule(
    moduleId: ProcessingModuleId,
  ): Promise<ModuleProcessingPolicy> {
    return this.policies.getPolicy(moduleId);
  }

  async getPolicyForIngest(params: {
    filename: string;
    domain: string;
    mountId?: string;
  }): Promise<{
    moduleId: ProcessingModuleId;
    policy: ModuleProcessingPolicy;
  } | null> {
    const moduleId = resolveProcessingModuleFromFilename(
      params.filename,
      params.domain,
    );
    if (!moduleId) return null;
    const { policy } = await this.policies.resolveEffectivePolicy(
      moduleId,
      path.extname(params.filename).slice(1).toLowerCase(),
      params.mountId,
    );
    return { moduleId, policy };
  }

  async getEffectivePolicy(
    moduleId: ProcessingModuleId,
    filename: string,
    mountId?: string,
    selectedProfileId?: string,
  ) {
    return this.policies.resolveEffectivePolicy(
      moduleId,
      path.extname(filename).slice(1).toLowerCase(),
      mountId,
      selectedProfileId,
    );
  }

  applyAuthorizedOverride(
    moduleId: ProcessingModuleId,
    policy: ModuleProcessingPolicy,
    override: unknown,
  ) {
    return this.policies.applyAuthorizedOverride(moduleId, policy, override);
  }

  buildOrganizePath(params: {
    moduleId: ProcessingModuleId;
    policy: ModuleProcessingPolicy;
    metadata: ProcessingTemplateMetadata;
    originalFilename: string;
    extension: string;
  }): string {
    if (!params.policy.fileOperations.organizeIntoLibrary) {
      return path.posix.basename(params.originalFilename);
    }
    return buildDestinationRelativePath({
      pathTemplate: params.policy.pathTemplate,
      titleTemplate: params.policy.titleTemplate,
      metadata: params.metadata,
      moduleId: params.moduleId,
      extension: params.extension,
      renameFiles: params.policy.fileOperations.renameFiles,
      originalFilename: params.originalFilename,
    });
  }

  async buildIngestPath(params: {
    moduleId: ProcessingModuleId;
    policy: ModuleProcessingPolicy;
    metadata: ProcessingTemplateMetadata;
    originalFilename: string;
    extension: string;
  }): Promise<{ relativePath: string; implementation: string }> {
    const ext = params.extension.toLowerCase();
    const format = ["epub", "pdf", "cbz", "cbr", "mobi", "azw3"].includes(ext)
      ? ext
      : ["music", "audiobooks"].includes(params.moduleId)
        ? "audio"
        : "video";
    const signal =
      executionScope.getStore()?.controller.signal ??
      new AbortController().signal;
    const result = await this.capabilities.execute(
      {
        module: params.moduleId,
        format,
        operation: "destination-name",
        before: [],
        primary: "feylore.naming.templates",
        after: [],
      },
      {
        pathTemplate: params.policy.pathTemplate,
        titleTemplate: params.policy.titleTemplate,
        metadata: params.metadata,
        moduleId: params.moduleId,
        extension: params.extension,
        renameFiles: params.policy.fileOperations.renameFiles,
        originalFilename: params.originalFilename,
      },
      signal,
    );
    const selected = result.at(-1);
    if (selected?.outcome !== "completed")
      throw new Error("Naming capability did not complete");
    const value = selected.value as { relativePath: string };
    return {
      relativePath: value.relativePath,
      implementation: `${selected.capabilityId}@${selected.implementationVersion}`,
    };
  }

  archiveOriginalIfEnabled(
    params: Parameters<ProcessingPolicyService["archiveOriginalIfEnabled"]>[0],
  ) {
    return this.policies.archiveOriginalIfEnabled(params);
  }
}
