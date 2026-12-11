import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import JSZip from "jszip";
import { buildMinimalEpub } from "../../tests/fixtures/epub/build-minimal-epub.js";

export const presets = [10, 100, 1000, 10000, 50000, 100000] as const;
export interface WorkloadOptions {
  root: string;
  count: number;
  seed: number;
  minBytes: number;
  maxBytes: number;
  maxChapters: number;
  depth: number;
  fanout: number;
  mix?: "mixed" | "unique";
}
export interface WorkloadEntry {
  index: number;
  path: string;
  kind: string;
  identity: string;
  editionOf?: number;
  duplicateOf?: number;
  representationOf?: number;
  ambiguousGroup?: string;
  expected: "published" | "unsupported" | "ambiguous";
  size: number;
  sha256: string;
  expandedContentBytes: number;
  chapters: number;
}
export const defaults = {
  count: 10,
  seed: 42,
  minBytes: 4096,
  maxBytes: 65536,
  maxChapters: 8,
  depth: 2,
  fanout: 10,
};
const xml = (v: string) =>
  v
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const date = new Date("2000-01-01T00:00:00.000Z");
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const repo = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
export function assertRoot(root: string) {
  const r = path.resolve(root),
    rel = path.relative(repo, r);
  if (!rel.startsWith("..") && !path.isAbsolute(rel))
    throw new Error("Workload media must be outside the repository");
  if (path.dirname(r) === r)
    throw new Error("Dedicated workload directory required");
  return r;
}
function random(seed: number) {
  let n = seed >>> 0;
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return n / 4294967296;
  };
}
function isbn(n: number) {
  const base = "978" + String(n % 1000000000).padStart(9, "0");
  const sum = [...base].reduce((s, c, i) => s + Number(c) * (i % 2 ? 3 : 1), 0);
  return base + ((10 - (sum % 10)) % 10);
}
export function estimateBytes(
  options: Pick<WorkloadOptions, "count" | "maxBytes" | "maxChapters">,
) {
  const media =
    options.count * (options.maxBytes + options.maxChapters * 512 + 8192);
  return {
    sourceUpperBound: media,
    sourceAndManagedUpperBound: media * 2,
    planningBudget: media * 2 + options.count * 256 * 1024,
  };
}
export async function* manifest(root: string): AsyncGenerator<WorkloadEntry> {
  const stream = createReadStream(path.join(root, "manifest.jsonl"));
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines)
      if (line) yield JSON.parse(line) as WorkloadEntry;
  } finally {
    lines.close();
    stream.destroy();
  }
}

async function publication(options: WorkloadOptions, index: number) {
  const slot = options.mix === "unique" ? 0 : index % 10,
    group = options.mix === "unique" ? index : Math.floor(index / 10),
    family = [0, 2, 3, 8].includes(slot) ? 0 : slot === 5 ? 4 : slot;
  const edition = slot === 2 ? 2 : family;
  const randomValue = random(
    options.seed + group * 7919 + (slot === 3 ? 0 : slot) * 17,
  );
  const title = `Synthetic ${options.seed} work ${group}-${family}${slot === 2 ? " edition 2" : ""}`;
  const authors = [`Synthetic Author ${group % 97}`];
  const key = `${options.seed}:${group}:${edition}`;
  const noIdentifier = slot === 4 || slot === 5;
  const identifier = noIdentifier
    ? undefined
    : isbn((options.seed % 9000) * 100000 + group * 10 + edition);
  const target =
      options.minBytes +
      Math.floor(randomValue() * (options.maxBytes - options.minBytes + 1)),
    chapters = 1 + Math.floor(randomValue() * options.maxChapters);
  const base = await buildMinimalEpub({
    title: xml(title),
    authors: authors.map(xml),
    isbn: identifier,
  });
  const zip = await JSZip.loadAsync(base);
  zip.remove("chapter.xhtml");
  zip.file("mimetype", "application/epub+zip", { compression: "STORE", date });
  const words = [
    "library",
    "chapter",
    "river",
    "starlight",
    "journey",
    "fiction",
    "forest",
    "archive",
    "page",
    "winter",
    "music",
    "copper",
    "story",
    "reader",
    "harbor",
    "dawn",
  ];
  let remaining = target;
  const items: string[] = [],
    spine: string[] = [],
    links: string[] = [];
  for (let c = 0; c < chapters; c++) {
    const size = Math.ceil(remaining / (chapters - c));
    remaining -= size;
    let text = "";
    while (text.length < size)
      text += words[Math.floor(randomValue() * words.length)] + " ";
    const href = `text/chapter-${c + 1}.xhtml`;
    zip.file(
      href,
      `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${xml(title)} ${c + 1}</title></head><body><h1>Chapter ${c + 1}</h1><p>${text.slice(0, size)}</p></body></html>`,
    );
    items.push(
      `<item id="c${c}" href="${href}" media-type="application/xhtml+xml"/>`,
    );
    spine.push(`<itemref idref="c${c}"/>`);
    links.push(`<li><a href="${href}">Chapter ${c + 1}</a></li>`);
  }
  zip.file(
    "nav.xhtml",
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>${links.join("")}</ol></nav></body></html>`,
  );
  items.push(
    '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
  );
  if (index % 3 === 0) {
    zip.file(
      "cover.svg",
      `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="hsl(${(group * 47) % 360} 40% 30%)"/><text x="40" y="100" fill="white" font-size="24">Synthetic ${group}</text></svg>`,
    );
    items.push(
      '<item id="cover" href="cover.svg" media-type="image/svg+xml" properties="cover-image"/>',
    );
  }
  let opf = (await zip.file("content.opf")!.async("string"))
    .replace('id="isbn-id"', 'id="uid"')
    .replace("test-id", `synthetic-${options.seed}-${index}`);
  opf = opf
    .replace(
      "<dc:language>en</dc:language>",
      `<dc:language>${["en", "fr", "de"][group % 3]}</dc:language><dc:publisher>Synthetic Press ${group % 11}</dc:publisher><dc:date>2000-01-01</dc:date><meta property="dcterms:modified">2000-01-01T00:00:00Z</meta>`,
    )
    .replace(
      /<manifest>[\s\S]*?<\/manifest>/,
      `<manifest>${items.join("")}</manifest>`,
    )
    .replace(/<spine>[\s\S]*?<\/spine>/, `<spine>${spine.join("")}</spine>`);
  zip.file("content.opf", opf);
  if (slot === 9) zip.file("../unsafe.txt", "intentional unsafe archive");
  for (const entry of Object.values(zip.files)) entry.date = date;
  const bytes =
    slot === 6
      ? Buffer.from("Intentional malformed EPUB fixture")
      : await zip.generateAsync({
          type: "nodebuffer",
          compression: "DEFLATE",
          compressionOptions: { level: 6 },
          platform: "UNIX",
        });
  return { bytes, key, chapters, target };
}
export async function generate(input: WorkloadOptions) {
  const options = { ...input, root: assertRoot(input.root) };
  if (
    !Object.values(options)
      .filter((v) => typeof v === "number")
      .every((v) => Number.isSafeInteger(v)) ||
    options.seed < 0 ||
    options.seed > 0xffffffff ||
    !Number.isInteger(options.count) ||
    options.count < 1 ||
    options.count > 100000 ||
    options.minBytes < 1 ||
    options.maxBytes < options.minBytes ||
    options.maxBytes > 8 * 1024 * 1024 ||
    options.maxChapters < 1 ||
    options.maxChapters > 100 ||
    options.depth < 0 ||
    options.depth > 6 ||
    options.fanout < 1 ||
    options.fanout > 1000 ||
    (options.mix !== undefined && !["mixed", "unique"].includes(options.mix))
  )
    throw new Error("Invalid workload limits");
  await fs.mkdir(options.root, { recursive: true });
  if ((await fs.readdir(options.root)).length)
    throw new Error("Workload directory must be empty");
  const disk = await fs.statfs(options.root);
  if (disk.bavail * disk.bsize < estimateBytes(options).sourceUpperBound)
    throw new Error("Insufficient free disk for conservative source estimate");
  await fs.writeFile(
    path.join(options.root, ".synthetic-epub-workload.json"),
    JSON.stringify(
      {
        kind: "feylore-synthetic-epub",
        version: 1,
        root: options.root,
        options,
        estimate: estimateBytes(options),
      },
      null,
      2,
    ),
  );
  const out = await fs.open(path.join(options.root, "manifest.jsonl"), "wx");
  let total = 0;
  try {
    for (let i = 0; i < options.count; i++) {
      const slot = options.mix === "unique" ? 0 : i % 10,
        group = options.mix === "unique" ? i : Math.floor(i / 10),
        base = group * 10;
      const directories = Array.from(
        { length: options.depth },
        (_, level) =>
          "d" +
          (Math.floor(group / Math.pow(options.fanout, level)) %
            options.fanout),
      );
      const relative = path.posix.join(
          "media",
          ...directories,
          `item-${String(i).padStart(5, "0")}.epub`,
        ),
        full = path.join(options.root, relative);
      await fs.mkdir(path.dirname(full), { recursive: true });
      let built = await publication(options, slot === 3 ? base : i);
      if (slot === 3) {
        const source = [
          ...directories,
          `item-${String(base).padStart(5, "0")}.epub`,
        ];
        built = {
          ...built,
          bytes: await fs.readFile(path.join(options.root, "media", ...source)),
        };
      }
      await fs.writeFile(full, built.bytes, { flag: "wx" });
      total += built.bytes.length;
      const entry: WorkloadEntry = {
        index: i,
        path: relative,
        kind: [
          "work",
          "work",
          "edition",
          "duplicate",
          "ambiguous-base",
          "ambiguous-variant",
          "malformed",
          "work",
          "representation",
          "unsafe",
        ][slot]!,
        identity:
          slot === 2
            ? `${options.seed}:${group}:2`
            : slot === 3 || slot === 8
              ? `${options.seed}:${group}:0`
              : slot === 5
                ? `${options.seed}:${group}:4`
                : built.key,
        ...(slot === 2 ? { editionOf: base } : {}),
        ...(slot === 3 ? { duplicateOf: base } : {}),
        ...(slot === 8 ? { representationOf: base } : {}),
        ...([4, 5].includes(slot)
          ? { ambiguousGroup: `${options.seed}:${group}:4` }
          : {}),
        expected: [6, 9].includes(slot)
          ? "unsupported"
          : [4, 5].includes(slot)
            ? "ambiguous"
            : "published",
        size: built.bytes.length,
        sha256: hash(built.bytes),
        expandedContentBytes: built.target,
        chapters: built.chapters,
      };
      await out.writeFile(JSON.stringify(entry) + "\n");
    }
  } finally {
    await out.close();
  }
  return {
    root: options.root,
    count: options.count,
    bytes: total,
    estimate: estimateBytes(options),
  };
}
export async function cleanup(root: string) {
  const resolved = assertRoot(root);
  const marker = JSON.parse(
    await fs.readFile(
      path.join(resolved, ".synthetic-epub-workload.json"),
      "utf8",
    ),
  );
  if (marker.kind !== "feylore-synthetic-epub" || marker.root !== resolved)
    throw new Error("Workload ownership marker mismatch");
  const parents = new Set<string>();
  for await (const entry of manifest(resolved)) {
    const full = path.resolve(resolved, entry.path);
    if (!full.startsWith(resolved + path.sep))
      throw new Error("Unsafe manifest path");
    const actual = await fs.realpath(full);
    if (!actual.startsWith((await fs.realpath(resolved)) + path.sep))
      throw new Error("Unsafe workload link");
    if (
      (await fs.stat(full)).size !== entry.size ||
      hash(await fs.readFile(full)) !== entry.sha256
    )
      throw new Error("Workload file changed; refusing cleanup");
  }
  for await (const entry of manifest(resolved)) {
    const full = path.resolve(resolved, entry.path);
    await fs.unlink(full);
    let dir = path.dirname(full);
    while (dir !== resolved) {
      parents.add(dir);
      dir = path.dirname(dir);
    }
  }
  for (const dir of [...parents].sort((a, b) => b.length - a.length))
    await fs.rmdir(dir);
  await fs.unlink(path.join(resolved, "manifest.jsonl"));
  await fs.unlink(path.join(resolved, ".synthetic-epub-workload.json"));
  await fs.rmdir(resolved);
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const { values } = parseArgs({
    options: {
      root: { type: "string" },
      preset: { type: "string", default: "10" },
      seed: { type: "string", default: "42" },
      "min-bytes": { type: "string", default: "4096" },
      "max-bytes": { type: "string", default: "65536" },
      chapters: { type: "string", default: "8" },
      depth: { type: "string", default: "2" },
      fanout: { type: "string", default: "10" },
      cleanup: { type: "boolean" },
      estimate: { type: "boolean" },
      mix: { type: "string", default: "mixed" },
    },
  });
  const count = Number(values.preset);
  if (!presets.includes(count as (typeof presets)[number]))
    throw new Error("Use preset 10,100,1000,10000,50000,100000");
  const root =
    values.root ??
    path.join(os.tmpdir(), "feylore-workloads", `epub-${count}-${values.seed}`);
  if (values.estimate) {
    console.log(
      JSON.stringify(
        estimateBytes({
          count,
          maxBytes: Number(values["max-bytes"]),
          maxChapters: Number(values.chapters),
        }),
        null,
        2,
      ),
    );
  } else if (values.cleanup) {
    await cleanup(root);
    console.log("Owned workload removed");
  } else
    console.log(
      JSON.stringify(
        await generate({
          root,
          count,
          seed: Number(values.seed),
          minBytes: Number(values["min-bytes"]),
          maxBytes: Number(values["max-bytes"]),
          maxChapters: Number(values.chapters),
          depth: Number(values.depth),
          fanout: Number(values.fanout),
          mix: values.mix as WorkloadOptions["mix"],
        }),
        null,
        2,
      ),
    );
}
