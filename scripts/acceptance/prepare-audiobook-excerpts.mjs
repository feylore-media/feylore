import { readFile, mkdir, open, rename, lstat } from "node:fs/promises";
import { constants } from "node:fs";
import assert from "node:assert/strict";
import path from "node:path";
import { randomUUID } from "node:crypto";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { parseOpf } from "../../dist/server/server/modules/metadata/extractors/epub-opf.js";
const ids = process.env.FEYLORE_AUDIO_FIXTURE_IDS?.split(",").map(Number) ?? [
  84, 1342, 1661, 98, 2701, 120, 1400, 345, 174, 64317,
];
if (!ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) {
  throw new Error("Fixture IDs must be positive integer Gutenberg identifiers");
}
const root = path.resolve(
  process.env.FEYLORE_AUDIO_FIXTURE_ROOT ??
    ".acceptance/books-audiobooks/curated-audio",
);
await mkdir(root, { recursive: true });

async function atomicWrite(file, bytes) {
  const temporary = path.join(root, `.fixture-${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
  } finally {
    await handle.close();
  }
  await rename(temporary, file);
}

async function readRegularFile(file) {
  const noFollow = constants.O_NOFOLLOW ?? 0;
  const handle = await open(file, constants.O_RDONLY | noFollow);
  try {
    const opened = await handle.stat();
    const pathStat = await lstat(file);
    assert.ok(
      opened.isFile() &&
        pathStat.isFile() &&
        !pathStat.isSymbolicLink() &&
        pathStat.dev === opened.dev &&
        pathStat.ino === opened.ino,
      "File changed while opening",
    );
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

async function readBoundedBody(response, maximumBytes) {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maximumBytes) {
    throw new Error("Fixture response exceeds the allowed size");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Fixture response has no body");
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        throw new Error("Fixture response exceeds the allowed size");
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

const items = [];
for (const id of ids) {
  const zip = await JSZip.loadAsync(
    await readFile(
      path.resolve(
        `.acceptance/books-audiobooks/curated-books/gutenberg-${id}.epub`,
      ),
    ),
  );
  const container = new DOMParser().parseFromString(
    await zip.file("META-INF/container.xml").async("string"),
    "application/xml",
  );
  const opfPath = container
    .getElementsByTagName("rootfile")[0]
    .getAttribute("full-path");
  const meta = parseOpf(
    await zip.file(opfPath).async("string"),
    opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/")) : "",
  );
  const paragraphs = [];
  for (const entry of meta.readingOrder.slice(1)) {
    const html = await zip.file(entry.href)?.async("string");
    if (!html) continue;
    const doc = new DOMParser().parseFromString(html, "application/xhtml+xml");
    for (const p of [...doc.getElementsByTagName("p")]) {
      const text = p.textContent.replace(/\s+/g, " ").trim();
      if (
        text.length > 100 &&
        !/gutenberg|copyright|license|^credits:|^produced by/i.test(text)
      ) {
        // Keep a complete passage: a raw character slice made the old reader
        // fixture appear to clip its final line even though rendering was sound.
        const passage =
          text.match(/^.{100,}?[.!?][”"’']?(?=\s|$)/s)?.[0] ?? text;
        paragraphs.push(passage);
      }
    }
    if (paragraphs.length >= 2) break;
  }
  if (paragraphs.length < 2) throw Error(`Missing narrative excerpt ${id}`);
  let cover;
  try {
    cover = await readRegularFile(path.join(root, `${id}.jpg`));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const response = await fetch(
      `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg`,
      { signal: AbortSignal.timeout(15000) },
    );
    if (!response.ok) throw Error("Cover unavailable");
    if (
      new URL(response.url).origin !== "https://www.gutenberg.org" ||
      !response.headers
        .get("content-type")
        ?.toLowerCase()
        .startsWith("image/jpeg")
    ) {
      throw Error("Cover response was not an allowed Gutenberg JPEG");
    }
    cover = await readBoundedBody(response, 5 * 1024 * 1024);
    if (
      cover.length < 4 ||
      cover.length > 5 * 1024 * 1024 ||
      cover[0] !== 0xff ||
      cover[1] !== 0xd8 ||
      cover[cover.length - 2] !== 0xff ||
      cover[cover.length - 1] !== 0xd9
    ) {
      throw Error("Cover response was not a bounded JPEG image");
    }
  }
  await atomicWrite(path.join(root, `${id}.jpg`), cover);
  items.push({
    id,
    title: `${meta.title} — narrated excerpts`,
    author: meta.authors.join("; "),
    source: `https://www.gutenberg.org/ebooks/${id}`,
    chapters: paragraphs.slice(0, 2),
  });
}
await atomicWrite(
  path.join(root, "narration.json"),
  JSON.stringify(items, null, 2),
);
console.log(
  `Prepared ${items.length} distinct excerpt scripts with real source artwork`,
);
