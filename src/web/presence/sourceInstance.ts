import { getStoredDeviceId } from "../app/device-storage";

const TAB_ID_KEY = "feylore.presence.tabId";
let fallbackTabId: string | null = null;

function getTabId(): string {
  if (typeof window === "undefined") return "ssr";
  try {
    const existing = window.sessionStorage.getItem(TAB_ID_KEY);
    if (existing) return existing;
    const created =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(TAB_ID_KEY, created);
    return created;
  } catch {
    if (!fallbackTabId) {
      fallbackTabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    }
    return fallbackTabId;
  }
}

/**
 * Stable per-device + per-tab sourceInstance identifier for presence lease
 * arbitration. Survives SPA navigation within a tab while remaining distinct
 * across multiple tabs and devices.
 */
export function getPresenceSourceInstance(): string {
  const deviceId = getStoredDeviceId();
  const tabId = getTabId();
  return deviceId ? `${deviceId}:${tabId}` : `web:${tabId}`;
}

/**
 * Best-effort keepalive end signal on abrupt tab close / pagehide.
 */
export function sendPresenceEndKeepalive(sessionId: string): void {
  if (typeof fetch !== "function") return;
  try {
    void fetch("/api/v1/presence/end", {
      method: "POST",
      credentials: "include",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    }).catch(() => undefined);
  } catch {
    // Best-effort only.
  }
}
