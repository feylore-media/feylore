import fs from "node:fs/promises";
import path from "node:path";
import { parseFile } from "music-metadata";
import { ArchiveSafetyError } from "../archive.js";
import { titleFromPath } from "../../../../shared/subject.js";
import { audioTagsFromMetadata } from "../../metadata/extractors/audio-tags.js";
import { eligibleFormat } from "../../../../shared/media-formats.js";

export async function inspectAudio(file: string, filename: string) {
  const extension = path.extname(filename).slice(1).toLowerCase();
  if (!eligibleFormat(filename, "audiobooks"))
    throw new ArchiveSafetyError("Unsupported audio format");
  const handle = await fs.open(file, "r");
  try {
    const header = Buffer.alloc(16);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const id = header.toString("ascii");
    const valid =
      extension === "opus"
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
      module: "audiobooks",
      workType: "audiobook",
      mediaType:
        extension === "opus"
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
