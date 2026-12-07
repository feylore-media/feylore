import { z } from "zod";
import { parseOpf, toBibliographic } from "../metadata/extractors/epub-opf.js";
import { buildDestinationRelativePath } from "../../../shared/processing-templates.js";
import { CapabilityRegistry, type Capability } from "./capability-registry.js";
import { titleFromPath } from "../../../shared/subject.js";
import { parseComicInfo } from "./processors/comic-info.js";
import { extractLocalAudio } from "./processors/audio-input.js";
import { extractLocalVideo } from "./processors/video-input.js";
import { extractFb2 } from "./processors/fb2.js";
import { inspectArchive, type ArchiveLimits } from "./archive.js";
import { registerPublicationConverters } from "./converters/capabilities.js";
import { registerStorytellerCtc } from "./storyteller-ctc.js";
import { registerEpubcheckStandalone } from "./validators/epubcheck-standalone/plugin.js";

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
  registerPublicationConverters(registry);
  registerEpubcheckStandalone(registry);
  registerStorytellerCtc(registry);
  registry.register({
    descriptor: {
      ...descriptor,
      id: "feylore.podcast.tags",
      stage: "extraction",
      operation: "audio-metadata",
      modules: ["podcasts"],
      formats: ["audio"],
    },
    input: z.object({ file: z.string(), filename: z.string() }),
    output: z
      .object({
        title: z.string(),
        authors: z.array(z.string()),
        subjects: z.array(z.string()),
      })
      .passthrough(),
    configuration: emptyConfig,
    async execute(input, _configuration, signal) {
      const v = input as { file: string; filename: string };
      return extractLocalAudio(v.file, v.filename, signal, "podcasts");
    },
  });
  registry.register({
    descriptor: {
      ...descriptor,
      id: "feylore.video.local",
      stage: "extraction",
      operation: "video-metadata",
      modules: ["movies", "tv"],
      formats: ["video"],
    },
    input: z.object({
      file: z.string(),
      filename: z.string(),
      module: z.enum(["movies", "tv"]),
    }),
    output: z
      .object({
        title: z.string(),
        authors: z.array(z.string()),
        subjects: z.array(z.string()),
      })
      .passthrough(),
    configuration: emptyConfig,
    async execute(input, _config, signal) {
      const v = input as {
        file: string;
        filename: string;
        module: "movies" | "tv";
      };
      return extractLocalVideo(v.file, v.filename, v.module, signal);
    },
  });
  for (const native of [false, true])
    registry.register({
      descriptor: {
        ...descriptor,
        id: native ? "feylore.transport.7zip" : "feylore.transport.zip",
        implementationVersion: native ? "26.06.1" : "1.0.0",
        stage: "extraction",
        operation: "transport-entries",
        modules: [
          "books",
          "comics",
          "ttrpg",
          "audiobooks",
          "music",
          "movies",
          "tv",
          "podcasts",
        ],
        formats: native ? ["rar", "7z"] : ["zip"],
      },
      input: z.object({
        file: z.string(),
        format: z.enum(["zip", "rar", "7z"]).default("zip"),
        limits: z
          .object({
            INGEST_ARCHIVE_MAX_BYTES: z.number().positive(),
            INGEST_ARCHIVE_MAX_ENTRIES: z.number().int().positive().max(100000),
            INGEST_ARCHIVE_MAX_DEPTH: z.number().int().positive(),
            INGEST_ARCHIVE_MAX_EXPANDED_BYTES: z.number().positive(),
            INGEST_TEMP_MAX_BYTES: z.number().positive(),
          })
          .strict(),
      }),
      output: z.object({
        entries: z
          .array(
            z.object({
              name: z.string(),
              size: z.number().nonnegative(),
              compressed: z.number().nonnegative(),
              offset: z.number().nonnegative(),
              crc: z.number().nonnegative(),
              method: z.number().int(),
              reader: z.enum(["rar", "7z"]).optional(),
              readerVersion: z.string().max(20).optional(),
            }),
          )
          .max(100000),
      }),
      configuration: emptyConfig,
      async execute(input, _configuration, signal) {
        signal.throwIfAborted();
        const { file, limits, format } = input as {
          file: string;
          limits: ArchiveLimits;
          format: "zip" | "rar" | "7z";
        };
        const entries = await inspectArchive(file, limits, {
          publicationMembers: true,
          signal,
          ...(native ? { format: format as "rar" | "7z" } : {}),
        });
        signal.throwIfAborted();
        return { entries };
      },
    });
  const opf: Capability = {
    descriptor: {
      ...descriptor,
      id: "feylore.epub.opf",
      stage: "extraction",
      operation: "opf-metadata",
      modules: ["books"],
      formats: ["epub"],
    },
    input: z.object({ xml: z.string(), directory: z.string() }),
    output: z
      .object({
        title: z.string(),
        authors: z.array(z.string()),
        subjects: z.array(z.string()),
      })
      .passthrough(),
    configuration: emptyConfig,
    async execute(input) {
      const { xml, directory } = input as { xml: string; directory: string };
      return toBibliographic(parseOpf(xml, directory));
    },
  };
  registry.register(opf);
  registry.register({
    descriptor: {
      ...descriptor,
      id: "feylore.companion.metadata",
      stage: "extraction",
      operation: "associated-metadata",
      modules: [
        "books",
        "comics",
        "audiobooks",
        "music",
        "movies",
        "tv",
        "podcasts",
        "ttrpg",
      ],
      formats: ["companion"],
    },
    input: z.object({ title: z.string(), metadata: z.unknown().optional() }),
    output: z
      .object({
        title: z.string(),
        authors: z.array(z.string()),
        subjects: z.array(z.string()),
      })
      .passthrough(),
    configuration: emptyConfig,
    async execute(input) {
      const value = input as { title: string; metadata?: unknown };
      return {
        title: value.title,
        authors: [],
        subjects: [],
        sidecar: value.metadata,
        provenance: "associated",
      };
    },
  });
  registry.register({
    descriptor: {
      ...descriptor,
      id: "feylore.music.tags",
      implementationVersion: "1.1.0",
      stage: "extraction",
      operation: "audio-metadata",
      modules: ["music"],
      formats: ["audio"],
    },
    input: z.object({ file: z.string(), filename: z.string() }),
    output: z
      .object({
        title: z.string(),
        authors: z.array(z.string()),
        subjects: z.array(z.string()),
      })
      .passthrough(),
    configuration: emptyConfig,
    async execute(input, _config, signal) {
      const { file, filename } = input as { file: string; filename: string };
      return extractLocalAudio(file, filename, signal, "music");
    },
  });
  registry.register({
    descriptor: {
      ...descriptor,
      id: "feylore.books.fb2",
      stage: "extraction",
      operation: "fb2-metadata",
      modules: ["books"],
      formats: ["fb2"],
    },
    input: z.object({ file: z.string() }),
    output: z
      .object({
        title: z.string(),
        authors: z.array(z.string()),
        subjects: z.array(z.string()),
      })
      .passthrough(),
    configuration: emptyConfig,
    async execute(input, _configuration, signal) {
      return extractFb2((input as { file: string }).file, signal);
    },
  });
  registry.register({
    descriptor: {
      ...descriptor,
      id: "feylore.audio.tags",
      implementationVersion: "1.2.0",
      stage: "extraction",
      operation: "audio-metadata",
      modules: ["audiobooks"],
      formats: ["audio"],
    },
    input: z.object({ file: z.string(), filename: z.string() }),
    output: z
      .object({
        title: z.string(),
        authors: z.array(z.string()),
        subjects: z.array(z.string()),
      })
      .passthrough(),
    configuration: emptyConfig,
    async execute(input, _config, signal) {
      const { file, filename } = input as { file: string; filename: string };
      return extractLocalAudio(file, filename, signal);
    },
  });
  registry.register({
    descriptor: {
      ...descriptor,
      id: "feylore.comics.comicinfo",
      stage: "extraction",
      operation: "publication-metadata",
      modules: ["books", "comics"],
      formats: ["cbz", "cbr", "cb7"],
    },
    input: z.object({ xml: z.string(), filename: z.string() }),
    output: z
      .object({
        title: z.string(),
        authors: z.array(z.string()),
        subjects: z.array(z.string()),
      })
      .passthrough(),
    configuration: emptyConfig,
    async execute(input) {
      const { xml, filename } = input as { xml: string; filename: string };
      return parseComicInfo(xml, filename);
    },
  });
  registry.register({
    descriptor: {
      ...descriptor,
      id: "feylore.publication.filename",
      stage: "extraction",
      operation: "publication-metadata",
      modules: ["books", "comics"],
      formats: ["pdf", "cbz", "cbr", "cb7", "mobi", "azw", "azw3"],
    },
    input: z.object({ filename: z.string().min(1) }),
    output: z.object({
      title: z.string(),
      authors: z.array(z.string()),
      subjects: z.array(z.string()),
      provenance: z.literal("filename"),
      embeddedMetadata: z.literal("unavailable"),
    }),
    configuration: emptyConfig,
    async execute(input) {
      return {
        title: titleFromPath((input as { filename: string }).filename),
        authors: [],
        subjects: [],
        provenance: "filename",
        embeddedMetadata: "unavailable",
      };
    },
  });
  const namingInputSchema = z.object({
    pathTemplate: z.string(),
    titleTemplate: z.string(),
    metadata: z.record(z.string(), z.unknown()),
    moduleId: z.enum([
      "books",
      "comics",
      "audiobooks",
      "music",
      "movies",
      "tv",
      "podcasts",
    ]),
    extension: z.string(),
    renameFiles: z.boolean(),
    originalFilename: z.string(),
  });
  const naming: Capability = {
    descriptor: {
      ...descriptor,
      id: "feylore.naming.templates",
      stage: "organization",
      operation: "destination-name",
      modules: [
        "books",
        "comics",
        "audiobooks",
        "music",
        "movies",
        "tv",
        "podcasts",
      ],
      formats: [
        "epub",
        "pdf",
        "cbz",
        "cbr",
        "cb7",
        "mobi",
        "azw",
        "azw3",
        "fb2",
        "audio",
        "video",
        "companion",
      ],
    },
    input: namingInputSchema,
    output: z.object({ relativePath: z.string().min(1) }),
    configuration: emptyConfig,
    async execute(input) {
      const parsed = namingInputSchema.parse(input);
      return { relativePath: buildDestinationRelativePath(parsed) };
    },
  };
  registry.register(naming);
  return registry;
}
