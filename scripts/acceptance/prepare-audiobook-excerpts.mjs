import { readFile, writeFile, mkdir } from "node:fs/promises";
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";
import { parseOpf } from "../../dist/server/server/modules/metadata/extractors/epub-opf.js";
const ids = [84, 1342, 1661, 98, 2701, 120, 1400, 345, 174, 64317];
const root = ".acceptance/books-audiobooks/curated-audio";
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
      if (text.length > 100 && !/gutenberg|copyright|license/i.test(text))
        paragraphs.push(text.slice(0, 240));
    }
    if (paragraphs.length >= 2) break;
  }
  if (paragraphs.length < 2) throw Error(`Missing narrative excerpt ${id}`);
  const response = await fetch(
    `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg`,
    { signal: AbortSignal.timeout(15000) },
  );
  if (!response.ok) throw Error("Cover unavailable");
  await writeFile(
    `${root}/${id}.jpg`,
    Buffer.from(await response.arrayBuffer()),
  );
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
