import type { DownloadPublic } from "@shared/downloads";
import { playbackManifestSchema, type PlaybackSource } from "@shared/playback";
import { downloadManager } from "./manager";

export function playbackDownloadUrl(download: DownloadPublic) {
  const payload = download.preparePayload;
  if (download.status !== "available" || !payload?.representationId) return;
  const path = `/api/v1/representations/${payload.representationId}/playback`;
  return payload.urls.includes(path) ? path : undefined;
}

// Check the registry and cache keys once per list. Only parse a cached
// manifest when a missing URL might be an optional subtitle.
export async function incompleteDownloads(rows: DownloadPublic[]) {
  const missing = new Set<string>();
  const playable = rows.filter(playbackDownloadUrl);
  if (!playable.length) return missing;
  const [records, urls] = await Promise.all([
    downloadManager.listDownloads(),
    downloadManager.cachedUrls(),
  ]);
  const byId = new Map(records.map((r) => [r.id, r]));
  for (const row of playable) {
    const record = byId.get(row.id);
    const registered = new Set(record?.urls);
    const has = (url: string) => {
      const absolute = new URL(url, window.location.origin).href;
      return registered.has(absolute) && urls.has(absolute);
    };
    if (
      !record ||
      record.fileId !== row.fileId ||
      !has(playbackDownloadUrl(row)!) ||
      !has("/api/v1/files/" + row.fileId + "/content")
    ) {
      missing.add(row.id);
      continue;
    }
    if (row.preparePayload?.urls.some((url) => !has(url))) {
      try {
        await downloadedManifest(row, record);
      } catch {
        missing.add(row.id);
      }
    }
  }
  return missing;
}

// Require the signed-in user's download row and this device's matching
// registry entry. Never substitute an unrelated cached file or stream.
export async function downloadedManifest(
  download: DownloadPublic,
  known?: import("./manager").DownloadRecord,
) {
  const path = playbackDownloadUrl(download);
  if (!path) throw new Error("Download has no playback manifest");
  const records = known ? [known] : await downloadManager.listDownloads();
  const record = records.find(
    (r) => r.id === download.id && r.fileId === download.fileId,
  );
  const registered = new Set(record?.urls);
  if (!registered.has(new URL(path, window.location.origin).href))
    throw new Error("Missing local download");
  const response = await downloadManager.getCachedResponse(path);
  const manifest = playbackManifestSchema.parse((await response?.json())?.data);
  if (
    manifest.representationId !== download.preparePayload?.representationId ||
    !manifest.sources.some((s) => s.fileId === download.fileId)
  )
    throw new Error("Unexpected representation");
  for (const source of manifest.sources) {
    if (
      source.url !== `/api/v1/files/${source.fileId}/content` ||
      !download.preparePayload.urls.includes(source.url) ||
      !registered.has(new URL(source.url, window.location.origin).href) ||
      !(await downloadManager.hasCachedUrl(source.url))
    )
      throw new Error("Missing media part");
  }
  // Offline subtitles must be part of this download, even if another
  // account previously cached the same file in the browser.
  if (manifest.companions) {
    const allowed = [];
    for (const c of manifest.companions) {
      if (
        c.role !== "subtitle" ||
        (c.url === `/api/v1/files/${c.fileId}/content` &&
          download.preparePayload?.urls.includes(c.url) &&
          registered.has(new URL(c.url, window.location.origin).href) &&
          (await downloadManager.hasCachedUrl(c.url)))
      )
        allowed.push(c);
    }
    manifest.companions = allowed;
  }
  return manifest;
}

// The manifest has already verified the complete registry. Only materialize
// the active part. A late cache read may never replace a newer seek.
export function cachedSourceResolver(signal: AbortSignal) {
  let current: string | undefined;
  let sequence = 0;
  const release = () => {
    if (current) URL.revokeObjectURL(current);
    current = undefined;
  };
  signal.throwIfAborted();
  signal.addEventListener("abort", release, { once: true });
  return async (source: PlaybackSource) => {
    const request = ++sequence;
    function check() {
      signal.throwIfAborted();
      if (request !== sequence)
        throw new DOMException("Superseded", "AbortError");
    }
    check();
    release();
    const response = await downloadManager.getCachedResponse(source.url);
    check();
    if (!response?.ok) throw new Error("Missing media part");
    const blob = await response.blob();
    check();
    current = URL.createObjectURL(blob);
    return current;
  };
}
