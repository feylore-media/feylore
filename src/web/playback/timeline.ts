import type { PlaybackLocator, PlaybackSource } from "@shared/playback";
import {
  isPlaybackComplete,
  resolvePlaybackResumePosition,
} from "@shared/playback";

export function timeline(sources: PlaybackSource[]) {
  let duration = 0;
  const offsets: number[] = [];
  for (const source of sources) {
    const seconds = source.durationSeconds;
    if (!seconds || !Number.isFinite(seconds) || seconds < 0) return null;
    offsets.push(duration);
    duration += seconds;
  }
  return { offsets, duration };
}

// Known lengths use work-relative seconds. A trackIndex explicitly signals
// file-relative seconds instead, even if a later scan fills in the lengths.
export function resumePoint(
  sources: PlaybackSource[],
  locator?: PlaybackLocator | null,
) {
  const start = { index: 0, seconds: 0 };
  if (!locator || locator.completed) return start;
  if (locator.trackIndex !== undefined) {
    return sources[locator.trackIndex]
      ? { index: locator.trackIndex, seconds: locator.positionSeconds }
      : start;
  }
  const work = sources.length > 1 ? timeline(sources) : null;
  // A short last part can start after 97% of the total runtime.
  const seconds =
    work && locator.completed === false
      ? locator.positionSeconds
      : resolvePlaybackResumePosition(locator);
  if (!work) return { index: 0, seconds };
  if (seconds >= work.duration) return start;
  let index = work.offsets.length - 1;
  while (index > 0 && work.offsets[index]! > seconds) index--;
  return { index, seconds: seconds - work.offsets[index]! };
}

export function progressLocator(
  sources: PlaybackSource[],
  index: number,
  seconds: number,
  duration: number | null,
  ended: boolean,
): PlaybackLocator {
  const work = sources.length > 1 ? timeline(sources) : null;
  const local = sources.length > 1 && !work;
  const positionSeconds = (work?.offsets[index] ?? 0) + seconds;
  const durationSeconds = work?.duration ?? duration ?? undefined;
  const completed =
    ended ||
    (index === sources.length - 1 &&
      isPlaybackComplete(positionSeconds, durationSeconds));
  return {
    kind: "playback",
    positionSeconds: completed ? 0 : positionSeconds,
    durationSeconds,
    ...(local && !completed ? { trackIndex: index } : {}),
    completed,
  };
}

export function chapterStops(sources: PlaybackSource[]) {
  return sources.flatMap((source, index) => {
    const chapters = [...(source.chapters ?? [])]
      .filter(
        (c) =>
          !source.durationSeconds || c.startSeconds < source.durationSeconds,
      )
      .sort((a, b) => a.startSeconds - b.startSeconds)
      .filter(
        (c, i, all) => i === 0 || c.startSeconds !== all[i - 1]?.startSeconds,
      );
    if (
      (sources.length > 1 || chapters.length) &&
      chapters[0]?.startSeconds !== 0
    ) {
      chapters.unshift({ title: "", startSeconds: 0 });
    }
    return chapters.map((c) => ({
      index,
      seconds: c.startSeconds,
      title: c.title.trim(),
    }));
  });
}
