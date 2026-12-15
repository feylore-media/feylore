import { expect, it } from "vitest";
import { asWebVtt, sidecars } from "../../src/web/playback/subtitles";
import type { PlaybackManifest } from "../../src/shared/playback";
it("converts SRT timings without altering caption punctuation", () => {
  const text = asWebVtt(
    "\uFEFF1\r\n00:00:01,230 --> 00:00:02,340\r\nOne, two.",
  );
  expect(text).toBe("WEBVTT\n\n1\n00:00:01.230 --> 00:00:02.340\nOne, two.");
  expect(asWebVtt(text)).toBe(text);
  expect(() => asWebVtt("<html>error</html>")).toThrow();
});
it("only offers canonical subtitle paths for playing media", () => {
  const file = {
    fileId: "a",
    role: "subtitle",
    url: "/api/v1/files/a/content",
  };
  const item = {
    companions: [
      file,
      { ...file, url: "/api/v1/other" },
      { ...file, role: "metadata" },
    ],
  } as PlaybackManifest;
  expect(sidecars(item)).toEqual([file]);
  expect(sidecars({ ...item, downloadId: "cached" })).toEqual([file]);
  expect(sidecars({ ...item, offlineOnly: true })).toEqual([]);
});
