/**
 * Shared duration, remaining-time, and timestamp formatters for Podcasts.
 * Ensures every surface formats durations identically (never "0 min" or "1 min" for 12s).
 */

export function formatPodcastDuration(
  seconds: number | undefined | null,
): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.round(seconds);
  if (total < 60) return `${total}s`;
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${mins} min`;
}

export function formatPodcastRemaining(
  durationSeconds: number | undefined | null,
  positionSeconds: number | undefined | null,
): string {
  if (
    !durationSeconds ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0
  ) {
    return "";
  }
  const pos = Math.max(0, positionSeconds ?? 0);
  const remaining = Math.max(0, Math.round(durationSeconds - pos));
  if (remaining === 0) return "Completed";
  if (remaining < 60) return `${remaining}s left`;
  const hours = Math.floor(remaining / 3600);
  const mins = Math.floor((remaining % 3600) / 60);
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m left` : `${hours}h left`;
  }
  return `${mins}m left`;
}

export function formatPodcastTimestamp(
  seconds: number | undefined | null,
): string {
  const s = Math.max(0, Math.floor(seconds ?? 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }
  return `${m}:${String(sec).padStart(2, "0")}`;
}

export function progressPercent(
  positionSeconds: number | undefined | null,
  durationSeconds: number | undefined | null,
): number {
  if (!positionSeconds || !durationSeconds || durationSeconds <= 0) return 0;
  return Math.max(
    0,
    Math.min(100, Math.round((positionSeconds / durationSeconds) * 100)),
  );
}
