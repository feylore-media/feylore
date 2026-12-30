import { afterEach, expect, it, vi } from "vitest";
import { api } from "../../src/web/app/api";
import {
  clearReaderPreferenceSession,
  saveTypographyPreferences,
  syncTypographyFromServer,
  saveTypographyToServerNow,
  DEFAULT_TYPOGRAPHY,
} from "../../src/web/reader/preferences/readerPreferences";

vi.mock("../../src/web/app/api", () => ({ api: vi.fn() }));
afterEach(() => {
  clearReaderPreferenceSession();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it("coalesces concurrent reader mounts into one revision-checked offline import", async () => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
  saveTypographyPreferences(
    { ...DEFAULT_TYPOGRAPHY, comicLayout: "webtoon" },
    "reader-a",
  );
  const typography = {
    v: 1,
    fontMode: "default",
    fontFamilyId: null,
    fontSize: 100,
    lineHeight: 1.5,
    theme: "light",
    margins: 20,
    comicDefaults: { comicLayout: "webtoon" },
  };
  vi.mocked(api)
    .mockResolvedValueOnce({
      data: { revision: 4, updatedAt: "2020-01-01T00:00:00Z", typography },
    })
    .mockResolvedValueOnce({
      data: { revision: 5, updatedAt: new Date().toISOString(), typography },
    });
  const first = syncTypographyFromServer("reader-a");
  const second = syncTypographyFromServer("reader-a");
  expect(first).toBe(second);
  expect(await first).toMatchObject({ comicLayout: "webtoon" });
  expect(api).toHaveBeenCalledTimes(2);
  const body = JSON.parse(vi.mocked(api).mock.calls[1]![1]!.body as string);
  expect(body.expectedRevision).toBe(4);
  expect(body.typography.comicDefaults.comicLayout).toBe("webtoon");
});

it("preserves server conflict rejection instead of retrying an unguarded write", async () => {
  const conflict = Object.assign(new Error("Revision changed"), {
    status: 409,
  });
  vi.mocked(api).mockRejectedValueOnce(conflict);
  await expect(
    saveTypographyToServerNow(DEFAULT_TYPOGRAPHY, "reader-a"),
  ).rejects.toBe(conflict);
  expect(api).toHaveBeenCalledTimes(1);
});
