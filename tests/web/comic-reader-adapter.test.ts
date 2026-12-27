import { afterEach, describe, expect, it, vi } from "vitest";
import { ImagePublicationAdapter } from "../../src/web/reader/adapter/ImagePublicationAdapter.js";
import { comicPageCorrectionSchema } from "../../src/shared/comics.js";

interface FakeNode {
  style: Record<string, string>;
  children: FakeNode[];
  dataset: Record<string, string>;
  append(...nodes: FakeNode[]): void;
  replaceChildren(...nodes: FakeNode[]): void;
  [key: string]: unknown;
}

function makeNode(): FakeNode {
  const children: FakeNode[] = [];
  return {
    style: {} as Record<string, string>,
    children,
    dataset: {},
    append(...nodes: FakeNode[]) { children.push(...nodes); },
    replaceChildren(...nodes: FakeNode[]) { children.splice(0, children.length, ...nodes); },
    addEventListener() {},
    removeEventListener() {},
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
  };
}

function makeContainer() {
  const document = { createElement: () => makeNode() };
  const container = makeNode() as FakeNode & { ownerDocument: typeof document; clientWidth: number };
  container.ownerDocument = document;
  container.clientWidth = 900;
  return container as unknown as HTMLElement;
}

describe("ImagePublicationAdapter", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses canonical page indices, skips excluded pages, and renders spreads in reading direction", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: {
      pageCount: 4,
      pages: [0, 1, 2, 3].map((pageIndex) => ({ pageIndex, href: `p${pageIndex}.jpg`, excluded: pageIndex === 2 })),
    } }), { status: 200, headers: { "content-type": "application/json" } })));
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    const changes: number[] = [];
    adapter.onLocatorChange((locator) => changes.push(locator.pageIndex ?? -1));
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "spread", comicDirection: "rtl" });
    await adapter.goNext();
    const spread = (container as unknown as FakeNode).children[0]!;
    expect(spread.style.flexDirection).toBe("row-reverse");
    expect(spread.children.map((image) => image.src)).toEqual(["/pages/1", "/pages/3"]);
    expect(changes).toEqual([1]);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(1);
    adapter.destroy();
  });

  it("starts spreads at the first page and advances by complete pairs", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: {
      pageCount: 5,
      pages: [0, 1, 2, 3, 4].map((pageIndex) => ({ pageIndex, href: `p${pageIndex}.jpg`, excluded: false })),
    } }), { status: 200, headers: { "content-type": "application/json" } })));
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "spread" });
    expect((container as unknown as FakeNode).children[0]?.children.map((page) => page.src)).toEqual(["/pages/0"]);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(1);
    expect((container as unknown as FakeNode).children[0]?.children.map((page) => page.src)).toEqual(["/pages/1", "/pages/2"]);
    await adapter.goPrevious();
    expect(adapter.getLocator()?.pageIndex).toBe(0);
    adapter.destroy();
  });

  it("pairs visible pages after the cover when corrections exclude a page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: {
      pageCount: 5,
      pages: [0, 1, 2, 3, 4].map((pageIndex) => ({ pageIndex, href: `p${pageIndex}.jpg`, excluded: pageIndex === 2 })),
    } }), { status: 200, headers: { "content-type": "application/json" } })));
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "spread" });
    await adapter.goNext();
    expect((container as unknown as FakeNode).children[0]?.children.map((page) => page.src)).toEqual(["/pages/1", "/pages/3"]);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(4);
    await adapter.goPrevious();
    expect(adapter.getLocator()?.pageIndex).toBe(3);
    adapter.destroy();
  });

  it("renders continuous pages with lazy loading", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: {
      pageCount: 3,
      pages: [0, 1, 2].map((pageIndex) => ({ pageIndex, href: `p${pageIndex}.jpg`, excluded: false })),
    } }), { status: 200, headers: { "content-type": "application/json" } })));
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "continuous_vertical" });
    const root = (container as unknown as FakeNode).children[0]!;
    expect(root.children).toHaveLength(3);
    expect(root.children.map((page) => page.children[0]?.loading)).toEqual(["lazy", "lazy", "lazy"]);
    adapter.destroy();
  });

  it("supports continuous horizontal progression while preserving RTL reading order", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: {
      pageCount: 2,
      pages: [0, 1].map((pageIndex) => ({ pageIndex, href: `p${pageIndex}.jpg`, excluded: false })),
    } }), { status: 200, headers: { "content-type": "application/json" } })));
    const container = makeContainer();
    const adapter = new ImagePublicationAdapter(container);
    await adapter.open("/pages");
    adapter.setTypography({ comicLayout: "continuous_horizontal", comicDirection: "rtl" });
    const root = (container as unknown as FakeNode).children[0]!;
    expect(root.style.flexDirection).toBe("row-reverse");
    await expect(adapter.goNext()).resolves.toBe(true);
    expect(adapter.getLocator()?.pageIndex).toBe(1);
    adapter.destroy();
  });
});

it("rejects duplicate page corrections and accepts an optional manual cover", () => {
  expect(comicPageCorrectionSchema.safeParse({ excludedPageIndices: [2, 2], manualCoverPageIndex: 0 }).success).toBe(false);
  expect(comicPageCorrectionSchema.parse({ excludedPageIndices: [2], manualCoverPageIndex: null })).toEqual({
    excludedPageIndices: [2],
    manualCoverPageIndex: null,
  });
});
