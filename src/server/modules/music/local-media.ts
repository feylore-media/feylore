import fs from "node:fs/promises";
import path from "node:path";
import {
  MAX_EMBEDDED_ARTWORK_BYTES,
  MAX_EMBEDDED_LYRICS_CHARS,
} from "../metadata/extractors/music-tags.js";

const COVER_FILENAMES = new Set([
  "cover.jpg",
  "cover.jpeg",
  "cover.png",
  "cover.webp",
  "folder.jpg",
  "folder.jpeg",
  "folder.png",
  "folder.webp",
  "front.jpg",
  "front.jpeg",
  "front.png",
  "front.webp",
  "album.jpg",
  "album.png",
]);

const MIME_BY_EXT: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function isContainedInside(rootPath: string, candidatePath: string): boolean {
  const resolvedRoot = path.resolve(rootPath);
  const resolvedCandidate = path.resolve(candidatePath);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Safely discovers bounded local folder artwork (cover/folder/front) within
 * an authorized storage root without following symlinks outside the root.
 */
export async function discoverLocalAlbumCover(
  storageRoot: string,
  audioFilePath: string,
): Promise<{ buffer: Buffer; mediaType: string } | null> {
  const dir = path.dirname(audioFilePath);
  if (
    !isContainedInside(storageRoot, dir) &&
    path.resolve(dir) !== path.resolve(storageRoot)
  ) {
    return null;
  }
  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return null;
  }

  for (const name of entries) {
    if (!COVER_FILENAMES.has(name.toLowerCase())) continue;
    const full = path.join(dir, name);
    try {
      const real = await fs.realpath(full);
      const realRoot = await fs.realpath(storageRoot);
      if (!isContainedInside(realRoot, real)) continue;
      const stat = await fs.stat(real);
      if (
        !stat.isFile() ||
        stat.size <= 0 ||
        stat.size > MAX_EMBEDDED_ARTWORK_BYTES
      ) {
        continue;
      }
      const ext = path.extname(name).toLowerCase();
      const mediaType = MIME_BY_EXT[ext];
      if (!mediaType) continue;
      const buffer = await fs.readFile(real);
      return { buffer, mediaType };
    } catch {
      continue;
    }
  }
  return null;
}

/**
 * Safely discovers a track-matched `.lrc` (synced) or `.txt` sidecar lyric file
 * alongside an audio file, strictly bounded in size and contained within storageRoot.
 */
export async function discoverLocalTrackLyrics(
  storageRoot: string,
  audioFilePath: string,
): Promise<{ lyrics: string; lyricsSynced: boolean } | null> {
  const parsed = path.parse(audioFilePath);
  const candidates = [
    { filePath: path.join(parsed.dir, `${parsed.name}.lrc`), syncedHint: true },
    { filePath: path.join(parsed.dir, `${parsed.name}.LRC`), syncedHint: true },
  ];

  let realRoot: string;
  try {
    realRoot = await fs.realpath(storageRoot);
  } catch {
    return null;
  }

  for (const cand of candidates) {
    try {
      const real = await fs.realpath(cand.filePath);
      if (!isContainedInside(realRoot, real)) continue;
      const stat = await fs.stat(real);
      if (
        !stat.isFile() ||
        stat.size <= 0 ||
        stat.size > MAX_EMBEDDED_LYRICS_CHARS
      ) {
        continue;
      }
      const text = (await fs.readFile(real, "utf8")).trim();
      if (!text) continue;
      const synced =
        cand.syncedHint && /\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/.test(text);
      return {
        lyrics: text.slice(0, MAX_EMBEDDED_LYRICS_CHARS),
        lyricsSynced: synced,
      };
    } catch {
      continue;
    }
  }
  return null;
}
