import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import JSZip from "jszip";

const output = path.resolve(".acceptance/books-audiobooks/fixtures");
const sourceDir = path.resolve(".acceptance/books-audiobooks/media");
const cover = await readFile(path.join(sourceDir, "alice-cover.png"));
const narration = await readFile(path.join(sourceDir, "alice-narration.wav"));
await mkdir(output, { recursive: true });

const chapters = [
  {
    file: "chapter-01.xhtml",
    title: "Down the Rabbit-Hole",
    text: [
      "Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do. Once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it. And what is the use of a book, thought Alice, without pictures or conversations?",
      "So she was considering in her own mind whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her.",
      "There was nothing very remarkable in that; nor did Alice think it so very unusual to hear the Rabbit say to itself, Oh dear! Oh dear! I shall be late! But when the Rabbit actually took a watch out of its waistcoat-pocket and looked at it, Alice started to her feet. She had never before seen a rabbit with either a waistcoat-pocket or a watch.",
    ],
  },
  {
    file: "chapter-02.xhtml",
    title: "The Pool of Tears",
    text: [
      "Curiouser and curiouser! cried Alice. She was so much surprised that for the moment she quite forgot how to speak good English. She opened the little door with the golden key and found a passage that led into a garden more beautiful than she had ever imagined.",
      "Alice wished to find a way through the small door. The garden seemed near enough to touch, yet the way was closed to her. She sat down and began to wonder what might happen next.",
    ],
  },
];
const xhtml = (title, paragraphs) =>
  `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${title}</title></head><body><h1>${title}</h1>${paragraphs.map((text) => `<p>${text}</p>`).join("")}</body></html>`;
const files = [];
for (let i = 1; i <= 105; i++) {
  const edition = String(i).padStart(3, "0");
  const title =
    i === 1
      ? "Alice's Adventures in Wonderland"
      : `Alice's Adventures in Wonderland — Acceptance Copy ${edition}`;
  const zip = new JSZip();
  zip.file("mimetype", "application/epub+zip", { compression: "STORE" });
  zip.file(
    "META-INF/container.xml",
    `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  );
  zip.file(
    "OEBPS/nav.xhtml",
    `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><h1>Contents</h1><ol>${chapters.map((chapter, n) => `<li><a href="${chapter.file}">${chapter.title}</a></li>`).join("")}</ol></nav></body></html>`,
  );
  for (const chapter of chapters)
    zip.file(`OEBPS/${chapter.file}`, xhtml(chapter.title, chapter.text));
  zip.file("OEBPS/images/cover.png", cover);
  const chapterItems = chapters
    .map(
      (chapter, index) =>
        `<item id="chapter-${index + 1}" href="${chapter.file}" media-type="application/xhtml+xml"/>`,
    )
    .join("");
  const chapterRefs = chapters
    .map((_, index) => `<itemref idref="chapter-${index + 1}"/>`)
    .join("");
  zip.file(
    "OEBPS/content.opf",
    `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="book-id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="book-id">urn:feylore:acceptance:alice:${edition}</dc:identifier><dc:title>${title}</dc:title><dc:creator id="author">Lewis Carroll</dc:creator><meta refines="#author" property="role" scheme="marc:relators">aut</meta><dc:language>en</dc:language><meta property="dcterms:modified">2026-12-14T00:00:00Z</meta><dc:source>https://www.gutenberg.org/ebooks/11</dc:source><dc:description>Two chapter public-domain reading sample. Acceptance copy ${edition}.</dc:description><meta property="belongs-to-collection" id="series">Alice's Adventures in Wonderland</meta><meta refines="#series" property="collection-type">series</meta><meta refines="#series" property="group-position">${i}</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cover" href="images/cover.png" media-type="image/png" properties="cover-image"/>${chapterItems}</manifest><spine>${chapterRefs}</spine></package>`,
  );
  const bytes = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  const filename = `alice-reader-${edition}.epub`;
  await writeFile(path.join(output, filename), bytes);
  files.push({ filename, bytes: bytes.length });
}

function frame(id, payload) {
  const header = Buffer.alloc(10);
  header.write(id, 0, "ascii");
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload]);
}
function textFrame(id, value) {
  return frame(
    id,
    Buffer.concat([Buffer.from([0]), Buffer.from(value, "utf8")]),
  );
}
function synchsafe(n) {
  return Buffer.from([
    (n >> 21) & 127,
    (n >> 14) & 127,
    (n >> 7) & 127,
    n & 127,
  ]);
}
const apic = frame(
  "APIC",
  Buffer.concat([
    Buffer.from([0]),
    Buffer.from("image/png\0", "ascii"),
    Buffer.from([3, 0]),
    cover,
  ]),
);
const id3Body = Buffer.concat([
  textFrame("TIT2", "Alice's Adventures in Wonderland"),
  textFrame("TALB", "Alice's Adventures in Wonderland"),
  textFrame("TPE1", "Lewis Carroll"),
  textFrame("TCOM", "Microsoft Zira"),
  textFrame(
    "TXXX",
    Buffer.from([0, ...Buffer.from("Narrator\0Microsoft Zira", "utf8")]),
  ),
  apic,
]);
const id3 = Buffer.concat([
  Buffer.from("ID3"),
  Buffer.from([3, 0, 0]),
  synchsafe(id3Body.length),
  id3Body,
]);
const wavChunkHeader = Buffer.alloc(8);
wavChunkHeader.write("id3 ", 0, "ascii");
wavChunkHeader.writeUInt32LE(id3.length, 4);
const wavBody = Buffer.concat([narration.subarray(12), wavChunkHeader, id3]);
const wavHeader = Buffer.alloc(12);
wavHeader.write("RIFF", 0, "ascii");
wavHeader.writeUInt32LE(wavBody.length + 4, 4);
wavHeader.write("WAVE", 8, "ascii");
const audiobook = Buffer.concat([wavHeader, wavBody]);
const audioPath = path.join(output, "alice-audiobook.wav");
await writeFile(audioPath, audiobook);
await writeFile(
  path.join(output, "fixture-manifest.json"),
  JSON.stringify(
    {
      fixtureSet: "books-audiobooks-acceptance-v1",
      workSource:
        "Project Gutenberg ebook 11 (public domain; repository MOBI/AZW3 source fixture)",
      cover: "Original acceptance illustration; no third-party artwork",
      audiobook:
        "Local Microsoft Zira SAPI narration of the public-domain sample excerpt",
      epubCount: files.length,
      files,
      audiobookFile: {
        filename: path.basename(audioPath),
        bytes: audiobook.length,
      },
    },
    null,
    2,
  ),
);
console.log(
  `Wrote ${files.length} EPUB acceptance copies and ${audiobook.length} byte narrated WAV with embedded cover to ${output}`,
);
