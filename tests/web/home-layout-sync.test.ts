import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HOME_LAYOUT_STORAGE_KEY,
  cloneDefaultHomeLayout,
  homeLayoutCacheKey,
  homeLayoutDefaultCacheKey,
  homeLayoutMigratedKey,
} from "../../src/web/widgets/layout";

const apiMock = vi.fn();
const fetchMeMock = vi.fn();
const store = new Map<string, string>();
let storageThrowsOnWrite = false;
let storageThrowsOnRead = false;
let storageThrowsOnRemove = false;

vi.mock("../../src/web/app/api", () => ({
  api: (...args: unknown[]) => apiMock(...args),
  fetchMe: (...args: unknown[]) => fetchMeMock(...args),
}));

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

function mockSessionAs(userId: string) {
  fetchMeMock.mockResolvedValue({
    data: {
      user: {
        id: userId,
        email: "u@test",
        discriminator: "2101",
        profileHandle: "u",
        displayName: "U",
        permissions: [],
        roleNames: [],
      },
    },
  });
}

function installLocalStorage() {
  store.clear();
  storageThrowsOnWrite = false;
  storageThrowsOnRead = false;
  storageThrowsOnRemove = false;
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => {
      if (storageThrowsOnRead) throw new Error("read blocked");
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (storageThrowsOnWrite) throw new Error("write blocked");
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      if (storageThrowsOnRemove) throw new Error("remove blocked");
      store.delete(key);
    },
    clear: () => store.clear(),
  });
}

describe("home layout sync", () => {
  beforeEach(() => {
    apiMock.mockReset();
    fetchMeMock.mockReset();
    mockSessionAs(USER_A);
    installLocalStorage();
    vi.resetModules();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    store.clear();
  });

  it("prefers a server-stored layout and caches it under the account key", async () => {
    const { cloneDefaultHomeLayout: clone } =
      await import("../../src/web/widgets/layout");
    const layout = clone();
    layout.items[0] = { ...layout.items[0]!, y: 99 };
    apiMock.mockResolvedValueOnce({
      data: { layout, source: "server", storage: "valid" },
    });

    const { resolveHomeLayout, bindHomeLayoutAccount } =
      await import("../../src/web/widgets/homeLayoutSync");
    bindHomeLayoutAccount(USER_A);
    const resolved = await resolveHomeLayout(USER_A);
    expect(resolved.source).toBe("server");
    expect(resolved.layout.items[0]?.y).toBe(99);
    expect(store.get(homeLayoutCacheKey(USER_A))).toContain('"y":99');
    expect(store.get(homeLayoutMigratedKey(USER_A))).toBe("1");
    expect(store.has(HOME_LAYOUT_STORAGE_KEY)).toBe(false);
  });

  it("migrates a genuine account-owned local layout when the server is absent", async () => {
    const { cloneDefaultHomeLayout: clone, saveHomeLayoutCache: save } =
      await import("../../src/web/widgets/layout");
    const local = clone();
    local.items[1] = { ...local.items[1]!, y: 77 };
    save(USER_A, local);

    apiMock
      .mockResolvedValueOnce({
        data: {
          layout: cloneDefaultHomeLayout(),
          source: "default",
          storage: "absent",
        },
      })
      .mockResolvedValueOnce({
        data: {
          layout: local,
          source: "server",
          storage: "valid",
          created: true,
        },
      });

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout(USER_A);
    expect(resolved.source).toBe("local-migrated");
    expect(resolved.layout.items[1]?.y).toBe(77);
    expect(apiMock).toHaveBeenCalledTimes(2);
    expect(apiMock.mock.calls[1]?.[1]).toMatchObject({
      method: "PUT",
      body: expect.stringContaining('"mode":"create-only"'),
    });
  });

  it("never migrates an unowned legacy layout into the current account", async () => {
    const { cloneDefaultHomeLayout: clone } =
      await import("../../src/web/widgets/layout");
    const legacy = clone();
    legacy.items[0] = { ...legacy.items[0]!, y: 42 };
    store.set(HOME_LAYOUT_STORAGE_KEY, JSON.stringify(legacy));

    apiMock.mockResolvedValueOnce({
      data: {
        layout: cloneDefaultHomeLayout(),
        source: "default",
        storage: "absent",
      },
    });

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout(USER_A);
    expect(resolved.source).toBe("default");
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(resolved.layout.items[0]?.y).not.toBe(42);
  });

  it("does not treat a cached default as a migration candidate", async () => {
    const { cloneDefaultHomeLayout: clone, saveHomeLayoutCache: save } =
      await import("../../src/web/widgets/layout");
    const cachedDefault = clone();
    cachedDefault.items[0] = { ...cachedDefault.items[0]!, y: 12 };
    save(USER_A, cachedDefault, { asDefaultCache: true });

    apiMock.mockResolvedValueOnce({
      data: {
        layout: cloneDefaultHomeLayout(),
        source: "default",
        storage: "absent",
      },
    });

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout(USER_A);
    expect(resolved.source).toBe("default");
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(store.get(homeLayoutDefaultCacheKey(USER_A))).toBe("1");
  });

  it("falls back only to the current account cache when the server is unavailable", async () => {
    const { cloneDefaultHomeLayout: clone, saveHomeLayoutCache: save } =
      await import("../../src/web/widgets/layout");
    const localA = clone();
    localA.items[2] = { ...localA.items[2]!, y: 55 };
    save(USER_A, localA);
    const localB = clone();
    localB.items[2] = { ...localB.items[2]!, y: 11 };
    save(USER_B, localB);
    apiMock.mockRejectedValueOnce(new Error("offline"));

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout(USER_A);
    expect(resolved.layout.items[2]?.y).toBe(55);
    expect(
      resolved.diagnostics.some((entry) => entry.includes("offline")),
    ).toBe(true);
  });

  it("does not expose account A cache to account B after logout during server failure", async () => {
    const { cloneDefaultHomeLayout: clone, saveHomeLayoutCache: save } =
      await import("../../src/web/widgets/layout");
    const localA = clone();
    localA.items[0] = { ...localA.items[0]!, y: 88 };
    save(USER_A, localA);
    apiMock.mockRejectedValueOnce(new Error("offline"));

    const { resolveHomeLayout, clearHomeLayoutSession } =
      await import("../../src/web/widgets/homeLayoutSync");
    clearHomeLayoutSession();
    const resolved = await resolveHomeLayout(USER_B);
    expect(resolved.source).toBe("default");
    expect(resolved.layout.items[0]?.y).not.toBe(88);
  });

  it("ignores in-flight responses after an account switch", async () => {
    const { cloneDefaultHomeLayout: clone } =
      await import("../../src/web/widgets/layout");
    const layoutA = clone();
    layoutA.items[0] = { ...layoutA.items[0]!, y: 70 };

    let resolveRemote!: (value: unknown) => void;
    let layoutRequestStarted!: () => void;
    const layoutStarted = new Promise<void>((resolve) => {
      layoutRequestStarted = resolve;
    });
    apiMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRemote = resolve;
          layoutRequestStarted();
        }),
    );

    const { resolveHomeLayout, bindHomeLayoutAccount } =
      await import("../../src/web/widgets/homeLayoutSync");
    const pending = resolveHomeLayout(USER_A);
    await layoutStarted;
    bindHomeLayoutAccount(USER_B);
    resolveRemote({
      data: { layout: layoutA, source: "server", storage: "valid" },
    });
    const resolved = await pending;
    expect(resolved.source).toBe("default");
    expect(
      resolved.diagnostics.some((entry) => entry.includes("account change")),
    ).toBe(true);
    expect(store.has(homeLayoutCacheKey(USER_A))).toBe(false);
  });

  it("preserves successful server reads when browser cache writes fail", async () => {
    const { cloneDefaultHomeLayout: clone } =
      await import("../../src/web/widgets/layout");
    const layout = clone();
    layout.items[0] = { ...layout.items[0]!, y: 33 };
    apiMock.mockResolvedValueOnce({
      data: { layout, source: "server", storage: "valid" },
    });
    storageThrowsOnWrite = true;

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout(USER_A);
    expect(resolved.source).toBe("server");
    expect(resolved.layout.items[0]?.y).toBe(33);
    expect(resolved.cacheFailure).toMatch(/write failed/i);
  });

  it("does not report a failed save when only browser cache persistence fails", async () => {
    const { cloneDefaultHomeLayout: clone } =
      await import("../../src/web/widgets/layout");
    const layout = clone();
    layout.items[0] = { ...layout.items[0]!, y: 21 };
    apiMock.mockResolvedValueOnce({
      data: {
        layout,
        source: "server",
        storage: "valid",
        created: true,
      },
    });
    storageThrowsOnWrite = true;

    const { persistHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const result = await persistHomeLayout(USER_A, layout);
    expect(result.layout.items[0]?.y).toBe(21);
    expect(result.cacheFailure).toMatch(/write failed/i);
  });

  it("clears account migration markers on reset so stale local data cannot resurrect", async () => {
    const { cloneDefaultHomeLayout: clone, saveHomeLayoutCache: save } =
      await import("../../src/web/widgets/layout");
    const prior = clone();
    prior.items[0] = { ...prior.items[0]!, y: 61 };
    save(USER_A, prior);
    store.set(homeLayoutMigratedKey(USER_A), "1");

    apiMock.mockResolvedValueOnce({
      data: {
        layout: cloneDefaultHomeLayout(),
        source: "default",
        storage: "absent",
      },
    });

    const { resetHomeLayoutRemote } =
      await import("../../src/web/widgets/homeLayoutSync");
    const { isAccountOwnedMigrationCandidate } =
      await import("../../src/web/widgets/layout");
    const result = await resetHomeLayoutRemote(USER_A);
    expect(result.layout.items[0]?.y).not.toBe(61);
    expect(store.get(homeLayoutDefaultCacheKey(USER_A))).toBe("1");
    expect(isAccountOwnedMigrationCandidate(USER_A)).toBe(false);
  });

  it("preserves incompatible server layouts without migrating over them", async () => {
    const { cloneDefaultHomeLayout: clone, saveHomeLayoutCache: save } =
      await import("../../src/web/widgets/layout");
    const local = clone();
    local.items[0] = { ...local.items[0]!, y: 19 };
    save(USER_A, local);

    apiMock.mockResolvedValueOnce({
      data: {
        layout: cloneDefaultHomeLayout(),
        source: "incompatible",
        storage: "incompatible",
      },
    });

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout(USER_A);
    expect(resolved.source).toBe("incompatible");
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(
      resolved.diagnostics.some((entry) => entry.includes("incompatible")),
    ).toBe(true);
  });

  it("does not cache a server layout when the cookie session belongs to another account", async () => {
    const { cloneDefaultHomeLayout: clone } =
      await import("../../src/web/widgets/layout");
    const layoutB = clone();
    layoutB.items[0] = { ...layoutB.items[0]!, y: 91 };
    mockSessionAs(USER_B);
    apiMock.mockResolvedValueOnce({
      data: { layout: layoutB, source: "server", storage: "valid" },
    });

    const { resolveHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    const resolved = await resolveHomeLayout(USER_A);
    expect(resolved.source).toBe("default");
    expect(
      resolved.diagnostics.some((entry) =>
        entry.includes("signed-in account no longer matches"),
      ),
    ).toBe(true);
    expect(apiMock).not.toHaveBeenCalled();
    expect(store.has(homeLayoutCacheKey(USER_A))).toBe(false);
  });

  it("aborts persist when the cookie session belongs to another account", async () => {
    const { cloneDefaultHomeLayout: clone } =
      await import("../../src/web/widgets/layout");
    const layout = clone();
    mockSessionAs(USER_B);

    const { persistHomeLayout } =
      await import("../../src/web/widgets/homeLayoutSync");
    await expect(persistHomeLayout(USER_A, layout)).rejects.toThrow(
      /signed-in account no longer matches/i,
    );
    expect(apiMock).not.toHaveBeenCalled();
  });
});
