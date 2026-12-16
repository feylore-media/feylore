import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { extractLocalAudio } from "../../dist/server/server/modules/ingest/processors/audio-input.js";

const root = ".acceptance/books-audiobooks/curated-audio";
const reportDirectory = "tests/visual-baseline/ui10-books-audiobooks";
await mkdir(reportDirectory, { recursive: true });
const manifest = JSON.parse(await readFile(`${root}/manifest.json`, "utf8"));
const report = [];
for (const item of [
  ...manifest,
  { ...manifest.find((item) => item.id === 84), filename: "84-faststart.m4b" },
]) {
  const result = await extractLocalAudio(
    `${root}/${item.filename}`,
    item.filename,
    AbortSignal.timeout(25000),
  );
  assert.equal(result.chapters.length, 2, item.filename);
  assert.equal(result.chapters[0].startSeconds, 0);
  assert.ok(
    Math.abs(result.chapters[1].startSeconds - item.chapterBoundaryMs / 1000) <
      0.02,
  );
  assert.equal(result.chapters[0].endSeconds, result.chapters[1].startSeconds);
  assert.ok(result.chapters[1].endSeconds <= result.durationSeconds);
  report.push({
    filename: item.filename,
    chapters: result.chapters,
    durationSeconds: result.durationSeconds,
  });
}
await writeFile(
  `${reportDirectory}/closure-extraction-report.json`,
  JSON.stringify(report, null, 2),
);
console.log(
  JSON.stringify({
    files: report.length,
    chapters: report.reduce((count, entry) => count + entry.chapters.length, 0),
  }),
);
