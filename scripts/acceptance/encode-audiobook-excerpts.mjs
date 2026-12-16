import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
process.chdir(
  process.env.FEYLORE_AUDIO_FIXTURE_ROOT ??
    ".acceptance/books-audiobooks/curated-audio",
);
const parsedItems = JSON.parse(
  readFileSync("narration.json", "utf8").replace(/^\uFEFF/, ""),
);
const items = Array.isArray(parsedItems) ? parsedItems : [parsedItems];
function run(command, args) {
  const r = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 60000,
    windowsHide: true,
  });
  if (r.status !== 0) throw Error(r.stderr);
  return r.stdout;
}
const escape = (value) =>
  value.replace(/[=;#\\]/g, "\\$&").replace(/\r?\n/g, " ");
for (const item of items) {
  const duration = (index) =>
    Number(
      run("ffprobe", [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=nw=1:nk=1",
        `${item.id}-${index}.wav`,
      ]),
    );
  const first = Math.round(duration(0) * 1000),
    total = first + Math.round(duration(1) * 1000);
  const metadata = `;FFMETADATA1\ntitle=${escape(item.title)}\nartist=${escape(item.author)}\ncomposer=${escape(item.narrator)}\nalbum=${escape(item.title)}\ngenre=Audiobook\ncomment=${escape(`Locally synthesized two-part public-domain excerpt; not a complete recording. Source: ${item.source}`)}\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=${first}\ntitle=Excerpt 1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=${first}\nEND=${total}\ntitle=Excerpt 2\n`;
  writeFileSync(`${item.id}.ffmeta`, metadata);
  run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-i",
    `${item.id}-0.wav`,
    "-i",
    `${item.id}-1.wav`,
    "-i",
    `${item.id}.jpg`,
    "-f",
    "ffmetadata",
    "-i",
    `${item.id}.ffmeta`,
    "-filter_complex",
    "[0:a][1:a]concat=n=2:v=0:a=1[a]",
    "-map",
    "[a]",
    "-map",
    "2:v",
    "-map_metadata",
    "3",
    "-map_chapters",
    "3",
    "-c:a",
    "aac",
    "-b:a",
    "64k",
    "-c:v",
    "copy",
    "-disposition:v",
    "attached_pic",
    "-f",
    "ipod",
    `${item.id}.m4b`,
  ]);
  run("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-i",
    `${item.id}.m4b`,
    "-map",
    "0",
    "-c",
    "copy",
    "-movflags",
    "+faststart",
    "-f",
    "ipod",
    `${item.id}-faststart.m4b`,
  ]);
  item.durationMs = total;
  item.chapterBoundaryMs = first;
  item.filename = `${item.id}.m4b`;
  console.log(`Encoded ${item.filename}: two chapters, ${total}ms`);
}
writeFileSync("manifest.json", JSON.stringify(items, null, 2));
