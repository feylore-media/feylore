import { playbackLocatorSchema, type PlaybackLocator } from "@shared/playback";

// Keep the locator at the root so older downloads remain readable.
const key = (id: string) => "feylore.download.position." + id;
const eventName = "feylore-download-progress";
export function watchDownloadPositions(listener: () => void) {
  window.addEventListener(eventName, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(eventName, listener);
    window.removeEventListener("storage", listener);
  };
}
export function downloadCheckpoint(id: string) {
  try {
    return localStorage.getItem(key(id));
  } catch {
    return null;
  }
}
export function pendingPosition(
  raw: string | null,
): PlaybackLocator | undefined {
  try {
    const value = raw && JSON.parse(raw);
    if (value?.pending === true) return playbackLocatorSchema.parse(value);
  } catch {
    /* Ignore incomplete local data. */
  }
}
export function readDownloadPosition(id: string) {
  try {
    const saved = downloadCheckpoint(id);
    return saved ? playbackLocatorSchema.parse(JSON.parse(saved)) : undefined;
  } catch {
    return undefined;
  }
}
export function saveDownloadPosition(
  id: string,
  locator?: PlaybackLocator,
  pending = false,
  writeId?: string,
) {
  try {
    if (locator)
      localStorage.setItem(
        key(id),
        JSON.stringify(
          pending ? { ...locator, pending: true, writeId } : locator,
        ),
      );
    else localStorage.removeItem(key(id));
    window.dispatchEvent(new Event(eventName));
  } catch {
    /* Storage may be unavailable. */
  }
}
