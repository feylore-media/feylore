import {
  downloadAccount,
  offlineDownloads,
  deviceEnabled,
  setDeviceAccess,
  rememberDownloads,
  setDownloadAccount,
} from "../../src/web/downloads/offlineSession.js";
import { afterEach, expect, it, vi } from "vitest";
import {
  cachedSourceResolver,
  downloadedManifest,
  playbackDownloadUrl,
} from "../../src/web/downloads/playback.js";
import { downloadManager } from "../../src/web/downloads/manager.js";
import type { DownloadPublic } from "../../src/shared/downloads.js";

const representationId = "550e8400-e29b-41d4-a716-446655440000";
const path = `/api/v1/representations/${representationId}/playback`;
const origin = "https://example.test";
const sources = ["one", "two"].map((fileId) => ({
  fileId,
  url: `/api/v1/files/${fileId}/content`,
}));
const urls = [path, ...sources.map((s) => s.url)];
const download: DownloadPublic = {
  id: "a",
  fileId: "one",
  status: "available",
  deviceId: null,
  createdAt: "",
  bytesDownloaded: 10,
  bytesTotal: 10,
  preparePayload: { representationId, urls },
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("requires the same device download and all source files", async () => {
  vi.stubGlobal("window", { location: { origin } });
  expect(
    playbackDownloadUrl({ ...download, status: "failed" }),
  ).toBeUndefined();
  const list = vi.spyOn(downloadManager, "listDownloads").mockResolvedValue([]);
  await expect(downloadedManifest(download)).rejects.toThrow("Missing local");
  list.mockResolvedValue([
    {
      id: "a",
      fileId: "one",
      createdAt: "",
      urls: urls.map((url) => origin + url),
    },
  ]);
  vi.spyOn(downloadManager, "getCachedResponse").mockImplementation(async () =>
    Response.json({
      data: {
        sources,
        representationId,
        title: "Book",
        subject: { type: "audiobook", id: "a" },
        mediaKind: "audio",
      },
    }),
  );
  const has = vi
    .spyOn(downloadManager, "hasCachedUrl")
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  await expect(downloadedManifest(download)).rejects.toThrow("Missing media");
  has.mockResolvedValue(true);
  expect((await downloadedManifest(download)).sources).toEqual(sources);
});

it("requires sidecars to belong to both the authorized payload and this local registration", async () => {
  vi.stubGlobal("window", { location: { origin } });
  const subtitle = {
    role: "subtitle",
    fileId: "550e8400-e29b-41d4-a716-446655440099",
    url: "/api/v1/files/550e8400-e29b-41d4-a716-446655440099/content",
  };
  const signed = {
    ...download,
    preparePayload: { representationId, urls: [...urls, subtitle.url] },
  };
  const record = {
    id: "a",
    fileId: "one",
    createdAt: "",
    urls: urls.map((u) => origin + u),
  };
  vi.spyOn(downloadManager, "listDownloads").mockResolvedValue([record]);
  vi.spyOn(downloadManager, "hasCachedUrl").mockResolvedValue(true);
  vi.spyOn(downloadManager, "getCachedResponse").mockImplementation(async () =>
    Response.json({
      data: {
        sources,
        representationId,
        title: "Movie",
        subject: { type: "movie", id: "a" },
        mediaKind: "video",
        companions: [subtitle],
      },
    }),
  );
  expect((await downloadedManifest(signed)).companions).toEqual([]);
  record.urls.push(origin + subtitle.url);
  expect((await downloadedManifest(download)).companions).toEqual([]);
  expect((await downloadedManifest(signed)).companions).toMatchObject([
    subtitle,
  ]);
});

it("loads one cached part at a time and releases it on switch, failure and abort", async () => {
  const get = vi
    .spyOn(downloadManager, "getCachedResponse")
    .mockImplementation(async () => new Response("audio"));
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  const abort = new AbortController();
  const resolve = cachedSourceResolver(abort.signal);
  expect(get).not.toHaveBeenCalled();
  const first = await resolve(sources[0]!);
  expect(first).toMatch(/^blob:/);
  expect(get).toHaveBeenCalledTimes(1);
  get.mockResolvedValueOnce(undefined);
  await expect(resolve(sources[1]!)).rejects.toThrow("Missing media");
  expect(revoke).toHaveBeenCalledWith(first);
  const last = await resolve(sources[1]!);
  abort.abort();
  expect(revoke).toHaveBeenCalledWith(last);
  await expect(resolve(sources[0]!)).rejects.toMatchObject({
    name: "AbortError",
  });
});

it("ignores a superseded local cache read", async () => {
  const get = vi
    .spyOn(downloadManager, "getCachedResponse")
    .mockImplementation(async () => new Response("media"));
  const create = vi.spyOn(URL, "createObjectURL");
  const abort = new AbortController();
  const resolve = cachedSourceResolver(abort.signal);
  const first = resolve(sources[0]!);
  const last = resolve(sources[1]!);
  await expect(first).rejects.toMatchObject({ name: "AbortError" });
  await expect(last).resolves.toMatch(/^blob:/);
  expect(get).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledTimes(1);
  abort.abort();
});

it("limits offline reload to the same signed-in tab and discards stale responses", () => {
  function storage() {
    const items = new Map<string, string>();
    return {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    };
  }
  vi.stubGlobal("localStorage", storage());
  vi.stubGlobal("sessionStorage", storage());
  setDownloadAccount("alice");
  const marker = downloadAccount("alice");
  rememberDownloads(marker, [
    download,
    { ...download, id: "queued", status: "queued" },
  ]);
  expect(offlineDownloads().map((d) => d.id)).toEqual(["a"]);
  const tab = sessionStorage;
  vi.stubGlobal("sessionStorage", storage());
  expect(offlineDownloads()).toEqual([]);
  vi.stubGlobal("sessionStorage", tab);
  expect(setDeviceAccess(marker, true)).toBe(true);
  vi.stubGlobal("sessionStorage", storage());
  expect(deviceEnabled(marker)).toBe(true);
  expect(offlineDownloads().map((d) => d.id)).toEqual(["a"]);
  expect(setDeviceAccess(marker, false)).toBe(true);
  expect(offlineDownloads()).toEqual([]);
  vi.stubGlobal("sessionStorage", tab);
  setDeviceAccess(marker, true);
  setDownloadAccount("bob");
  expect(deviceEnabled(marker)).toBe(false);
  expect(setDeviceAccess(marker, true)).toBe(false);
  rememberDownloads(marker, [download]);
  expect(offlineDownloads()).toEqual([]);
  rememberDownloads(downloadAccount("bob"), [download]);
  setDownloadAccount(null);
  expect(offlineDownloads()).toEqual([]);
  setDownloadAccount("alice");
  rememberDownloads(marker, [download]);
  expect(offlineDownloads()).toEqual([]);
});

it("repairs an interrupted download by checking the manifest again and filling missing parts", async () => {
  vi.stubGlobal("window", { location: { origin } });
  const put = vi.fn();
  const match = vi.fn(async (url: string) =>
    url.endsWith("/one/content") ? new Response("one") : undefined,
  );
  vi.stubGlobal("caches", { open: async () => ({ match, put }) });
  const fetch = vi.fn(async () => new Response("two"));
  vi.stubGlobal("fetch", fetch);
  const register = vi
    .spyOn(downloadManager, "registerDownload")
    .mockResolvedValue();
  await downloadManager.fetchAndCache("a", "one", urls, undefined, true);
  expect(fetch.mock.calls.map((call) => Array.from(call)[0])).toEqual([
    origin + path,
    origin + sources[1]!.url,
  ]);
  expect(register).toHaveBeenCalledWith(
    expect.objectContaining({ id: "a", urls: urls.map((u) => origin + u) }),
  );
});

it("repairs an evicted media part, reuses intact parts and refreshes the manifest", async () => {
  vi.stubGlobal("window", { location: { origin } });
  const put = vi.fn();
  const match = vi.fn(async (url: string) =>
    url === origin + sources[0]!.url ? new Response("saved") : undefined,
  );
  vi.stubGlobal("caches", { open: async () => ({ put, match }) });
  const fetch = vi.fn(async () => new Response("new"));
  vi.stubGlobal("fetch", fetch);
  const register = vi
    .spyOn(downloadManager, "registerDownload")
    .mockResolvedValue();
  await downloadManager.fetchAndCache("a", "one", urls, undefined, true);
  expect(fetch.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
    origin + path,
    origin + sources[1]!.url,
  ]);
  expect(put).toHaveBeenCalledTimes(2);
  expect(register).toHaveBeenCalledWith(
    expect.objectContaining({ urls: urls.map((url) => origin + url) }),
  );
});

it("detects missing files before play and allows missing optional subtitles", async () => {
  vi.stubGlobal("window", { location: { origin } });
  const { incompleteDownloads } =
    await import("../../src/web/downloads/playback.js");
  const cached = new Set(urls.map((u) => origin + u));
  const records = vi
    .spyOn(downloadManager, "listDownloads")
    .mockResolvedValue([
      { id: "a", fileId: "one", urls: [...cached], createdAt: "" },
    ]);
  vi.spyOn(downloadManager, "cachedUrls").mockResolvedValue(cached);
  vi.spyOn(downloadManager, "getCachedResponse").mockImplementation(async () =>
    Response.json({
      data: {
        sources,
        representationId,
        title: "Book",
        subject: { type: "audiobook", id: "a" },
        mediaKind: "audio",
      },
    }),
  );
  vi.spyOn(downloadManager, "hasCachedUrl").mockImplementation(async (u) =>
    cached.has(origin + u),
  );
  const row = {
    ...download,
    preparePayload: {
      representationId,
      urls: [...urls, "/api/v1/files/optional/content"],
    },
  };
  expect(await incompleteDownloads([row])).toEqual(new Set());
  cached.delete(origin + urls[2]!);
  expect(await incompleteDownloads([row])).toEqual(new Set(["a"]));
  cached.add(origin + urls[2]!);
  records.mockResolvedValue([]);
  expect(await incompleteDownloads([row])).toEqual(new Set(["a"]));
});

it("skips automatic cleanup when exclusive access is unavailable", async () => {
  const { retireIfIdle } =
    await import("../../src/web/downloads/playbackLocks.js");
  const remove = vi.fn(async () => {});
  vi.stubGlobal("navigator", {});
  await retireIfIdle("item", remove);
  const request = vi.fn(
    async (
      _key: string,
      _opts: unknown,
      run: (lock: Lock | null) => Promise<void>,
    ) => run(null),
  );
  vi.stubGlobal("navigator", { locks: { request } });
  await retireIfIdle("item", remove);
  expect(request).toHaveBeenCalledWith(
    "feylore:playback:item",
    { ifAvailable: true },
    expect.any(Function),
  );
  expect(remove).not.toHaveBeenCalled();
  request.mockImplementationOnce(async (_key, _opts, run) => run({} as Lock));
  await retireIfIdle("item", remove);
  expect(remove).toHaveBeenCalledTimes(1);
});
