import { playerArtwork } from "../artwork";
import type { PlaybackState } from "../context/playbackReducer";

interface MediaSessionBinding {
  state: Pick<PlaybackState, "currentItem" | "status">;
  position: () => Pick<PlaybackState, "positionSeconds" | "durationSeconds">;
  onPlay: () => void;
  onPause: () => void;
  onSeek: (positionSeconds: number) => void;
  onPrevious: () => void;
  onNext: () => void;
}

export function updateMediaPosition(
  position: number,
  duration: number | null,
  playbackRate = 1,
) {
  const session = navigator.mediaSession;
  if (!session?.setPositionState) return;
  if (!duration || !Number.isFinite(duration) || duration <= 0) {
    session.setPositionState();
    return;
  }
  session.setPositionState({
    duration,
    position: Math.max(0, Math.min(position, duration)),
    playbackRate,
  });
}

export function bindMediaSession(binding: MediaSessionBinding): () => void {
  const { state, onPlay, onPause, onSeek, onPrevious, onNext, position } =
    binding;
  const session = navigator.mediaSession;
  const item = state.currentItem;
  if (!session || !item) return () => {};
  const registered: MediaSessionAction[] = [];
  const register = (
    action: MediaSessionAction,
    handler: MediaSessionActionHandler,
  ) => {
    // Some mobile browsers only implement a subset of the actions.
    try {
      session.setActionHandler(action, handler);
      registered.push(action);
    } catch {
      /* Unsupported action */
    }
  };
  register("play", onPlay);
  register("pause", onPause);
  if (item.subject.type !== "live_tv_channel") {
    register("seekbackward", ({ seekOffset }) =>
      onSeek(Math.max(0, position().positionSeconds - (seekOffset ?? 15))),
    );
    register("seekforward", ({ seekOffset }) => {
      const { positionSeconds, durationSeconds } = position();
      onSeek(
        Math.min(
          durationSeconds ?? Infinity,
          positionSeconds + (seekOffset ?? 15),
        ),
      );
    });
    register("seekto", ({ seekTime }) => {
      if (seekTime !== undefined && Number.isFinite(seekTime)) onSeek(seekTime);
    });
  }
  register("previoustrack", onPrevious);
  register("nexttrack", onNext);
  if (typeof MediaMetadata !== "undefined") {
    const artwork = playerArtwork(item);
    const artist = item.creators?.length
      ? item.creators.join(", ")
      : (item.subtitle ?? "Feylore");
    const album =
      item.subject.type === "track" && item.subtitle
        ? item.subtitle
        : undefined;
    const metadata: MediaMetadataInit = {
      title: item.title,
      artist,
      ...(album ? { album } : {}),
    };
    try {
      session.metadata = new MediaMetadata(
        artwork ? { ...metadata, artwork: [{ src: artwork }] } : metadata,
      );
    } catch {
      // Some platforms reject relative MediaImage URLs.
      session.metadata = new MediaMetadata(metadata);
    }
  }
  session.playbackState =
    state.status === "playing" || state.status === "paused"
      ? state.status
      : "none";
  return () => {
    for (const action of registered) session.setActionHandler(action, null);
    session.metadata = null;
    session.playbackState = "none";
  };
}
