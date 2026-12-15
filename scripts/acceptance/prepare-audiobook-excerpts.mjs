import { readFile, writeFile, mkdir } from "node:fs/promises";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { parseOpf } from "../../dist/server/server/modules/metadata/extractors/epub-opf.js";
const ids = process.env.FEYLORE_AUDIO_FIXTURE_IDS?.split(",").map(Number) ?? [
  84, 1342, 1661, 98, 2701, 120, 1400, 345, 174, 64317,
];
const root =
  process.env.FEYLORE_AUDIO_FIXTURE_ROOT ??
  ".acceptance/books-audiobooks/curated-audio";
await mkdir(root, { recursive: true });
const items = [];
for (const id of ids) {
  const zip = await JSZip.loadAsync(
    await readFile(
      `.acceptance/books-audiobooks/curated-books/gutenberg-${id}.epub`,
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
    cover = await readFile(
      `.acceptance/books-audiobooks/curated-audio/${id}.jpg`,
    );
  } catch {
    const response = await fetch(
      `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg`,
      { signal: AbortSignal.timeout(15000) },
    );
    if (!response.ok) throw Error("Cover unavailable");
    cover = Buffer.from(await response.arrayBuffer());
  }
  await writeFile(`${root}/${id}.jpg`, cover);
  items.push({
    id,
    title: `${meta.title} — narrated excerpts`,
    author: meta.authors.join("; "),
    source: `https://www.gutenberg.org/ebooks/${id}`,
    chapters: paragraphs.slice(0, 2),
  });
}
await writeFile(`${root}/narration.json`, JSON.stringify(items, null, 2));
console.log(
  `Prepared ${items.length} distinct excerpt scripts with real source artwork`,
);
