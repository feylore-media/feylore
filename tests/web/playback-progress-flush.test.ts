import { describe, it, expect, vi, beforeEach } from "vitest";
import { flushPlaybackProgress } from "../../src/web/playback/persistence/usePlaybackProgress.js";
import type { PlaybackState } from "../../src/web/playback/context/playbackReducer.js";
import { createInitialPlaybackState } from "../../src/web/playback/context/playbackReducer.js";
import type { PlaybackManifest } from "../../src/shared/playback.js";

const manifest: PlaybackManifest = {
  subject: { type: "audiobook", id: "ab001" },
  representationId: "550e8400-e29b-41d4-a716-446655440000",
  title: "Sample",
  mediaKind: "audio",
  sessionMode: "ephemeral",
  sources: [
    {
      fileId: "550e8400-e29b-41d4-a716-446655440001",
      url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440001/content",
    },
  ],
};

vi.mock("../../src/web/app/api.js", () => ({
  api: vi.fn(),
}));

import { api } from "../../src/web/app/api.js";

describe("flushPlaybackProgress", () => {
  beforeEach(() => {
    vi.mocked(api).mockReset();
    vi.mocked(api).mockImplementation(async (path, options) => {
      if (path === "/settings/playback") {
        return { data: { progressSyncEnabled: true } };
      }
      if (path === "/playback/progress" && options?.method === "PUT") {
        return {};
      }
      return {};
    });
  });

  it("writes progress for an active session", async () => {
    let state: PlaybackState = createInitialPlaybackState();
    state = {
      ...state,
      status: "paused",
      currentItem: { ...manifest, id: "queue-item-1" },
      positionSeconds: 42,
      durationSeconds: 120,
      queue: [{ ...manifest, id: "queue-item-1" }],
      queueIndex: 0,
    };

    await flushPlaybackProgress(state);

    expect(api).toHaveBeenCalledWith("/playback/progress", {
      method: "PUT",
      body: JSON.stringify({
        subjectType: "audiobook",
        subjectId: "ab001",
        representationId: manifest.representationId,
        locator: {
          kind: "playback",
          positionSeconds: 42,
          durationSeconds: 120,
          completed: false,
        },
      }),
    });
  });

  it("sends completion after an outstanding periodic checkpoint", async () => {
    const state: PlaybackState = {
      ...createInitialPlaybackState(),
      currentItem: { ...manifest, id: "ordered" },
      status: "playing",
      positionSeconds: 15,
    };
    let finish!: () => void;
    const first = new Promise<void>((done) => {
      finish = done;
    });
    const completed: boolean[] = [];
    vi.mocked(api).mockImplementation(async (path, opts) => {
      if (path === "/settings/playback")
        return { data: { progressSyncEnabled: true } };
      const locator = JSON.parse(String(opts?.body)).locator;
      if (!locator.completed) await first;
      completed.push(locator.completed);
      return {};
    });
    const tick = flushPlaybackProgress(state);
    const end = flushPlaybackProgress({
      ...state,
      status: "ended",
      positionSeconds: 30,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(completed).toEqual([]);
    finish();
    await Promise.all([tick, end]);
    expect(completed).toEqual([false, true]);
  });
  it("skips when there is no current item", async () => {
    await flushPlaybackProgress(createInitialPlaybackState());
    expect(api).not.toHaveBeenCalled();
  });
});

it("keeps unsynced download checkpoints local across reconnect and completion", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("navigator", { onLine: false });
  vi.mocked(api).mockClear();
  try {
    const state: PlaybackState = {
      ...createInitialPlaybackState(),
      currentItem: { ...manifest, id: "q", downloadId: "saved" },
      status: "paused",
      positionSeconds: 23,
      durationSeconds: 120,
    };
    const { pendingPosition, downloadCheckpoint, saveDownloadPosition } =
      await import("../../src/web/downloads/position.js");
    await flushPlaybackProgress(state);
    expect(pendingPosition(downloadCheckpoint("saved"))?.positionSeconds).toBe(
      23,
    );
    vi.stubGlobal("navigator", { onLine: true });
    await flushPlaybackProgress({ ...state, status: "ended" });
    expect(pendingPosition(downloadCheckpoint("saved"))?.completed).toBe(true);
    expect(api).not.toHaveBeenCalled();
    saveDownloadPosition("saved");
    expect(downloadCheckpoint("saved")).toBeNull();
    await flushPlaybackProgress({ ...state, positionPending: true });
    expect(downloadCheckpoint("saved")).toBeNull();
    vi.mocked(api).mockRejectedValueOnce(new Error("settings unreachable"));
    await flushPlaybackProgress(state);
    expect(pendingPosition(downloadCheckpoint("saved"))?.positionSeconds).toBe(
      23,
    );
    expect(api).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("keeps the pagehide position pending until its own ordered write succeeds", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("navigator", { onLine: true });
  const { downloadCheckpoint, pendingPosition, readDownloadPosition } =
    await import("../../src/web/downloads/position.js");
  const item = { ...manifest, id: "dispose", downloadId: "local" };
  const state: PlaybackState = {
    ...createInitialPlaybackState(),
    currentItem: item,
    status: "playing",
    positionSeconds: 15,
    durationSeconds: 120,
  };
  const releases: (() => void)[] = [];
  const sent: number[] = [];
  vi.mocked(api).mockImplementation(async (path, opts) => {
    if (path === "/settings/playback")
      return { data: { progressSyncEnabled: true } };
    sent.push(JSON.parse(String(opts?.body)).locator.positionSeconds);
    await new Promise<void>((resolve) => releases.push(resolve));
    return {};
  });
  const pending = () =>
    pendingPosition(downloadCheckpoint("local"))?.positionSeconds;
  try {
    const periodic = flushPlaybackProgress(state);
    await vi.waitFor(() => expect(sent).toEqual([15]));
    const hidden = flushPlaybackProgress(
      { ...state, positionSeconds: 30 },
      true,
    );
    expect(pending()).toBe(30);
    expect(sent).toEqual([15]);
    releases[0]!();
    await periodic;
    await vi.waitFor(() => expect(sent).toEqual([15, 30]));
    expect(pending()).toBe(30);
    releases[1]!();
    await hidden;
    expect(pending()).toBeUndefined();
    expect(readDownloadPosition("local")?.positionSeconds).toBe(30);
  } finally {
    vi.unstubAllGlobals();
  }
});
