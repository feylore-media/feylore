import path from "node:path";
import { buildTaggedMp3 } from "../fixtures/audio/build-mp3.js";
import { buildMinimalEpub } from "../fixtures/epub/build-minimal-epub.js";
import { buildAvi } from "../fixtures/video/build-video.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  MEDIA_FORMATS,
  eligibleFormat,
} from "../../src/shared/media-formats.js";
import fs from "node:fs/promises";
const domains = [
  ["audiobook", "audiobook", "audiobooks", "audiobook"],
  ["audiobook", "podcasts", "podcasts", "podcast_episode"],
  ["music", "music", "music/albums", "album"],
  ["movies", "movies", "movies", "movie"],
  ["tv", "tv", "tv", "tv_episode"],
  ["book", "ttrpg", "books", "book"],
] as const;

// The default fixtures run in CI without codecs. The opt-in matrix also
// exercises real container headers, tags and muxer output for every AV format.
export const mediaCases = domains.flatMap(
  ([content, domain, route, workType]) => {
    const extensions = domain === "ttrpg" ? ["epub", "pdf"] : ["fixture"];
    if (process.env.FEYLORE_TEST_FFMPEG === "1" && domain !== "ttrpg") {
      const module = domain === "audiobook" ? "audiobooks" : domain;
      for (const { id } of MEDIA_FORMATS)
        if (eligibleFormat("sample." + id, module)) extensions.push(id);
    }
    return extensions.map((ext) => ({ content, domain, route, workType, ext }));
  },
);

async function encodeSample(
  full: string,
  title: string,
  video: boolean,
  ext: string,
) {
  const options: Record<string, string[]> = {
    avi: ["-c:v", "mpeg4"],
    webm: ["-c:v", "libvpx"],
    m4v: ["-c:v", "libx264", "-f", "mp4"],
    m4b: ["-c:a", "aac", "-f", "ipod"],
    aac: ["-write_id3v2", "1"],
    opus: ["-c:a", "libopus"],
    ogg: ["-c:a", "libvorbis"],
  };
  await promisify(execFile)(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      video
        ? "color=c=blue:s=160x90:r=10:d=2"
        : "sine=frequency=510:duration=2",
      "-threads",
      "1",
      "-metadata",
      "title=" + title,
      "-metadata",
      "album=" + title,
      "-metadata",
      "track=1",
      "-metadata",
      "artist=Fixture",
      ...(options[ext] ?? (video ? ["-c:v", "libx264"] : [])),
      full,
    ],
    { timeout: 10000 },
  );
  return fs.readFile(full);
}

export async function writeMediaSample(
  root: string,
  title: string,
  domain: (typeof domains)[number][1],
  ext: string,
  variant = 0,
) {
  const video = domain === "tv" || domain === "movies";
  const suffix =
    domain === "tv" ? ".S01E02" : domain === "movies" ? " (2026)" : "";
  const extension = ext === "fixture" ? (video ? "avi" : "mp3") : ext;
  const name = title + "/" + title + suffix + "." + extension;
  const full = path.join(root, name);
  await fs.mkdir(path.dirname(full));
  if (ext !== "fixture" && domain !== "ttrpg") {
    return { name, full, bytes: await encodeSample(full, title, video, ext) };
  }
  // Each ingestion path creates a different work. Reusing identical frames
  // under different TV titles correctly routes the second work to review.
  const bytes = video
    ? buildAvi((domain === "tv" ? 42 : 17) + variant)
    : ext === "pdf"
      ? Buffer.from("%PDF-1.4\n" + title + "\n%%EOF")
      : ext === "epub"
        ? await buildMinimalEpub({ title })
        : buildTaggedMp3(title, { album: title, track: 1, disc: 1 });
  await fs.writeFile(full, bytes);
  return { name, full, bytes };
}
