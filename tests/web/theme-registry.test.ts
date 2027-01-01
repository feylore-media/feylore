import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyVisualTheme,
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  DEFAULT_THEME_ID,
  getThemesForAppearance,
  getThemeTokenStyle,
  resolveThemeForAppearance,
  resolveThemeIdentity,
} from "../../src/web/theme/registry";

afterEach(() => vi.unstubAllGlobals());

describe("visual theme resolution", () => {
  it("registers initial built-in themes under dark and light appearance categories", () => {
    const darkIds = getThemesForAppearance("dark").map((t) => t.id);
    const lightIds = getThemesForAppearance("light").map((t) => t.id);
    expect(darkIds).toContain(DEFAULT_DARK_THEME_ID);
    expect(darkIds).toContain("feylore:dark");
    expect(lightIds).toContain(DEFAULT_LIGHT_THEME_ID);
    expect(darkIds).not.toContain(DEFAULT_LIGHT_THEME_ID);
  });

  it("resolves preferred theme per appearance category without losing cross-category choices", () => {
    const darkPick = resolveThemeForAppearance({
      appearance: "dark",
      preferredId: "feylore:dark",
    });
    expect(darkPick.theme.id).toBe("feylore:dark");
    expect(darkPick.diagnostics).toEqual([]);

    const lightFallback = resolveThemeForAppearance({
      appearance: "light",
      preferredId: "feylore:dark",
    });
    expect(lightFallback.theme.id).toBe(DEFAULT_LIGHT_THEME_ID);
    expect(lightFallback.diagnostics).toHaveLength(1);

    const factoryDark = resolveThemeForAppearance({ appearance: "dark" });
    expect(factoryDark.theme.id).toBe(DEFAULT_DARK_THEME_ID);
  });

  it("returns sanitized inline token styles for isolated theme previews", () => {
    vi.stubGlobal("CSS", { supports: () => true });
    const style = getThemeTokenStyle("feylore:blossom");
    expect(style["--color-canvas"]).toBe("#151018");
    expect(style["--color-accent"]).toBe("#eba6c6");
  });

  it("resolves user, instance, and application identities in order", () => {
    expect(
      resolveThemeIdentity("feylore-dev:monochrome", DEFAULT_THEME_ID).id,
    ).toBe("feylore-dev:monochrome");
    expect(resolveThemeIdentity("missing:theme", DEFAULT_THEME_ID)).toEqual({
      id: DEFAULT_THEME_ID,
      diagnostics: ["Unavailable or incompatible theme: missing:theme"],
    });
    expect(resolveThemeIdentity(null, null).id).toBe(DEFAULT_THEME_ID);
  });
  it("falls back to the application theme when an identity is unavailable", () => {
    const values = new Map<string, string>();
    const root = {
      dataset: {},
      style: {
        removeProperty: (key: string) => values.delete(key),
        setProperty: (key: string, value: string) => values.set(key, value),
      },
    };
    vi.stubGlobal("document", { documentElement: root });
    vi.stubGlobal("CSS", { supports: () => true });
    const alternate = applyVisualTheme("feylore-dev:monochrome");
    expect(alternate.id).toBe("feylore-dev:monochrome");
    expect(values.get("--color-paper")).toBe("#e5e5e5");
    expect(values.get("--color-danger")).toBe("#9b2c2c");
    const fallback = applyVisualTheme("missing:theme");
    expect(fallback.id).toBe(DEFAULT_THEME_ID);
    expect(fallback.diagnostics).toHaveLength(1);
    expect(values.size).toBe(0);
  });

  it("leaves unsupported token values to application fallback", () => {
    const values = new Map<string, string>();
    const root = {
      dataset: {},
      style: {
        removeProperty: (key: string) => values.delete(key),
        setProperty: (key: string, value: string) => values.set(key, value),
      },
    };
    vi.stubGlobal("document", { documentElement: root });
    vi.stubGlobal("CSS", { supports: () => false });
    const result = applyVisualTheme("feylore-dev:monochrome");
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(values.size).toBe(0);
  });
});
