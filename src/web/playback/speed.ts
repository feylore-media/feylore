import type { PlaybackItem } from "@shared/playback";

const key = "feylore.playback.spokenSpeed";
function speedKey(userId?: string | null) {
  return userId ? `${key}.user.${userId}` : key;
}
export const spokenSpeeds = [0.5, 0.75, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export function isSpoken(item: PlaybackItem | null) {
  return (
    item?.mediaKind === "audio" &&
    (item.subject.type === "audiobook" ||
      item.subject.type === "podcast_episode")
  );
}
export function readSpokenSpeed(userId?: string | null) {
  try {
    const raw =
      localStorage.getItem(speedKey(userId)) ??
      (userId ? localStorage.getItem(key) : null);
    const speed = Number(raw);
    return spokenSpeeds.includes(speed) ? speed : 1;
  } catch {
    return 1;
  }
}
export function saveSpokenSpeed(speed: number, userId?: string | null) {
  try {
    localStorage.setItem(speedKey(userId), String(speed));
  } catch {
    /* Retain the session setting. */
  }
}
