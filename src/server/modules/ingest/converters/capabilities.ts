import path from "node:path";
import { z } from "zod";
import type { CapabilityRegistry } from "../capability-registry.js";
import {
  conversionInputSchema,
  conversionOutputSchema,
  PUBLICATION_CONVERSION_CONTRACT,
} from "../../../../shared/publication-conversion.js";
import { runPublicationTool } from "./process.js";

export function registerPublicationConverters(registry: CapabilityRegistry) {
  registry.register({
    descriptor: {
      pluginId: "feylore.storyteller",
      id: "feylore.convert.storyteller",
      implementationVersion: "1.0.0",
      contractVersion: 1,
      configurationVersion: 1,
      stage: "conversion",
      operation: "publication-convert",
      modules: ["books", "ttrpg"],
      formats: ["epub"],
      targets: ["epub-3.3"],
      positions: ["primary"],
      dependencies: [],
      incompatibilities: [],
      permissions: [],
      resource: "publication-conversion",
      cancellation: "cooperative",
      configuration: {},
      available: true,
    },
    input: conversionInputSchema,
    output: conversionOutputSchema,
    configuration: z.object({}).strict(),
    async execute(input, _configuration, signal) {
      const value = conversionInputSchema.parse(input);
      if (path.resolve(value.source) === path.resolve(value.output))
        throw new Error("Conversion must create a new artifact");
      const result = await runPublicationTool(
        {
          tool: "storyteller",
          source: value.source,
          output: value.output,
          sourceMetadata: value.sourceMetadata,
        },
        value.workspace,
        signal,
      );
      if (result.code !== 0) throw new Error("publication_conversion_failed");
      return {
        contract: PUBLICATION_CONVERSION_CONTRACT,
        output: value.output,
        runtimeVersion: "Storyteller 1.1.1",
        target: value.target,
      };
    },
  });
  registry.register({
    descriptor: {
      pluginId: "feylore.foliate",
      id: "feylore.convert.foliate",
      implementationVersion: "78914aef4466eb960965702401634c2cb348e9b1",
      contractVersion: 1,
      configurationVersion: 1,
      stage: "conversion",
      operation: "publication-convert",
      modules: ["books", "ttrpg"],
      formats: ["fb2", "mobi", "azw", "azw3"],
      targets: ["epub-3.3"],
      positions: ["primary"],
      dependencies: [],
      incompatibilities: [],
      permissions: [],
      resource: "publication-conversion",
      cancellation: "cooperative",
      configuration: {},
      available: true,
    },
    input: conversionInputSchema,
    output: conversionOutputSchema,
    configuration: z.object({}).strict(),
    async execute(input, _configuration, signal) {
      const value = conversionInputSchema.parse(input);
      if (value.sourceFormat === "epub") throw new Error("Incompatible source format");
      if (path.resolve(value.source) === path.resolve(value.output))
        throw new Error("Conversion must create a new artifact");
      const result = await runPublicationTool(
        { tool: "foliate", source: value.source, sourceFormat: value.sourceFormat, output: value.output },
        value.workspace,
        signal,
      );
      if (result.code !== 0) throw new Error("publication_conversion_failed");
      return {
        contract: PUBLICATION_CONVERSION_CONTRACT,
        output: value.output,
        runtimeVersion: "Foliate-js 78914ae; Storyteller 1.1.1",
        target: value.target,
      };
    },
  });
}
