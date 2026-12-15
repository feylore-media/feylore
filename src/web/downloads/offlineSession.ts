import type { DownloadPublic } from "@shared/downloads";
import { playbackDownloadUrl } from "./playback";

// The shared marker invalidates other tabs on logout/account change. It is
// never a credential. Persistent access requires explicit device opt-in.
export const offlineMarker = "feylore.downloads.account";
export const deviceSnapshot = "feylore.downloads.device";
const snapshot = "feylore.downloads.tab";
export function setDownloadAccount(id: string | null) {
  try {
    const previous = localStorage.getItem(offlineMarker);
    if (!id) {
      localStorage.removeItem(offlineMarker);
      localStorage.removeItem(deviceSnapshot);
      sessionStorage.removeItem(snapshot);
      return;
    }
    if (!previous?.startsWith(id + "/")) {
      localStorage.removeItem(deviceSnapshot);
      sessionStorage.removeItem(snapshot);
      localStorage.setItem(offlineMarker, id + "/" + crypto.randomUUID());
    }
  } catch {
    /* Storage can be disabled. */
  }
}
export function currentDownloadMarker() {
  try {
    return localStorage.getItem(offlineMarker);
  } catch {
    return null;
  }
}
export function downloadAccount(id: string | undefined) {
  try {
    const marker = localStorage.getItem(offlineMarker);
    return id && marker?.startsWith(id + "/") ? marker : null;
  } catch {
    return null;
  }
}
export function rememberDownloads(
  marker: string | null,
  rows: DownloadPublic[],
) {
  try {
    if (!marker || marker !== localStorage.getItem(offlineMarker)) return;
    const items = rows
      .filter(playbackDownloadUrl)
      .map(({ id, fileId, title, format, preparePayload }) => ({
        id,
        fileId,
        title,
        format,
        preparePayload,
        status: "available",
        deviceId: null,
        bytesDownloaded: null,
        bytesTotal: null,
        createdAt: "",
      }));
    const next = JSON.stringify({ marker, items });
    if (deviceEnabled(marker)) localStorage.setItem(deviceSnapshot, next);
    sessionStorage.setItem(snapshot, next);
  } catch {
    /* Storage may be unavailable or full. */
  }
}
export function offlineDownloads(): DownloadPublic[] {
  try {
    const value = JSON.parse(
      localStorage.getItem(deviceSnapshot) ??
        sessionStorage.getItem(snapshot) ??
        "null",
    );
    if (
      !value?.marker ||
      value.marker !== localStorage.getItem(offlineMarker) ||
      !Array.isArray(value.items)
    )
      return [];
    return value.items.filter(playbackDownloadUrl);
  } catch {
    return [];
  }
}

export function deviceEnabled(marker: string | null) {
  try {
    return (
      !!marker &&
      marker === localStorage.getItem(offlineMarker) &&
      JSON.parse(localStorage.getItem(deviceSnapshot) ?? "null")?.marker ===
        marker
    );
  } catch {
    return false;
  }
}

export function setDeviceAccess(marker: string | null, enabled: boolean) {
  try {
    if (!marker || marker !== localStorage.getItem(offlineMarker)) return false;
    if (!enabled) {
      localStorage.removeItem(deviceSnapshot);
      return true;
    }
    const raw = sessionStorage.getItem(snapshot);
    if (!raw || JSON.parse(raw)?.marker !== marker) return false;
    localStorage.setItem(deviceSnapshot, raw);
    return true;
  } catch {
    return false;
  }
}
