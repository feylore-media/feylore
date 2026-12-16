import assert from "node:assert/strict";
import { constants } from "node:fs";
import { mkdir, open, lstat, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import JSZip from "jszip";

// Ordinary review content is distinct from the generated 105-item stress set.
const ids = [
  84, 1342, 1661, 98, 2701, 120, 1400, 345, 174, 64317, 1232, 74, 76, 55, 16,
  768, 1260, 16328, 236, 1514, 36, 35, 215, 219,
];
const root = path.resolve(".acceptance/books-audiobooks/curated-books");
await mkdir(root, { recursive: true });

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

async function writeNewFile(file, bytes) {
  const handle = await open(file, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
  } finally {
    await handle.close();
  }
}

const manifest = [];
for (const id of ids) {
  const source = `https://www.gutenberg.org/ebooks/${id}`;
  const page = await fetch(source, { signal: AbortSignal.timeout(25000) });
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(
    html,
    /Public domain in the USA/i,
    `Review rights for ${source}`,
  );
  const file = path.join(root, `gutenberg-${id}.epub`);
  let bytes;
  try {
    bytes = await readRegularFile(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const response = await fetch(`${source}.epub3.images`, {
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(response.status, 200);
    assert.equal(
      new URL(response.url).origin,
      "https://www.gutenberg.org",
      "Unexpected EPUB download origin",
    );
    bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length >= 30 * 1024 * 1024) {
      const compact = await fetch(`${source}.epub.noimages`, {
        signal: AbortSignal.timeout(30000),
      });
      assert.equal(compact.status, 200);
      assert.equal(
        new URL(compact.url).origin,
        "https://www.gutenberg.org",
        "Unexpected compact EPUB download origin",
      );
      bytes = Buffer.from(await compact.arrayBuffer());
    }
    assert.ok(bytes.length < 30 * 1024 * 1024);
    await JSZip.loadAsync(bytes);
    try {
      await writeNewFile(file, bytes);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      // Another preparation process created the same deterministic fixture.
      bytes = await readRegularFile(file);
    }
  }
  manifest.push({
    id,
    source,
    file: path.basename(file),
    bytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    rights: "Public domain in the USA (source catalog checked)",
    downloadedAt: new Date().toISOString(),
  });
  console.log(`Prepared Gutenberg ${id}`);
  await new Promise((resolve) => setTimeout(resolve, 500));
}
await writeFile(
  path.join(root, "manifest.json"),
  JSON.stringify(manifest, null, 2),
);
