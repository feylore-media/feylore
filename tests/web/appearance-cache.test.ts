import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = new Map<string, string>();
let writeFails = false;

function installLocalStorage() {
  store.clear();
  writeFails = false;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (writeFails) throw new Error("quota");
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  });
}

const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("appearance cache account isolation", () => {
  beforeEach(() => {
    installLocalStorage();
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    store.clear();
  });

  it("scopes theme preference and visual theme to the authenticated account", async () => {
    const cache = await import("../../src/web/theme/appearanceCache");
    cache.bindAppearanceAccount(USER_A);
    expect(cache.setCachedThemePreference(USER_A, "light").ok).toBe(true);
    expect(cache.setCachedVisualThemeId(USER_A, "feylore:default").ok).toBe(
      true,
    );

    cache.bindAppearanceAccount(USER_B);
    expect(cache.getCachedThemePreference(USER_B)).toBeNull();
    expect(cache.getActiveCachedThemePreference()).toBeNull();
    expect(cache.getCachedThemePreference(USER_A)).toBe("light");

    cache.bindAppearanceAccount(USER_A);
    expect(cache.getActiveCachedThemePreference()).toBe("light");
    expect(cache.getActiveCachedVisualThemeId()).toBe("feylore:default");
  });

  it("never treats unowned legacy origin keys as account preferences", async () => {
    store.set("feylore-theme", "light");
    store.set("feylore-visual-theme", "feylore-dev:monochrome");
    const cache = await import("../../src/web/theme/appearanceCache");
    cache.bindAppearanceAccount(USER_A);
    expect(cache.getCachedThemePreference(USER_A)).toBeNull();
    expect(cache.getCachedVisualThemeId(USER_A)).toBeNull();
    expect(cache.getActiveCachedThemePreference()).toBeNull();
  });

  it("does not write personal cache while unauthenticated", async () => {
    const cache = await import("../../src/web/theme/appearanceCache");
    cache.clearAppearanceSession();
    expect(cache.cacheActiveThemePreference("dark").ok).toBe(true);
    expect(cache.cacheActiveVisualThemeId("feylore:default").ok).toBe(true);
    expect(store.size).toBe(0);
  });

  it("treats browser storage write failures as best-effort", async () => {
    const cache = await import("../../src/web/theme/appearanceCache");
    cache.bindAppearanceAccount(USER_A);
    writeFails = true;
    const result = cache.setCachedThemePreference(USER_A, "dark");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/write failed/i);
    }
  });

  it("clears session binding on logout so the next account cannot inherit state", async () => {
    const cache = await import("../../src/web/theme/appearanceCache");
    cache.bindAppearanceAccount(USER_A);
    cache.setCachedThemePreference(USER_A, "light");
    cache.clearAppearanceSession();
    expect(cache.getAppearanceAccount()).toBeNull();
    expect(cache.getActiveCachedThemePreference()).toBeNull();
  });
});
