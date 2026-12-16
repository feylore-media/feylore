const VOLUME_STORAGE_KEY = "feylore.playback.volume";
const DEFAULT_VOLUME = 1;

function volumeKey(userId?: string | null): string {
  return userId ? `${VOLUME_STORAGE_KEY}.user.${userId}` : VOLUME_STORAGE_KEY;
}

export function readStoredVolume(userId?: string | null): number {
  try {
    const raw =
      localStorage.getItem(volumeKey(userId)) ??
      (userId ? localStorage.getItem(VOLUME_STORAGE_KEY) : null);
    if (raw == null) return DEFAULT_VOLUME;
    const parsed = Number.parseFloat(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_VOLUME;
    return Math.min(1, Math.max(0, parsed));
  } catch {
    return DEFAULT_VOLUME;
  }
}

export function writeStoredVolume(
  volume: number,
  userId?: string | null,
): void {
  try {
    localStorage.setItem(
      volumeKey(userId),
      String(Math.min(1, Math.max(0, volume))),
    );
  } catch {
    // localStorage may be unavailable
  }
}
