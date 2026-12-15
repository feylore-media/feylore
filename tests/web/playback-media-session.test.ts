import { playerArtwork } from "../../src/web/playback/artwork.js";
import { afterEach, expect, it, vi } from "vitest";
import {
  bindMediaSession,
  updateMediaPosition,
} from "../../src/web/playback/mediaSession/bindMediaSession.js";
import type { PlaybackItem } from "../../src/shared/playback.js";

afterEach(() => vi.unstubAllGlobals());

function setup(live = false, artworkUrl?: string) {
  const handlers = new Map<MediaSessionAction, MediaSessionActionHandler>();
  const setPositionState = vi.fn();
  vi.stubGlobal("navigator", {
    mediaSession: {
      setPositionState,
      setActionHandler(
        action: MediaSessionAction,
        handler: MediaSessionActionHandler | null,
      ) {
        if (action === "previoustrack") throw new Error("unsupported");
        if (handler) handlers.set(action, handler);
        else handlers.delete(action);
      },
    },
  });
  const onSeek = vi.fn();
  const currentItem: PlaybackItem = {
    id: "item",
    artworkUrl,
    title: "Test",
    sessionMode: "persistent",
    mediaKind: "video",
    sources: [],
    representationId: "rep",
    subject: { type: live ? "live_tv_channel" : "movie", id: "id" },
  };
  const dispose = bindMediaSession({
    state: { currentItem, status: "playing" },
    onSeek,
    position: () => ({ positionSeconds: 42, durationSeconds: 60 }),
    onPause: vi.fn(),
    onPlay: vi.fn(),
    onPrevious: vi.fn(),
    onNext: vi.fn(),
  });
  return { handlers, setPositionState, onSeek, dispose, currentItem };
}
it("handles optional lock screen controls independently and releases handlers", () => {
  const { handlers, setPositionState, onSeek, dispose } = setup();
  handlers.get("seekforward")!({ action: "seekforward", seekOffset: 30 });
  handlers.get("seekbackward")!({ action: "seekbackward", seekOffset: 5 });
  handlers.get("seekto")!({ action: "seekto", seekTime: 12 });
  expect(onSeek.mock.calls).toEqual([[60], [37], [12]]);
  updateMediaPosition(61, 60);
  expect(setPositionState).toHaveBeenCalledWith({
    position: 60,
    duration: 60,
    playbackRate: 1,
  });
  dispose();
  expect(handlers.size).toBe(0);
});
it("does not register seek actions for live video", () => {
  const { handlers, dispose } = setup(true);
  expect([...handlers.keys()]).toEqual(["play", "pause", "nexttrack"]);
  dispose();
});

it("publishes local covers to the lock screen without fetching external or offline artwork", () => {
  vi.stubGlobal(
    "MediaMetadata",
    class {
      constructor(data: MediaMetadataInit) {
        Object.assign(this, data);
      }
    },
  );
  const src = "/api/v1/files/550e8400-e29b-41d4-a716-446655440001/content";
  const { currentItem, dispose } = setup(false, src);
  expect(navigator.mediaSession.metadata?.artwork).toEqual([{ src }]);
  expect(playerArtwork({ ...currentItem, downloadId: "local" })).toBeNull();
  expect(
    playerArtwork({ ...currentItem, artworkUrl: "https://example.test/logo" }),
  ).toBeNull();
  expect(
    playerArtwork({ ...currentItem, artworkUrl: "/api/v1/auth/me" }),
  ).toBeNull();
  dispose();
});
