import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOME_LAYOUT_MIGRATED_KEY,
  HOME_LAYOUT_STORAGE_KEY,
  cloneDefaultHomeLayout,
} from "../../src/web/widgets/layout";

const apiMock = vi.fn();
const store = new Map<string, string>();

vi.mock("../../src/web/app/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
}));

function installLocalStorage() {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => store.clear(),
  });
}

describe("home layout sync", () => {
  beforeEach(() => {
    apiMock.mockReset();
    installLocalStorage();
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    store.clear();
  });

  it("prefers a server-stored layout and caches it locally", async () => {
    const { cloneDefaultHomeLayout: clone } =
      await import("../../src/web/widgets/layout");
    const layout = clone();
    layout.items[0] = { ...layout.items[0]!, y: 99 };
    apiMock.mockResolvedValueOnce({
      data: { layout, source: "server" },
    });

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout();
    expect(resolved.source).toBe("server");
    expect(resolved.layout.items[0]?.y).toBe(99);
    expect(store.get(HOME_LAYOUT_STORAGE_KEY)).toContain('"y":99');
    expect(store.get(HOME_LAYOUT_MIGRATED_KEY)).toBe("1");
  });

  it("migrates a valid local layout when the server has none", async () => {
    const { cloneDefaultHomeLayout: clone, saveHomeLayout } =
      await import("../../src/web/widgets/layout");
    const local = clone();
    local.items[1] = { ...local.items[1]!, y: 77 };
    saveHomeLayout(local);

    apiMock
      .mockResolvedValueOnce({
        data: { layout: cloneDefaultHomeLayout(), source: "default" },
      })
      .mockResolvedValueOnce({
        data: { layout: local, source: "server" },
      });

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout();
    expect(resolved.source).toBe("local-migrated");
    expect(resolved.layout.items[1]?.y).toBe(77);
    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(apiMock.mock.calls[1]?.[1]).toMatchObject({ method: "PUT" });
  });

  it("falls back to local cache when the server is unavailable", async () => {
    const { cloneDefaultHomeLayout: clone, saveHomeLayout } =
      await import("../../src/web/widgets/layout");
    const local = clone();
    local.items[2] = { ...local.items[2]!, y: 55 };
    saveHomeLayout(local);
    apiMock.mockRejectedValueOnce(new Error("offline"));

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout();
    expect(resolved.layout.items[2]?.y).toBe(55);
    expect(
      resolved.diagnostics.some((entry) => entry.includes("offline")),
    ).toBe(true);
  });
});
