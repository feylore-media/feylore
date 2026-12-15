import { it, expect, vi, afterEach } from "vitest";
import {
  chapterKey,
  updateChapter,
  personalSource,
} from "../../src/web/playback/personalChapters";
const source = {
  fileId: "file",
  url: "/api/v1/files/file/content",
  durationSeconds: 60,
  chapters: [{ title: "First", startSeconds: 0, endSeconds: 60 }],
};
const book = {
  subject: { type: "audiobook" as const, id: "book" },
  id: "1",
  title: "Test",
  mediaKind: "audio" as const,
  sessionMode: "ephemeral" as const,
  representationId: "rep",
  sources: [source],
};
afterEach(() => vi.unstubAllGlobals());
it("keeps chapter edits local to the account, representation and file", () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => storage.get(key) });
  const key = chapterKey(book, 0, "owner")!;
  storage.set(key, JSON.stringify(updateChapter(source, 24, "Second")));
  expect(personalSource(source, key).chapters).toHaveLength(2);
  expect(personalSource(source, chapterKey(book, 0, "another"))).toBe(source);
  expect(
    chapterKey({ ...book, representationId: "other" }, 0, "owner"),
  ).not.toBe(key);
  expect(chapterKey({ ...book, offlineOnly: true }, 0)).toBeUndefined();
  storage.set("feylore.downloads.account", "owner/session");
  expect(chapterKey({ ...book, offlineOnly: true }, 0)).toBe(key);
  storage.set(key, "broken");
  expect(personalSource(source, key)).toBe(source);
});
it("updates sorted boundaries without changing embedded data", () => {
  const updated = { ...source, chapters: updateChapter(source, 24, "Middle") };
  expect(updateChapter(updated, 24, "New")[1]?.title).toBe("New");
  expect(updateChapter(updated, 24, null)).toEqual([
    { title: "First", startSeconds: 0 },
  ]);
  expect(source.chapters[0]?.endSeconds).toBe(60);
  for (const value of [-1, Infinity, NaN, 60])
    expect(() => updateChapter(source, value, "Title")).toThrow();
});
