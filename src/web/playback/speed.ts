import type { PlaybackItem } from "@shared/playback";

const key = "feylore.playback.spokenSpeed";
export const spokenSpeeds = [0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export function isSpoken(item: PlaybackItem | null) {
  return (
    item?.mediaKind === "audio" &&
    (item.subject.type === "audiobook" ||
      item.subject.type === "podcast_episode")
  );
}
export function readSpokenSpeed() {
  try {
    const speed = Number(localStorage.getItem(key));
    return spokenSpeeds.includes(speed) ? speed : 1;
  } catch {
    return 1;
  }
}
export function saveSpokenSpeed(speed: number) {
  try {
    localStorage.setItem(key, String(speed));
  } catch {
    /* Retain the session setting. */
  }
}
