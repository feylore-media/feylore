const DOWNLOADS_CACHE = "feylore-downloads";

export interface DownloadRecord {
  id: string;
  fileId: string;
  urls: string[];
  createdAt: string;
}

// In browsers without Web Locks, prevent overlapping removals in this tab.
let removal = Promise.resolve();

export class DownloadManager {
  async fetchAndCache(
    downloadId: string,
    fileId: string,
    urls: string[],
    onProgress?: (bytesDownloaded: number) => void | Promise<void>,
    repair = false,
  ): Promise<void> {
    const cache = await caches.open(DOWNLOADS_CACHE);
    let bytesDownloaded = 0;

    for (const url of urls) {
      const absolute = toAbsoluteUrl(url);
      const prior =
        repair && /^\/api\/v1\/files\/[^/]+\/content$/.test(url)
          ? await cache.match(absolute)
          : undefined;
      const response =
        prior ??
        (await fetch(absolute, { credentials: "include", cache: "no-store" }));
      if (!response.ok) {
        throw new Error(`Failed to fetch ${url}: ${response.status}`);
      }
      if (!prior) await cache.put(absolute, response);
      const contentLength = Number(response.headers.get("content-length") ?? 0);
      if (!url.endsWith("/playback"))
        bytesDownloaded += contentLength > 0 ? contentLength : 0;
      await onProgress?.(bytesDownloaded);
    }

    await this.registerDownload({
      id: downloadId,
      fileId,
      urls: urls.map(toAbsoluteUrl),
      createdAt: new Date().toISOString(),
    });
  }

  async registerDownload(record: DownloadRecord): Promise<void> {
    const db = await openRegistry();
    const tx = db.transaction("downloads", "readwrite");
    tx.objectStore("downloads").put(record, record.id);
    await txComplete(tx);
    db.close();
  }

  async removeDownload(id: string): Promise<void> {
    // Different IDs can own the same URL. Serialize the full read/delete
    // sequence across the cache, including the registry transaction.
    const run = () => this.removeCachedDownload(id);
    if (globalThis.navigator?.locks)
      return navigator.locks.request("feylore:downloads:remove", run);
    const task = removal.then(run, run);
    removal = task;
    return task;
  }

  private async removeCachedDownload(id: string) {
    // Keep the registry intact if Cache Storage fails. The
    // read transaction completes before the first cache operation.
    const records = await this.listDownloads();
    const record = records.find((r) => r.id === id);
    if (record) {
      const shared = new Set(
        records.filter((r) => r.id !== id).flatMap((r) => r.urls),
      );
      const cache = await caches.open(DOWNLOADS_CACHE);
      for (const url of record.urls)
        if (!shared.has(url)) await cache.delete(url);

      const db = await openRegistry();
      try {
        const tx = db.transaction("downloads", "readwrite");
        const store = tx.objectStore("downloads");
        const latest = await idbRequest<DownloadRecord | undefined>(
          store.get(id),
        );
        const replaced = latest && latest.createdAt !== record.createdAt;
        if (!replaced) store.delete(id);
        await txComplete(tx);
        if (replaced) throw Error("Download changed during cleanup");
      } finally {
        db.close();
      }
    }
  }

  async listDownloads(): Promise<DownloadRecord[]> {
    const db = await openRegistry();
    const tx = db.transaction("downloads", "readonly");
    const records = await idbRequest<DownloadRecord[]>(
      tx.objectStore("downloads").getAll(),
    );
    await txComplete(tx);
    db.close();
    return records;
  }

  async cachedUrls() {
    const cache = await caches.open(DOWNLOADS_CACHE);
    return new Set((await cache.keys()).map((request) => request.url));
  }

  async hasCachedUrl(url: string): Promise<boolean> {
    const absolute = toAbsoluteUrl(url);
    const cache = await caches.open(DOWNLOADS_CACHE);
    const match = await cache.match(absolute);
    return match != null;
  }

  async getCachedResponse(url: string): Promise<Response | undefined> {
    const absolute = toAbsoluteUrl(url);
    const cache = await caches.open(DOWNLOADS_CACHE);
    return cache.match(absolute);
  }
}

function toAbsoluteUrl(url: string): string {
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  return new URL(url, window.location.origin).href;
}

function openRegistry(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("feylore-downloads-registry", 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("downloads")) {
        db.createObjectStore("downloads");
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export { DOWNLOADS_CACHE };

export const downloadManager = new DownloadManager();
