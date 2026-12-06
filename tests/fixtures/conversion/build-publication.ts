import fs from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";
import { buildTaggedMp3 } from "../audio/build-mp3.js";

export const conversionPng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  "base64",
);
/** Generated content; the only third-party asset is Abel under the adjacent OFL. */
export async function buildConversionEpub(
  title: string,
  version: 2 | 3 = 2,
  overlay = false,
) {
  const zip = new JSZip(),
    date = new Date("2026-01-01T00:00:00Z");
  const add = (name: string, data: string | Buffer) =>
    zip.file(name, data, { date, createFolders: false });
  zip.file("mimetype", "application/epub+zip", { date, compression: "STORE" });
  add(
    "META-INF/container.xml",
    '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  );
  add(
    "OPS/style.css",
    "@font-face { font-family: Fixture; src: url('font.ttf'); } body {font-family:Fixture,serif;color:#202020;} img{max-width:100%;}",
  );
  add(
    "OPS/font.ttf",
    await fs.readFile(
      path.resolve("tests/fixtures/conversion/Abel-Regular.ttf"),
    ),
  );
  add(
    "META-INF/Abel-OFL.txt",
    await fs.readFile(path.resolve("tests/fixtures/conversion/OFL.txt")),
  );
  add("OPS/image.png", conversionPng);
  for (const chapter of [1, 2])
    add(
      `OPS/ch${chapter}.xhtml`,
      `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en"><head><title>Chapter ${chapter}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body><h1 id="heading">Chapter ${chapter}</h1><p id="text">${chapter === 1 ? "First" : "Second"} chapter preserved.</p><p><a href="ch${chapter === 1 ? 2 : 1}.xhtml#text">Other chapter</a></p><p><img src="image.png" alt="Fixture image"/></p></body></html>`,
    );
  add(
    "OPS/toc.ncx",
    `<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="urn:uuid:fixture-${title}"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${title}</text></docTitle><navMap>${[1, 2].map((n) => `<navPoint id="p${n}" playOrder="${n}"><navLabel><text>Chapter ${n}</text></navLabel><content src="ch${n}.xhtml"/></navPoint>`).join("")}</navMap></ncx>`,
  );
  if (version === 3)
    add(
      "OPS/nav.xhtml",
      '<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol><li><a href="ch1.xhtml">Chapter 1</a></li><li><a href="ch2.xhtml">Chapter 2</a></li></ol></nav></body></html>',
    );
  if (overlay) {
    add("OPS/audio.mp3", buildTaggedMp3(title));
    add(
      "OPS/overlay.smil",
      '<?xml version="1.0"?><smil xmlns="http://www.w3.org/ns/SMIL" xmlns:epub="http://www.idpf.org/2007/ops" version="3.0"><body><seq epub:textref="ch1.xhtml"><par><text src="ch1.xhtml#text"/><audio src="audio.mp3" clipBegin="0s" clipEnd="1s"/></par></seq></body></smil>',
    );
  }
  add(
    "OPS/package.opf",
    `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="${version}.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:fixture-${title}</dc:identifier><dc:title>${title}</dc:title><dc:creator>Fixture Author</dc:creator><dc:language>en</dc:language><dc:description>Publication conversion fixture</dc:description>${version === 3 ? '<meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>' : ""}${overlay ? '<meta property="media:duration">00:00:01</meta><meta property="media:duration" refines="#overlay">00:00:01</meta>' : ""}</metadata><manifest><item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"${overlay ? ' media-overlay="overlay"' : ""}/><item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/><item id="css" href="style.css" media-type="text/css"/><item id="font" href="font.ttf" media-type="${version === 2 ? "application/vnd.ms-opentype" : "font/ttf"}"/><item id="image" href="image.png" media-type="image/png"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>${version === 3 ? '<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' : ""}${overlay ? '<item id="overlay" href="overlay.smil" media-type="application/smil+xml"/><item id="audio" href="audio.mp3" media-type="audio/mpeg"/>' : ""}</manifest><spine toc="ncx"><itemref idref="ch1"/><itemref idref="ch2"/></spine></package>`,
  );
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}
export function buildConversionFb2(title: string) {
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink"><description><title-info><genre>sf</genre><author><first-name>Fixture</first-name><last-name>Author</last-name></author><book-title>${title}</book-title><lang>en</lang></title-info><document-info><author><nickname>Feylore tests</nickname></author><date value="2026-01-01">2026</date><id>fixture-${title}</id><version>1.0</version></document-info></description><body><section id="first"><title><p>Chapter 1</p></title><p>First chapter preserved.</p><image l:href="#image"/></section><section id="second"><title><p>Chapter 2</p></title><p>Second chapter preserved.</p><p><a l:href="#first">First chapter</a> <a type="note" l:href="#note-1">Note</a></p></section></body><body name="notes"><section id="note-1"><title><p>Note 1</p></title><p>Note text preserved.</p></section></body><binary id="image" content-type="image/png">${conversionPng.toString("base64")}</binary></FictionBook>`,
  );
}
