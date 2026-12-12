import { playbackChaptersSchema, type PlaybackSource } from "@shared/playback";
import type { PlaybackState } from "./context/playbackReducer";
import { offlineMarker } from "../downloads/offlineSession";

export function chapterKey(
  item: PlaybackState["currentItem"],
  index: number,
  userId?: string,
) {
  if (item?.subject.type !== "audiobook" || !item.sources[index]) return;
  try {
    const owner = item.offlineOnly
      ? localStorage.getItem(offlineMarker)?.split("/")[0]
      : userId;
    if (owner)
      return (
        "feylore.chapters." +
        JSON.stringify([
          owner,
          item.representationId,
          item.sources[index].fileId,
        ])
      );
  } catch {
    /* Device storage is optional. */
  }
}
export function personalSource(source: PlaybackSource, key?: string) {
  if (!key) return source;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return source;
    const chapters = playbackChaptersSchema.parse(JSON.parse(raw));
    return { ...source, chapters };
  } catch {
    return source;
  }
}
export function updateChapter(
  source: PlaybackSource,
  seconds: number,
  title: string | null,
) {
  if (
    !Number.isFinite(seconds) ||
    seconds < 0 ||
    (source.durationSeconds && seconds >= source.durationSeconds)
  )
    throw Error("Invalid time");
  const labels = new Map<number, string>();
  for (const chapter of source.chapters ?? [])
    labels.set(chapter.startSeconds, chapter.title);
  if (title === null) labels.delete(seconds);
  else {
    if (!title.trim() || title.trim().length > 160)
      throw Error("Invalid chapter");
    labels.set(seconds, title.trim());
  }
  return playbackChaptersSchema.parse(
    [...labels]
      .sort(([a], [b]) => a - b)
      .map(([startSeconds, title]) => ({ startSeconds, title })),
  );
}
