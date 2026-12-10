import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { assertRoot, defaults, generate } from "./workload.js";
import { buildMinimalEpub } from "../../tests/fixtures/epub/build-minimal-epub.js";
import { buildTaggedMp3 } from "../../tests/fixtures/audio/build-mp3.js";
import { buildAvi } from "../../tests/fixtures/video/build-video.js";
import {
  ingestionGroupDefinition,
  type GroupDefinition,
} from "../../src/shared/ingestion-groups.js";

// Preparation only: no database, workers, external requests or processor execution.
export async function prepare(root: string) {
  root = assertRoot(root);
  await fs.mkdir(root, { recursive: true });
  if ((await fs.readdir(root)).length)
    throw new Error("Preparation directory must be empty");
  await fs.writeFile(
    path.join(root, ".feylore-workload-preparation.json"),
    JSON.stringify({ kind: "feylore-workload-preparation", version: 1, root }),
  );
  const files: Array<{
      path: string;
      module: string;
      size: number;
      sha256: string;
    }> = [],
    groups: GroupDefinition[] = [];
  const put = async (relative: string, module: string, bytes: Buffer) => {
    const target = path.join(root, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, bytes, { flag: "wx" });
    files.push({
      path: relative,
      module,
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    });
  };
  const modules = [
    "books",
    "comics",
    "audiobooks",
    "music",
    "movies",
    "tv",
    "podcasts",
    "ttrpg",
  ] as const;
  for (const [index, module] of modules.entries()) {
    const names =
      module === "music"
        ? ["01.mp3", "02.mp3", "03.mp3"]
        : module === "audiobooks"
          ? ["01.mp3", "02.mp3"]
          : [
              module === "comics"
                ? "issue.cbz"
                : ["movies", "tv"].includes(module)
                  ? "feature.avi"
                  : module === "podcasts"
                    ? "episode.mp3"
                    : "publication.epub",
            ];
    for (const [track, name] of names.entries()) {
      let bytes: Buffer;
      if (name.endsWith(".mp3"))
        bytes = buildTaggedMp3(`Synthetic ${module} ${track + 1}`, {
          album: `Synthetic ${module}`,
          artist: "Synthetic Artist",
          disc: 1,
          track: track + 1,
        });
      else if (name.endsWith(".avi")) bytes = buildAvi(50 + index);
      else if (name.endsWith(".cbz")) {
        const zip = new JSZip();
        zip.file(
          "page.png",
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7wAAAABJRU5ErkJggg==",
            "base64",
          ),
          { date: new Date("2000-01-01") },
        );
        bytes = await zip.generateAsync({ type: "nodebuffer" });
      } else bytes = await buildMinimalEpub({ title: `Synthetic ${module}` });
      await put(`mixed/${module}/${name}`, module, bytes);
    }
    groups.push(
      ingestionGroupDefinition.parse({
        key: `synthetic-${module}`,
        module,
        title: `Synthetic ${module}`,
        publication: "coordinated",
        artists: ["Synthetic Artist"],
        members: names.map((name) => ({
          name,
          role: "content",
          required: true,
        })),
        ...(module === "tv"
          ? {
              video: {
                showTitle: "Synthetic Show",
                seasonNumber: 1,
                episodeNumbers: [1],
              },
            }
          : {}),
        ...(module === "podcasts"
          ? { podcast: { showTitle: "Synthetic Podcast", episodeNumber: 1 } }
          : {}),
        ...(module === "ttrpg"
          ? { ttrpg: { resourceType: "adventure", system: "Synthetic System" } }
          : {}),
      }),
    );
  }
  await put(
    "optional-enhancement/publication.epub",
    "books",
    await fs.readFile(
      fileURLToPath(
        new URL(
          "../../tests/fixtures/epub/with-media-overlays.epub",
          import.meta.url,
        ),
      ),
    ),
  );
  for (const count of [100, 1000])
    await generate({
      ...defaults,
      count,
      root: path.join(root, `epub-${count}`),
    });
  const plans = {
    version: 1,
    seed: defaults.seed,
    files,
    groups,
    expectations: {
      mixed: {
        canonical: {
          book: 3,
          audiobook: 1,
          album: 1,
          track: 3,
          movie: 1,
          tv_episode: 1,
          podcast_episode: 1,
          tv_show: 1,
          tv_season: 1,
          podcast_show: 1,
        },
        contentFiles: 11,
        representations: 10,
        duplicates: 0,
        intentionalFailures: 0,
        sourceRetention: true,
      },
    },
    workloads: [
      {
        name: "epub-100",
        runner: "benchmark.ts",
        root: "epub-100",
        count: 100,
        expected: {
          published: 70,
          duplicates: 10,
          review: 10,
          unsupported: 20,
          canonicalWorks: 50,
          files: 60,
          representations: 60,
        },
      },
      {
        name: "epub-1000",
        runner: "benchmark.ts",
        root: "epub-1000",
        count: 1000,
        expected: {
          published: 700,
          duplicates: 100,
          review: 100,
          unsupported: 200,
          canonicalWorks: 500,
          files: 600,
          representations: 600,
        },
      },
      {
        name: "larger-unique",
        runner: "workload.ts",
        arguments: "--preset 10000 --mix unique --seed 42",
        generateOnly: true,
        executionRequiresVerifiedPredecessor: true,
        expected: {
          published: 10000,
          duplicates: 0,
          review: 0,
          unsupported: 0,
          canonicalWorks: 10000,
          files: 10000,
          representations: 10000,
        },
      },
      {
        name: "larger-mixed",
        runner: "workload.ts",
        arguments: "--preset 10000 --mix mixed --seed 42",
        generateOnly: true,
        executionRequiresVerifiedPredecessor: true,
        expected: {
          published: 7000,
          duplicates: 1000,
          review: 1000,
          unsupported: 2000,
          canonicalWorks: 5000,
          files: 6000,
          representations: 6000,
        },
      },
      {
        name: "grouped-music",
        source: "mixed/music",
        group: "synthetic-music",
        expected: { album: 1, track: 3, files: 3, representations: 3 },
      },
      {
        name: "mixed-modules",
        source: "mixed",
        groups: "per-module definitions above",
        expected: "expectations.mixed",
      },
      {
        name: "external-reference",
        source: "epub-100",
        storage: "external-read-only",
        policy: {
          metadata: "embedded-only",
          conversion: false,
          enhancement: false,
          retainOriginal: true,
        },
        expected: { destinationCopies: 0, sourceBytesUnchanged: true },
      },
      {
        name: "optional-conversion",
        source: "mixed/books",
        policy: { conversion: true, enhancement: false, retainOriginal: true },
        expected: { book: 1, sourceFiles: 1, derivedRepresentations: 1 },
        capability: "existing Storyteller EPUB conversion; no new format pair",
      },
      {
        name: "optional-enhancement",
        source: "optional-enhancement/publication.epub",
        fixtureProvenance: "tests/fixtures/epub/with-media-overlays.epub",
        policy: { conversion: false, enhancement: true, retainOriginal: true },
        expected: {
          book: 1,
          sourceBytesUnchanged: true,
          existingMediaOverlaysPreserved: true,
        },
        capability:
          "existing Media Overlay capability; resource/model prerequisites must be declared; unavailable is an explicit skip, not successful processing",
        heavyAlignment:
          "Use an explicitly authorized paired narration fixture through the existing Storyteller acceptance contract; this preservation fixture does not measure speech alignment",
      },
    ],
    execution: {
      database: "fresh explicitly disposable database",
      registration:
        "existing owned source, destination library, and group APIs; no raw fixture IDs",
      effectivePolicies: "capture snapshots before execution",
      hardware:
        "capture CPU, RAM, disk/filesystem, architecture, container limits and deployment",
      providerNetwork: "mocked; no live lookup sweep",
      verification:
        "compare module counts, group ordering, source/destination hashes, representation links, duplicates, stage outcomes and durable job results; enhancement child outcomes are capability dependent",
    },
  };
  await fs.writeFile(
    path.join(root, "workloads.json"),
    JSON.stringify(plans, null, 2),
  );
  return plans;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const { values } = parseArgs({ options: { root: { type: "string" } } });
  if (!values.root) throw new Error("--root required");
  const result = await prepare(values.root);
  console.log(
    JSON.stringify({
      files: result.files.length,
      workloads: result.workloads.length,
      root: values.root,
    }),
  );
}
