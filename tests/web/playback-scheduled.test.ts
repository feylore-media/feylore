import { afterEach, expect, it, vi } from "vitest";
import {
  ScheduledSong,
  canSchedule,
  decodeSong,
} from "../../src/web/playback/engine/ScheduledSong";
const song = {
  id: "1",
  title: "Test",
  mediaKind: "audio",
  sessionMode: "persistent",
  representationId: "1",
  subject: { type: "track", id: "1" },
  sources: [
    { fileId: "1", durationSeconds: 30, url: "/api/v1/files/1/content" },
  ],
} as const;
const item = { ...song, id: String(song.id), sources: [...song.sources] };
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("keeps large, multi-part, external and offline tracks on the regular player", async () => {
  expect(canSchedule(item)).toBe(true);
  expect(
    canSchedule({
      ...item,
      sources: [{ ...song.sources[0], durationSeconds: 900 }],
    }),
  ).toBe(true);
  expect(canSchedule({ ...item, downloadId: "local" })).toBe(false);
  expect(
    canSchedule({ ...item, sources: [...item.sources, ...item.sources] }),
  ).toBe(false);
  expect(
    canSchedule({
      ...item,
      sources: [{ ...song.sources[0], durationSeconds: 901 }],
    }),
  ).toBe(false);
  expect(
    canSchedule({
      ...item,
      sources: [{ ...song.sources[0], url: "https://example.org/song" }],
    }),
  ).toBe(false);
  const decodeAudioData = vi.fn();
  const context = {
    state: "running",
    decodeAudioData,
  } as unknown as AudioContext;
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response("data", { headers: { "Content-Length": "50331649" } }),
    ),
  );
  expect(
    await decodeSong(context, item, new AbortController().signal),
  ).toBeUndefined();
  expect(decodeAudioData).not.toHaveBeenCalled();
});
it("schedules the next buffer at the exact end, reschedules after seeking and transfers ownership", async () => {
  vi.useFakeTimers();
  const nodes: {
    start: ReturnType<typeof vi.fn>;
    stop: ReturnType<typeof vi.fn>;
    onended?: () => void;
  }[] = [];
  const clock = {
    currentTime: 10,
    createGain: () => ({
      gain: { value: 1 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }),
    createBufferSource: () => {
      const node = {
        start: vi.fn(),
        stop: vi.fn(),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      nodes.push(node);
      return node;
    },
  };
  const make = (track: typeof item) =>
    new ScheduledSong(clock as unknown as AudioContext, track, {
      duration: 30,
    } as AudioBuffer);
  const first = make(item);
  const second = make({ ...item, id: "2" });
  await first.play();
  first.replaceNext(second);
  expect(nodes[1]!.start).toHaveBeenCalledWith(40, 0);
  clock.currentTime = 12;
  first.pause();
  expect(nodes[1]!.stop).toHaveBeenCalled();
  first.seek(25);
  await first.play();
  expect(nodes[3]!.start).toHaveBeenCalledWith(17, 0);
  expect(first.takeNext(item)).toBeUndefined();
  clock.currentTime = 17.5;
  nodes[2]!.onended!();
  expect(first.takeNext(second.item)).toBe(second);
  first.destroy();
  expect(nodes[3]!.stop).not.toHaveBeenCalled();
  expect(second.getPosition()).toBe(0.5);
  second.destroy();
  expect(vi.getTimerCount()).toBe(0);
});
