import { VideoEngine } from "../../src/web/playback/engine/VideoEngine.js";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AudioEngine } from "../../src/web/playback/engine/AudioEngine.js";
import type { PlaybackEngine } from "../../src/web/playback/engine/PlaybackEngine.js";

type MockAudio = {
  src: string;
  currentTime: number;
  duration: number;
  paused: boolean;
  volume: number;
  listeners: Record<string, Array<() => void>>;
  addEventListener: (type: string, cb: () => void) => void;
  removeEventListener: (type: string, cb: () => void) => void;
  removeAttribute: (name: string) => void;
  load: () => void;
  play: () => Promise<void>;
  pause: () => void;
};

function createMockAudio(): MockAudio {
  return {
    src: "",
    currentTime: 0,
    duration: 120,
    paused: true,
    volume: 1,
    listeners: {},
    addEventListener(type, cb) {
      this.listeners[type] ??= [];
      this.listeners[type].push(cb);
    },
    removeEventListener(type, cb) {
      this.listeners[type] = (this.listeners[type] ?? []).filter(
        (fn) => fn !== cb,
      );
    },
    removeAttribute(name) {
      if (name === "src") this.src = "";
    },
    load() {
      this.listeners.loadedmetadata?.forEach((cb) => cb());
      this.listeners.canplay?.forEach((cb) => cb());
    },
    async play() {
      this.paused = false;
      this.listeners.play?.forEach((cb) => cb());
    },
    pause() {
      this.paused = true;
      this.listeners.pause?.forEach((cb) => cb());
    },
  };
}

function runPlaybackEngineContract(createEngine: () => PlaybackEngine) {
  describe("PlaybackEngine contract", () => {
    let engine: PlaybackEngine;

    beforeEach(() => {
      engine = createEngine();
    });

    afterEach(() => {
      engine.destroy();
    });

    it("loads sources and reports duration", async () => {
      const states: string[] = [];
      engine.onStateChange((state) => states.push(state.status));
      await engine.load([
        {
          fileId: "550e8400-e29b-41d4-a716-446655440001",
          url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440001/content",
          durationSeconds: 120,
        },
      ]);
      expect(engine.getDuration()).toBe(120);
      expect(states).toContain("loading");
      expect(states.at(-1)).toBe("paused");
    });

    it("play and pause transition", async () => {
      await engine.load([
        {
          fileId: "550e8400-e29b-41d4-a716-446655440001",
          url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440001/content",
        },
      ]);
      await engine.play();
      engine.pause();
      expect(engine.getPosition()).toBeGreaterThanOrEqual(0);
    });

    it("seek updates position", async () => {
      await engine.load([
        {
          fileId: "550e8400-e29b-41d4-a716-446655440001",
          url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440001/content",
        },
      ]);
      engine.seek(45);
      expect(engine.getPosition()).toBe(45);
    });
  });
}

describe("AudioEngine", () => {
  let mockAudio: MockAudio;

  beforeEach(() => {
    mockAudio = createMockAudio();
    vi.stubGlobal(
      "Audio",
      vi.fn(function Audio() {
        return mockAudio;
      }),
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        return new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00]), {
          status: 200,
          headers: { "content-type": "audio/mpeg" },
        });
      }),
    );
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:mock-audio");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  runPlaybackEngineContract(
    () => new AudioEngine(() => mockAudio as unknown as HTMLAudioElement),
  );

  it("replaces source when loading new sources", async () => {
    const engine = new AudioEngine(
      () => mockAudio as unknown as HTMLAudioElement,
    );
    await engine.load([
      {
        fileId: "550e8400-e29b-41d4-a716-446655440001",
        url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440001/content",
      },
    ]);
    await engine.load([
      {
        fileId: "550e8400-e29b-41d4-a716-446655440002",
        url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440002/content",
      },
    ]);
    expect(mockAudio.src).toContain(
      "/api/v1/files/550e8400-e29b-41d4-a716-446655440002/content",
    );
    expect(fetch).not.toHaveBeenCalled();
    engine.destroy();
  });

  it("enters error state on media error", async () => {
    const engine = new AudioEngine(
      () => mockAudio as unknown as HTMLAudioElement,
    );
    const statuses: string[] = [];
    engine.onStateChange((state) => statuses.push(state.status));
    await engine.load([
      {
        fileId: "550e8400-e29b-41d4-a716-446655440001",
        url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440001/content",
      },
    ]);
    mockAudio.listeners.error?.forEach((cb) => cb());
    expect(statuses).toContain("error");
    engine.destroy();
  });

  it("syncs paused state from native pause event", async () => {
    const engine = new AudioEngine(
      () => mockAudio as unknown as HTMLAudioElement,
    );
    const statuses: string[] = [];
    engine.onStateChange((state) => statuses.push(state.status));
    await engine.load([
      {
        fileId: "550e8400-e29b-41d4-a716-446655440001",
        url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440001/content",
      },
    ]);
    await engine.play();
    mockAudio.pause();
    expect(statuses).toContain("paused");
    engine.destroy();
  });

  it("sets and reads volume", async () => {
    const engine = new AudioEngine(
      () => mockAudio as unknown as HTMLAudioElement,
    );
    engine.setVolume(0.5);
    await engine.load([
      {
        fileId: "550e8400-e29b-41d4-a716-446655440001",
        url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440001/content",
      },
    ]);
    expect(engine.getVolume()).toBe(0.5);
    expect(mockAudio.volume).toBe(0.5);
    engine.destroy();
  });
});

it("moves between tracks without reporting the first track as a finished work", async () => {
  const audio = createMockAudio();
  const engine = new AudioEngine(() => audio as unknown as HTMLAudioElement);
  const tracks = [
    { fileId: "a", url: "/api/v1/a" },
    { fileId: "b", url: "/api/v1/b" },
  ];
  const changes: string[] = [];
  engine.onStateChange((s) => changes.push(s.trackIndex + ":" + s.status));
  engine.setPlaybackRate(1.75);
  await engine.load(tracks, 1);
  expect(audio).toMatchObject({
    defaultPlaybackRate: 1.75,
    playbackRate: 1.75,
  });
  expect(audio.src).toContain("/api/v1/b");
  engine.seek(11, 0);
  expect(audio.currentTime).toBe(11);
  expect(audio.paused).toBe(true);
  await engine.play();
  audio.listeners.ended.forEach((fn) => fn());
  expect(changes).not.toContain("0:ended");
  expect(changes.at(-1)).toBe("1:playing");
  expect(audio).toMatchObject({ playbackRate: 1.75 });
  engine.setPlaybackRate(1.25);
  engine.setPlaybackRate(NaN);
  expect(audio).toMatchObject({ playbackRate: 1.25 });
  audio.listeners.ended.forEach((fn) => fn());
  expect(changes.at(-1)).toBe("1:ended");
  engine.destroy();
});

it.each(["audio", "video"])(
  "loads only the selected offline %s part and honors seeks while waiting",
  async (kind) => {
    const element = Object.assign(createMockAudio(), { remove: vi.fn() });
    const engine =
      kind === "audio"
        ? new AudioEngine(() => element as unknown as HTMLAudioElement)
        : new VideoEngine(() => element as unknown as HTMLVideoElement);
    const parts = ["one", "two", "three"].map((fileId) => ({
      fileId,
      url: "/unused/" + fileId,
      durationSeconds: 120,
    }));
    let finish!: (url: string) => void;
    const resolve = vi.fn(async (part: { fileId: string }) =>
      part.fileId === "three"
        ? new Promise<string>((done) => {
            finish = done;
          })
        : "blob:" + part.fileId,
    );
    await engine.load(parts, 1, resolve);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(element.src).toBe("blob:two");
    await engine.play();
    const states: string[] = [];
    engine.onStateChange((event) => states.push(event.status));
    engine.seek(27, 2);
    engine.seek(30, 2);
    engine.pause();
    expect(states.at(-1)).toBe("loading");
    finish("blob:three");
    await vi.waitFor(() => expect(element.src).toBe("blob:three"));
    expect(element.currentTime).toBe(30);
    expect(element.paused).toBe(true);
    engine.destroy();
  },
);

it("pauses on the selected chapter boundary once and opens the next part paused", async () => {
  const audio = createMockAudio();
  const engine = new AudioEngine(() => audio as unknown as HTMLAudioElement);
  const part = {
    fileId: "one",
    url: "https://example.test/file.mp3",
    durationSeconds: 120,
    chapters: [
      { title: "First", startSeconds: 0 },
      { title: "Second", startSeconds: 30 },
    ],
  };
  await engine.load([part, { ...part, fileId: "two" }]);
  await engine.play();
  const stop = vi.fn();
  engine.setChapterStop(stop);
  audio.currentTime = 30.3;
  audio.listeners.timeupdate?.forEach((fn) => fn());
  expect(audio.currentTime).toBe(30);
  expect(audio.paused).toBe(true);
  expect(stop).toHaveBeenCalledWith(false);
  await engine.play();
  audio.currentTime = 60;
  audio.listeners.timeupdate?.forEach((fn) => fn());
  expect(stop).toHaveBeenCalledTimes(1);
  engine.setChapterStop(stop);
  audio.paused = true;
  audio.listeners.ended?.forEach((fn) => fn());
  await Promise.resolve();
  expect(audio.paused).toBe(true);
  expect(stop).toHaveBeenCalledTimes(2);
  engine.setChapterStop(stop);
  audio.listeners.ended?.forEach((fn) => fn());
  expect(stop).toHaveBeenLastCalledWith(true);
  engine.destroy();
});

it("re-requests a failed HLS manifest and stops after two retries", async () => {
  const loadSource = vi.fn();
  const startLoad = vi.fn();
  let fail!: () => void;
  vi.doMock("hls.js", () => ({
    default: class {
      static isSupported = () => true;
      static Events = { ERROR: "error" };
      static ErrorTypes = { NETWORK_ERROR: "network" };
      static ErrorDetails = {
        MANIFEST_LOAD_ERROR: "manifest",
        MANIFEST_LOAD_TIMEOUT: "timeout",
      };
      loadSource = loadSource;
      startLoad = startLoad;
      destroy = vi.fn();
      attachMedia = vi.fn();
      on(_event: string, handler: (event: string, value: unknown) => void) {
        fail = () =>
          handler("error", {
            type: "network",
            fatal: true,
            details: "manifest",
          });
      }
    },
  }));
  const video = Object.assign(createMockAudio(), {
    remove: vi.fn(),
    canPlayType: () => "",
  });
  const engine = new VideoEngine(() => video as unknown as HTMLVideoElement);
  const states: string[] = [];
  engine.onStateChange((s) => states.push(s.status));
  try {
    const url = "https://example.test/stream.m3u8";
    await engine.load([{ fileId: "channel", url }]);
    vi.useFakeTimers();
    fail();
    await vi.advanceTimersByTimeAsync(1000);
    fail();
    await vi.advanceTimersByTimeAsync(2000);
    expect(loadSource).toHaveBeenCalledTimes(3);
    expect(loadSource).toHaveBeenLastCalledWith(url);
    expect(startLoad).not.toHaveBeenCalled();
    fail();
    expect(states.at(-1)).toBe("error");
  } finally {
    engine.destroy();
    vi.useRealTimers();
    vi.doUnmock("hls.js");
  }
});
