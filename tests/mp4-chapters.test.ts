import { beforeEach, describe, expect, it, vi } from "vitest";
const { probe } = vi.hoisted(() => ({ probe: vi.fn() }));
vi.mock("node:child_process", () => ({
  execFile: Object.assign(() => {}, {
    [Symbol.for("nodejs.util.promisify.custom")]: probe,
  }),
}));
import { readMp4Chapters } from "../src/server/modules/ingest/processors/mp4-chapters.js";

beforeEach(() => probe.mockReset());
describe("MP4 chapter extraction", () => {
  it("orders and bounds embedded chapters independently of personal chapter state", async () => {
    probe.mockResolvedValue({
      stdout: JSON.stringify({
        format: { duration: "30.5" },
        chapters: [
          { start_time: "15", end_time: "999", tags: { title: "Second" } },
          { start_time: "0", end_time: "20", tags: { title: "First" } },
          { start_time: "-1", end_time: "0" },
          { start_time: "40", end_time: "45" },
        ],
      }),
    });
    expect(
      await readMp4Chapters(
        "/authorized/source.m4b",
        new AbortController().signal,
      ),
    ).toEqual({
      durationSeconds: 30.5,
      chapters: [
        { title: "First", startSeconds: 0, endSeconds: 15 },
        { title: "Second", startSeconds: 15, endSeconds: 30.5 },
      ],
    });
    expect(probe).toHaveBeenCalledWith(
      "ffprobe",
      expect.arrayContaining([
        "-protocol_whitelist",
        "file",
        "/authorized/source.m4b",
      ]),
      expect.objectContaining({
        timeout: 20000,
        maxBuffer: 2097152,
        windowsHide: true,
      }),
    );
  });
  it("enforces cancellation and output limits instead of trusting chapter data", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      readMp4Chapters("/authorized/source.m4b", controller.signal),
    ).rejects.toThrow();
    expect(probe).not.toHaveBeenCalled();
    probe.mockResolvedValue({
      stdout: JSON.stringify({
        format: { duration: "30" },
        chapters: Array.from({ length: 10001 }, () => ({
          start_time: "0",
          end_time: "1",
        })),
      }),
    });
    await expect(
      readMp4Chapters("/authorized/source.m4b", new AbortController().signal),
    ).rejects.toThrow("Invalid MP4 chapter metadata");
  });
});
