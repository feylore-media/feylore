import fs from "node:fs/promises";
import path from "node:path";
import { parseFile } from "music-metadata";
import { ArchiveSafetyError } from "../archive.js";
import { titleFromPath } from "../../../../shared/subject.js";
import { audioTagsFromMetadata } from "../../metadata/extractors/audio-tags.js";
import { eligibleFormat } from "../../../../shared/media-formats.js";
import { musicTagsFromMetadata } from "../../metadata/extractors/music-tags.js";
import { readEmbeddedAudioArtwork } from "./audio-artwork.js";
import { readMp4Chapters } from "./mp4-chapters.js";

export async function inspectAudio(
  file: string,
  filename: string,
  module: "audiobooks" | "music" | "podcasts" = "audiobooks",
) {
  const extension = path.extname(filename).slice(1).toLowerCase();
  if (!eligibleFormat(filename, module))
    throw new ArchiveSafetyError("Unsupported audio format");
  const handle = await fs.open(file, "r");
  try {
    const header = Buffer.alloc(16);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    const id = header.toString("ascii");
    if (bytesRead < 12) throw new ArchiveSafetyError("Invalid audio signature");
    if (id.startsWith("ID3")) {
      if (header.subarray(6, 10).some((b) => b > 127))
        throw new ArchiveSafetyError("Invalid audio tag size");
      const length =
        header[6]! * 2097152 +
        header[7]! * 16384 +
        header[8]! * 128 +
        header[9]!;
      if (length > 16 * 1024 * 1024 || length + 10 > (await handle.stat()).size)
        throw new ArchiveSafetyError("Audio metadata size limit");
      // ADTS streams can carry an ID3 prefix. Check the frame itself
      // without reading the tag body or accepting a tagged MP3 as AAC.
      if (extension === "aac") {
        const footer = header[3] === 4 && header[5]! & 0x10 ? 10 : 0;
        const frame = await handle.read(header, 0, 7, 10 + length + footer);
        if (frame.bytesRead !== 7)
          throw new ArchiveSafetyError("Invalid audio signature");
      }
    }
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
    if (!valid) throw new ArchiveSafetyError("Invalid audio signature");
    return {
      format: "audio",
      extension,
      module,
      workType:
        module === "music"
          ? "album"
          : module === "podcasts"
            ? "podcast_episode"
            : "audiobook",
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
  module: "audiobooks" | "music" | "podcasts" = "audiobooks",
) {
  signal.throwIfAborted();
  let parsed;
  try {
    parsed = await parseFile(file, {
      skipCovers: true,
      duration: false,
      includeChapters: true,
    });
  } catch {
    throw new ArchiveSafetyError("Invalid audio publication");
  }
  signal.throwIfAborted();
  if (!parsed.format.codec) throw new ArchiveSafetyError("Unknown audio codec");
  const extension = path.extname(filename).slice(1).toLowerCase();
  if (
    (extension === "aac" && !/^AAC$/i.test(parsed.format.codec)) ||
    (extension === "opus" && !/^opus$/i.test(parsed.format.codec)) ||
    (extension === "mp3" &&
      !/^MPEG (?:1|2|2\.5) Layer 3$/.test(parsed.format.codec)) ||
    (["m4a", "m4b"].includes(extension) && !parsed.format.sampleRate)
  )
    throw new ArchiveSafetyError("Audio codec does not match approved format");
  const tags = audioTagsFromMetadata(parsed, filename);
  const artwork = await readEmbeddedAudioArtwork(file, filename, signal);
  if ((parsed.format.chapters?.length ?? 0) > 10000)
    throw new ArchiveSafetyError("Audio chapter limit");
  const mp4 = ["m4a", "m4b"].includes(extension)
    ? await readMp4Chapters(file, signal)
    : null;
  if (mp4) tags.durationSeconds = mp4.durationSeconds;
  const chapters = mp4
    ? mp4.chapters
    : (parsed.format.chapters ?? []).flatMap((c) => {
        const scale = c.timeScale ?? 1,
          startSeconds = c.start / scale,
          endSeconds = c.end === undefined ? undefined : c.end / scale;
        return scale > 0 &&
          Number.isFinite(startSeconds) &&
          startSeconds >= 0 &&
          (endSeconds === undefined ||
            (Number.isFinite(endSeconds) && endSeconds >= startSeconds))
          ? [
              {
                title: c.title,
                startSeconds,
                ...(endSeconds === undefined ? {} : { endSeconds }),
              },
            ]
          : [];
      });
  if (module === "podcasts") {
    const common = parsed.common;
    const date = common.date ?? (common.year ? String(common.year) : undefined);
    return {
      ...tags,
      title: tags.title ?? titleFromPath(filename),
      authors: tags.authors ?? [],
      subjects: tags.genres ?? [],
      artwork,
      chapters,
      showTitle: common.tvShow ?? common.album,
      episodeNumber: common.tvEpisode ?? common.track.no ?? undefined,
      seasonNumber: common.tvSeason ?? common.disk.no ?? undefined,
      publishedAt:
        date && Number.isFinite(Date.parse(date))
          ? new Date(date).toISOString()
          : undefined,
      codec: parsed.format.codec,
      provenance: "embedded.podcast.tags",
      titleProvenance: tags.title ? "embedded" : "filename",
    };
  }
  if (module === "music") {
    const music = musicTagsFromMetadata(parsed),
      artists = music.artists ?? (music.albumArtist ? [music.albumArtist] : []);
    return {
      ...music,
      artwork,
      chapters,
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
    album: parsed.common.album,
    albumArtist: parsed.common.albumartist,
    artwork,
    chapters,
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
