import { afterEach, describe, expect, it, vi } from "vitest";
import { ImagePublicationAdapter } from "../../src/web/reader/adapter/ImagePublicationAdapter.js";
import { comicPageCorrectionSchema } from "../../src/shared/comics.js";

interface FakeNode {
  style: Record<string, string>;
  children: FakeNode[];
  dataset: Record<string, string>;
  append(...nodes: FakeNode[]): void;
  replaceChildren(...nodes: FakeNode[]): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  setAttribute(name: string, value: string): void;
  dispatchEvent(event: { type: string }): boolean;
  querySelectorAll(selector: string): FakeNode[];
  [key: string]: unknown;
}

function makeNode(): FakeNode {
  const children: FakeNode[] = [];
  const listeners = new Map<string, (event: { type: string }) => void>();
  return {
    style: {} as Record<string, string>,
    children,
    dataset: {},
    append(...nodes: FakeNode[]) {
      children.push(...nodes);
    },
    replaceChildren(...nodes: FakeNode[]) {
      children.splice(0, children.length, ...nodes);
    },
    getAttribute(name: string) {
      return name === "src" && typeof this.src === "string" ? this.src : null;
    },
    removeAttribute(name: string) {
      if (name === "src") this.src = "";
      else delete this[name];
    },
    setAttribute(name: string, value: string) {
      this[name] = value;
    },
    addEventListener(
      type: string,
      listener: (event: { type: string }) => void,
    ) {
      listeners.set(type, listener);
    },
    removeEventListener(type: string) {
      listeners.delete(type);
    },
    dispatchEvent(event: { type: string }) {
      listeners.get(event.type)?.(event);
      return true;
    },
    scrollIntoView() {},
    querySelector(selector: string) {
      const match = /\[data-comic-page="(\d+)"\]/.exec(selector);
      const find = (nodes: FakeNode[]): FakeNode | null => {
        for (const node of nodes) {
          if (match && node.dataset.comicPage === match[1]) return node;
          const child = find(node.children);
          if (child) return child;
        }
        return null;
      };
      return find(children);
    },
    querySelectorAll(selector: string) {
      const found: FakeNode[] = [];
      const visit = (nodes: FakeNode[]) => {
        for (const node of nodes) {
          if (selector === "img" && node.tagName === "IMG") found.push(node);
          if (selector === "[data-comic-page]" && node.dataset.comicPage)
            found.push(node);
          visit(node.children);
        }
      };
      visit(children);
      return found;
    },
  };
}

function makeContainer() {
  const document = {
    createElement: (tagName: string) =>
      Object.assign(makeNode(), { tagName: tagName.toUpperCase() }),
  };
  const container = makeNode() as FakeNode & {
    ownerDocument: typeof document;
    clientWidth: number;
    clientHeight: number;
  };
  container.ownerDocument = document;
  container.clientWidth = 900;
  container.clientHeight = 100;
  container.getBoundingClientRect = () => ({
    left: 0,
    right: 900,
    top: 0,
    bottom: 100,
    width: 900,
    height: 100,
  });
  return container as unknown as HTMLElement;
}

function imageSources(container: HTMLElement) {
  return (container as unknown as FakeNode)
    .querySelectorAll("img")
    .map((image) => image.src);
}

describe("ImagePublicationAdapter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("follows corrected order and resolves stable page evidence", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 3,
                contentRevision: "r",
                pages: [2, 0, 100002].map((pageIndex) => ({
                  pageIndex,
                  href: String(pageIndex),
                  resourceFingerprint: "id" + pageIndex,
                  excluded: false,
                })),
              },
            }),
          ),
      ),
    );
    const adapter = new ImagePublicationAdapter(makeContainer());
    await adapter.open("/pages", {
      type: "page",
      pageIndex: 0,
      resourceFingerprint: "id2",
    });
    expect(adapter.getLocator()?.pageIndex).toBe(2);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(0);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(100002);
    await expect(
      adapter.goTo({ type: "page", resourceFingerprint: "missing" }),
    ).rejects.toThrow("cannot be identified");
    adapter.destroy();
  });
  it("uses canonical page indices, skips excluded pages, and renders spreads in reading direction", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 4,
                pages: [0, 1, 2, 3].map((pageIndex) => ({
                  pageIndex,
                  href: `p${pageIndex}.jpg`,
                  excluded: pageIndex === 2,
                })),
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    const changes: number[] = [];
    adapter.onLocatorChange((locator) => changes.push(locator.pageIndex ?? -1));
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "spread", comicDirection: "rtl" });
    // Relayout must settle before a subsequent user navigation is reported.
    expect(changes).toEqual([0]);
    await adapter.goNext();
    const spread = (container as unknown as FakeNode).children[0]!;
    expect(spread.style.flexDirection).toBe("row-reverse");
    expect(spread.children.map((frame) => frame.children[0]?.src)).toEqual([
      "/pages/1",
      "/pages/3",
    ]);
    expect(changes).toEqual([0, 1]);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(1);
    adapter.destroy();
  });

  it("starts spreads at the first page and advances by complete pairs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 5,
                pages: [0, 1, 2, 3, 4].map((pageIndex) => ({
                  pageIndex,
                  href: `p${pageIndex}.jpg`,
                  excluded: false,
                })),
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "spread" });
    expect(imageSources(container)).toEqual(["/pages/0"]);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(1);
    expect(imageSources(container)).toEqual(["/pages/1", "/pages/2"]);
    await adapter.goPrevious();
    expect(adapter.getLocator()?.pageIndex).toBe(0);
    adapter.destroy();
  });

  it("pairs visible pages after the cover when corrections exclude a page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 5,
                pages: [0, 1, 2, 3, 4].map((pageIndex) => ({
                  pageIndex,
                  href: `p${pageIndex}.jpg`,
                  excluded: pageIndex === 2,
                })),
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "spread" });
    await adapter.goNext();
    expect(imageSources(container)).toEqual(["/pages/1", "/pages/3"]);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(4);
    await adapter.goPrevious();
    expect(adapter.getLocator()?.pageIndex).toBe(3);
    adapter.destroy();
  });

  it("renders continuous pages with lazy loading", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 3,
                pages: [0, 1, 2].map((pageIndex) => ({
                  pageIndex,
                  href: `p${pageIndex}.jpg`,
                  excluded: false,
                })),
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "continuous_vertical" });
    const root = (container as unknown as FakeNode).children[0]!;
    expect(root.children).toHaveLength(3);
    expect(
      root.children.map((page) => page.children[0]?.loading).filter(Boolean),
    ).toEqual(["lazy", "lazy"]);
    adapter.destroy();
  });

  it("persists within-page vertical position while scrolling", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 2,
                pages: [0, 1].map((pageIndex) => ({
                  pageIndex,
                  href: `p${pageIndex}.jpg`,
                  excluded: false,
                })),
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    const changes: number[] = [];
    adapter.onLocatorChange((locator) =>
      changes.push(locator.viewportOffsetY ?? -1),
    );
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "continuous_vertical" });
    const pages = (container as unknown as FakeNode).children[0]!.children;
    pages[0]!.getBoundingClientRect = () => ({
      left: 0,
      right: 900,
      top: -20,
      bottom: 80,
      width: 900,
      height: 100,
    });
    pages[1]!.getBoundingClientRect = () => ({
      left: 0,
      right: 900,
      top: 100,
      bottom: 200,
      width: 900,
      height: 100,
    });
    (container as unknown as FakeNode).dispatchEvent({ type: "scroll" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(adapter.getLocator()?.viewportOffsetY).toBeCloseTo(0.2);
    expect(changes.at(-1)).toBeCloseTo(0.2);
    adapter.destroy();
  });

  it("supports continuous horizontal progression while preserving RTL reading order", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 2,
                pages: [0, 1].map((pageIndex) => ({
                  pageIndex,
                  href: `p${pageIndex}.jpg`,
                  excluded: false,
                })),
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    await adapter.open("/pages");
    adapter.setTypography({
      comicLayout: "continuous_horizontal",
      comicDirection: "rtl",
    });
    const root = (container as unknown as FakeNode).children[0]!;
    expect(root.style.flexDirection).toBe("row-reverse");
    await expect(adapter.goNext()).resolves.toBe(true);
    expect(adapter.getLocator()?.pageIndex).toBe(1);
    adapter.destroy();
  });

  it("detects a wide page and keeps its two directed halves in one canonical page position", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 3,
                sourceCount: 3,
                pages: [0, 1, 2].map((pageIndex) => ({
                  pageIndex,
                  sourceIndex: pageIndex,
                  href: `p${pageIndex}.jpg`,
                  excluded: false,
                })),
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    adapter.setTypography({
      comicLayout: "spread",
      comicDirection: "rtl",
      comicSplitWidePages: true,
    });
    await adapter.open("/pages");
    await adapter.goNext();
    const image = (container as unknown as FakeNode)
      .querySelectorAll("img")
      .find((item) => item.src === "/pages/1")!;
    image.naturalWidth = 1600;
    image.naturalHeight = 900;
    (image.onload as (() => void) | null)?.();
    expect(adapter.getLocator()).toMatchObject({
      pageIndex: 1,
      pageHalf: "right",
      totalProgression: 0.5,
    });
    expect(imageSources(container)).toEqual(["/pages/1"]);
    await adapter.goNext();
    expect(adapter.getLocator()).toMatchObject({
      pageIndex: 1,
      pageHalf: "left",
      totalProgression: 2 / 3,
    });
    await adapter.goPrevious();
    expect(adapter.getLocator()).toMatchObject({
      pageIndex: 1,
      pageHalf: "right",
    });
    adapter.destroy();
  });

  it("does not pair a measured wide page into an automatic spread", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 4,
                pages: [0, 1, 2, 3].map((pageIndex) => ({
                  pageIndex,
                  href: `p${pageIndex}.jpg`,
                  excluded: false,
                })),
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "spread" });
    await adapter.goNext();
    const image = (container as unknown as FakeNode)
      .querySelectorAll("img")
      .find((item) => item.src === "/pages/1")!;
    image.naturalWidth = 1500;
    image.naturalHeight = 900;
    (image.onload as (() => void) | null)?.();
    expect(imageSources(container)).toEqual(["/pages/1"]);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(2);
    adapter.destroy();
  });

  it("bounds adjacent image prefetching and cancels it in data-saving mode", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              data: {
                pageCount: 8,
                pages: Array.from({ length: 8 }, (_, pageIndex) => ({
                  pageIndex,
                  href: `p${pageIndex}.jpg`,
                  excluded: false,
                })),
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const prefetched: Array<{
      src: string;
      removeAttribute(name: string): void;
    }> = [];
    class PreloadImage {
      src = "";
      decoding = "";
      referrerPolicy = "";
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        prefetched.push(this);
      }
      removeAttribute(name: string) {
        if (name === "src") this.src = "";
      }
    }
    vi.stubGlobal("Image", PreloadImage);
    const adapter = new ImagePublicationAdapter(makeContainer());
    await adapter.open("/pages");
    adapter.setTypography({ comicPrefetchPages: 2, comicDataSaver: false });
    expect(
      prefetched.filter((image) => image.src).map((image) => image.src),
    ).toEqual(["/pages/1", "/pages/2"]);
    adapter.setTypography({ comicPrefetchPages: 3, comicDataSaver: true });
    expect(prefetched.every((image) => image.src === "")).toBe(true);
    adapter.destroy();
  });
});

it("rejects duplicate page corrections and accepts an optional manual cover", () => {
  expect(
    comicPageCorrectionSchema.safeParse({
      excludedPageIndices: [2, 2],
      manualCoverPageIndex: 0,
    }).success,
  ).toBe(false);
  expect(
    comicPageCorrectionSchema.parse({
      excludedPageIndices: [2],
      manualCoverPageIndex: null,
    }),
  ).toEqual({
    excludedPageIndices: [2],
    manualCoverPageIndex: null,
  });
});
