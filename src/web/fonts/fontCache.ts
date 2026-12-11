import type { CachedFontDescriptor } from "./types";

const APP_FONT_KEY = "feylore-app-font";

/** Read the cached font descriptor for a user. Returns null if missing or stale. */
export function getCachedFontDescriptor(
  userId: string,
): CachedFontDescriptor | null {
  try {
    const raw = localStorage.getItem(APP_FONT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedFontDescriptor;
    if (parsed.userId !== userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Write a font descriptor to localStorage, tagged with userId. */
export function setCachedFontDescriptor(
  descriptor: CachedFontDescriptor,
): void {
  try {
    localStorage.setItem(APP_FONT_KEY, JSON.stringify(descriptor));
  } catch {
    // Storage full or unavailable — non-critical
  }
}

/** Remove the cached font descriptor. */
export function clearCachedFontDescriptor(): void {
  try {
    localStorage.removeItem(APP_FONT_KEY);
  } catch {
    // ignore
  }
}

/**
 * Clear all font-related caches. Called on logout or account switch.
 *
 * Removes localStorage descriptors and purges the uploaded font cache
 * from the Cache API if available.
 */
export async function clearAllFontCaches(): Promise<void> {
  clearCachedFontDescriptor();

  if ("caches" in window) {
    try {
      await caches.delete("feylore-uploaded-fonts");
    } catch {
      // non-critical
    }
  }
}
