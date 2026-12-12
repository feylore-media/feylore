import { playbackArtworkPath, type PlaybackItem } from "@shared/playback";

// Avoid sending listening activity to external logo or metadata hosts.
// Downloaded playback must also stay independent of network artwork.
export function playerArtwork(
  item: (PlaybackItem & { downloadId?: string }) | null,
) {
  if (!item || item.downloadId) return null;
  const source =
    item.artworkUrl ?? item.companions?.find((c) => c.role === "artwork")?.url;
  return source && playbackArtworkPath.test(source) ? source : null;
}
