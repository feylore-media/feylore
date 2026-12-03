import { z } from "zod";
import { parseOpf, toBibliographic } from "../metadata/extractors/epub-opf.js";
import { buildDestinationRelativePath } from "../../../shared/processing-templates.js";
import { CapabilityRegistry, type Capability } from "./capability-registry.js";

const emptyConfig = z.object({}).strict();
const descriptor = {
  pluginId: "feylore.core",
  implementationVersion: "1.0.0",
  contractVersion: 1 as const,
  positions: ["primary" as const],
  dependencies: [],
  incompatibilities: [],
  permissions: [],
  resource: "library",
  cancellation: "cooperative" as const,
  available: true,
  configuration: {},
};

export function createBundledCapabilities(): CapabilityRegistry {
  const registry = new CapabilityRegistry();
  const opf: Capability = {
    descriptor: { ...descriptor, id: "feylore.epub.opf", stage: "extraction",
      operation: "opf-metadata", modules: ["books"], formats: ["epub"] },
    input: z.object({ xml: z.string(), directory: z.string() }),
    output: z.object({ title: z.string(), authors: z.array(z.string()), subjects: z.array(z.string()) }).passthrough(),
    configuration: emptyConfig,
    async execute(input) {
      const { xml, directory } = input as { xml: string; directory: string };
      return toBibliographic(parseOpf(xml, directory));
    },
  };
  registry.register(opf);
  const naming: Capability = {
    descriptor: { ...descriptor, id: "feylore.naming.templates", stage: "organization",
      operation: "destination-name", modules: ["books", "comics", "audiobooks", "music", "movies", "tv"],
      formats: ["epub", "pdf", "cbz", "cbr", "mobi", "azw3", "audio", "video"] },
    input: z.object({ pathTemplate: z.string(), titleTemplate: z.string(), metadata: z.record(z.unknown()),
      moduleId: z.enum(["books", "comics", "audiobooks", "music", "movies", "tv"]), extension: z.string(),
      renameFiles: z.boolean(), originalFilename: z.string() }),
    output: z.object({ relativePath: z.string().min(1) }),
    configuration: emptyConfig,
    async execute(input) {
      const parsed = naming.input.parse(input);
      return { relativePath: buildDestinationRelativePath(parsed) };
    },
  };
  registry.register(naming);
  return registry;
}
