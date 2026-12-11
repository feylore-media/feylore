import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyVisualTheme,
  DEFAULT_THEME_ID,
  resolveThemeIdentity,
} from "../../src/web/theme/registry";

afterEach(() => vi.unstubAllGlobals());

describe("visual theme resolution", () => {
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
