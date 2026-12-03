import fs from "node:fs/promises";
import path from "node:path";
import { parseFile } from "music-metadata";
import { ArchiveSafetyError } from "../archive.js";
import { titleFromPath } from "../../../../shared/subject.js";
import { audioTagsFromMetadata } from "../../metadata/extractors/audio-tags.js";
import { eligibleFormat } from "../../../../shared/media-formats.js";
import { musicTagsFromMetadata } from "../../metadata/extractors/music-tags.js";

export async function inspectAudio(
  file: string,
  filename: string,
  module: "audiobooks" | "music" = "audiobooks",
) {
  const extension = path.extname(filename).slice(1).toLowerCase();
  if (!eligibleFormat(filename, module))
    throw new ArchiveSafetyError("Unsupported audio format");
  const handle = await fs.open(file, "r");
  try {
    const header = Buffer.alloc(16);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const id = header.toString("ascii");
    const valid =
      extension === "wav"
        ? id.startsWith("RIFF") && id.slice(8, 12) === "WAVE"
        : extension === "flac"
          ? id.startsWith("fLaC")
          : extension === "aac"
            ? header[0] === 255 && (header[1]! & 0xf6) === 0xf0
            : ["opus", "ogg"].includes(extension)
              ? id.startsWith("OggS")
              : ["m4a", "m4b"].includes(extension)
                ? id.slice(4, 8) === "ftyp"
                : id.startsWith("ID3") ||
                  (header[0] === 255 && (header[1]! & 0xe0) === 0xe0);
    if (bytesRead < 12 || !valid)
      throw new ArchiveSafetyError("Invalid audio signature");
    return {
      format: "audio",
      extension,
      module,
      workType: module === "music" ? "album" : "audiobook",
      mediaType:
        extension === "wav"
          ? "audio/wav"
          : extension === "flac"
            ? "audio/flac"
            : extension === "aac"
              ? "audio/aac"
              : ["opus", "ogg"].includes(extension)
                ? "audio/ogg"
                : ["m4a", "m4b"].includes(extension)
                  ? "audio/mp4"
                  : "audio/mpeg",
    };
  } finally {
    await handle.close();
  }
}

/** Parse the authorized source directly; never register a provisional canonical File. */
export async function extractLocalAudio(
  file: string,
  filename: string,
  signal: AbortSignal,
  module: "audiobooks" | "music" = "audiobooks",
) {
  signal.throwIfAborted();
  let parsed;
  try {
    parsed = await parseFile(file, { skipCovers: true, duration: false });
  } catch {
    throw new ArchiveSafetyError("Invalid audio publication");
  }
  signal.throwIfAborted();
  if (!parsed.format.codec) throw new ArchiveSafetyError("Unknown audio codec");
  const extension = path.extname(filename).slice(1).toLowerCase();
  if (
    (extension === "opus" && !/^opus$/i.test(parsed.format.codec)) ||
    (extension === "mp3" &&
      !/^MPEG (?:1|2|2\.5) Layer 3$/.test(parsed.format.codec)) ||
    (["m4a", "m4b"].includes(extension) && !parsed.format.sampleRate)
  )
    throw new ArchiveSafetyError("Audio codec does not match approved format");
  const tags = audioTagsFromMetadata(parsed, filename);
  if (module === "music") {
    const music = musicTagsFromMetadata(parsed),
      artists = music.artists ?? (music.albumArtist ? [music.albumArtist] : []);
    return {
      ...music,
      title: music.title ?? titleFromPath(filename),
      authors: artists,
      artists,
      subjects: music.genres ?? [],
      codec: parsed.format.codec,
      provenance: "embedded.music.tags",
      titleProvenance: music.title ? "embedded.music.tags" : "filename",
      identifiers: music.musicbrainzReleaseId
        ? [{ scheme: "musicbrainz_release", value: music.musicbrainzReleaseId }]
        : [],
    };
  }
  return {
    ...tags,
    title: tags.title ?? titleFromPath(filename),
    authors: tags.authors ?? [],
    narrators: tags.narrators ?? [],
    subjects: tags.genres ?? [],
    codec: parsed.format.codec,
    sampleRate: parsed.format.sampleRate,
    provenance: "embedded.audio.tags",
    titleProvenance: tags.title ? "embedded.audio.tags" : "filename",
    identifiers: tags.asin ? [{ scheme: "asin", value: tags.asin }] : [],
  };
}
