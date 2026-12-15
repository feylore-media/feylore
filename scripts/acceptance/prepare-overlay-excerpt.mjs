import { readFile, writeFile } from "node:fs/promises";
import JSZip from "jszip";
const [item] = JSON.parse(
  await readFile(
    `${process.env.FEYLORE_AUDIO_FIXTURE_ROOT ?? ".acceptance/books-audiobooks/curated-audio"}/manifest.json`,
    "utf8",
  ),
);
const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const root =
  process.env.FEYLORE_AUDIO_FIXTURE_ROOT ??
  ".acceptance/books-audiobooks/curated-audio";
const corrected = root !== ".acceptance/books-audiobooks/curated-audio";
const title = corrected
  ? "Frankenstein — synchronized complete passages"
  : "Frankenstein — synchronized excerpt";
const zip = new JSZip();
zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
zip.file(
  "META-INF/container.xml",
  '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
);
zip.file(
  "content.opf",
  `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${escape(title)}</dc:title><dc:identifier id="uid">urn:feylore:acceptance:overlay:frankenstein:${corrected ? 2 : 1}</dc:identifier><dc:creator>Mary Wollstonecraft Shelley</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-12-15T00:00:00Z</meta><meta property="media:duration">${item.durationMs / 1000}</meta><meta property="media:active-class">read-along-active</meta></metadata><manifest><item id="text" href="chapter.xhtml" media-type="application/xhtml+xml" media-overlay="smil"/><item id="smil" href="overlay.smil" media-type="application/smil+xml"/><item id="audio" href="narration.m4a" media-type="audio/mp4"/><item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/></manifest><spine><itemref idref="text"/></spine></package>`,
);
zip.file(
  "chapter.xhtml",
  `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Frankenstein — synchronized excerpt</title></head><body><h1>Frankenstein</h1><p id="p1">${escape(item.chapters[0])}</p><p id="p2">${escape(item.chapters[1])}</p></body></html>`,
);
zip.file(
  "overlay.smil",
  `<smil xmlns="http://www.w3.org/ns/SMIL" version="3.0"><body><seq><par><text src="chapter.xhtml#p1"/><audio src="narration.m4a" clipBegin="0s" clipEnd="${item.chapterBoundaryMs / 1000}s"/></par><par><text src="chapter.xhtml#p2"/><audio src="narration.m4a" clipBegin="${item.chapterBoundaryMs / 1000}s" clipEnd="${item.durationMs / 1000}s"/></par></seq></body></smil>`,
);
zip.file("narration.m4a", await readFile(`${root}/${item.id}.m4b`));
zip.file("cover.jpg", await readFile(`${root}/${item.id}.jpg`));
await writeFile(
  `.acceptance/books-audiobooks/${corrected ? "synchronized-complete-passages" : "synchronized-excerpt"}.epub`,
  await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
);
