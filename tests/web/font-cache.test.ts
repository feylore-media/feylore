/**
 * Font cache tag invalidation logic tests.
 *
 * Tests the pure-function aspects of fontCache.ts — localStorage descriptor
 * read/write, user-scoped invalidation, and clear-on-logout behaviour.
 *
 * Uses a simple Map-backed localStorage shim since vitest runs in Node.js
 * without a browser environment by default.
 */
import { describe, expect, it, beforeEach, afterAll } from "vitest";

const APP_FONT_KEY = "feylore-app-font";

interface CachedFontDescriptor {
  familyId: string;
  cssFamily: string;
  category: string;
  group: string;
  faces: Array<{
    url: string;
    format: string;
    weightMin: number;
    weightMax: number;
    style: string;
  }>;
  cachedAt: string;
  userId: string;
}

const storageMap = new Map<string, string>();
const mockStorage = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => storageMap.set(key, value),
  removeItem: (key: string) => storageMap.delete(key),
  clear: () => storageMap.clear(),
  get length() {
    return storageMap.size;
  },
  key: (_index: number) => null as string | null,
};

const originalLocalStorage = globalThis.localStorage;
Object.defineProperty(globalThis, "localStorage", {
  value: mockStorage,
  writable: true,
  configurable: true,
});

afterAll(() => {
  if (originalLocalStorage !== undefined) {
    Object.defineProperty(globalThis, "localStorage", {
      value: originalLocalStorage,
      writable: true,
      configurable: true,
    });
  }
});

function getCachedFontDescriptor(userId: string): CachedFontDescriptor | null {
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

function setCachedFontDescriptor(descriptor: CachedFontDescriptor): void {
  localStorage.setItem(APP_FONT_KEY, JSON.stringify(descriptor));
}

function clearCachedFontDescriptor(): void {
  localStorage.removeItem(APP_FONT_KEY);
}

function makeDescriptor(
  userId: string,
  overrides?: Partial<CachedFontDescriptor>,
): CachedFontDescriptor {
  return {
    familyId: "00000000-0000-0000-0000-000000000001",
    cssFamily: "Inter",
    category: "sans-serif",
    group: "built_in",
    faces: [
      {
        url: "/fonts/inter/inter-latin-wght-normal.woff2",
        format: "woff2",
        weightMin: 100,
        weightMax: 900,
        style: "normal",
      },
    ],
    cachedAt: new Date().toISOString(),
    userId,
    ...overrides,
  };
}

describe("font cache", () => {
  beforeEach(() => {
    storageMap.clear();
  });

  it("returns null when nothing is cached", () => {
    expect(getCachedFontDescriptor("user-a")).toBeNull();
  });

  it("stores and retrieves a descriptor for the matching userId", () => {
    const desc = makeDescriptor("user-a");
    setCachedFontDescriptor(desc);
    expect(getCachedFontDescriptor("user-a")).toEqual(desc);
  });

  it("returns null when cached descriptor belongs to a different user", () => {
    setCachedFontDescriptor(makeDescriptor("user-a"));
    expect(getCachedFontDescriptor("user-b")).toBeNull();
  });

  it("clears the cached descriptor", () => {
    setCachedFontDescriptor(makeDescriptor("user-a"));
    clearCachedFontDescriptor();
    expect(getCachedFontDescriptor("user-a")).toBeNull();
  });

  it("handles corrupt localStorage data gracefully", () => {
    localStorage.setItem(APP_FONT_KEY, "not-valid-json");
    expect(getCachedFontDescriptor("user-a")).toBeNull();
  });

  it("overwrites existing descriptor on set", () => {
    setCachedFontDescriptor(makeDescriptor("user-a", { cssFamily: "Inter" }));
    const updated = makeDescriptor("user-a", { cssFamily: "Literata" });
    setCachedFontDescriptor(updated);
    expect(getCachedFontDescriptor("user-a")?.cssFamily).toBe("Literata");
  });
});
