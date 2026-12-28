import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { getDocumentMock } = vi.hoisted(() => ({ getDocumentMock: vi.fn() }));
vi.mock("pdfjs-dist", () => ({
  getDocument: getDocumentMock,
  GlobalWorkerOptions: {},
}));

import { PdfJsAdapter } from "../../src/web/reader/adapter/PdfJsAdapter.js";

interface NodeLike {
  style: Record<string, string>;
  dataset: Record<string, string>;
  children: NodeLike[];
  ownerDocument?: unknown;
  append(...nodes: NodeLike[]): void;
  replaceChildren(...nodes: NodeLike[]): void;
  querySelector(selector: string): NodeLike | null;
  querySelectorAll(selector: string): NodeLike[];
  [key: string]: unknown;
}

function makeNode(ownerDocument: unknown): NodeLike {
  const node: NodeLike = {
    style: {},
    dataset: {},
    children: [],
    ownerDocument,
    append(...nodes) {
      this.children.push(...nodes);
    },
    replaceChildren(...nodes) {
      const next = nodes.flatMap((value) =>
        value.dataset.fragment === "true" ? value.children : [value],
      );
      this.children.splice(0, this.children.length, ...next);
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector) {
      const all: NodeLike[] = [];
      const visit = (value: NodeLike) => {
        if (selector === "canvas" && value.tagName === "CANVAS")
          all.push(value);
        if (
          (selector === "[data-pdf-page]" ||
            selector.startsWith('[data-pdf-page="')) &&
          value.dataset.pdfPage !== undefined
        ) {
          const wanted = /data-pdf-page="(\d+)"/.exec(selector)?.[1];
          if (wanted === undefined || wanted === value.dataset.pdfPage)
            all.push(value);
        }
        for (const child of value.children) visit(child);
      };
      for (const child of this.children) visit(child);
      return all;
    },
    setAttribute() {},
    addEventListener() {},
    removeEventListener() {},
    scrollIntoView() {},
    getBoundingClientRect() {
      const top = Number(this.dataset.pdfPage ?? 0) * 900;
      return {
        left: 0,
        right: 900,
        top,
        bottom: top + 700,
        width: 900,
        height: 700,
      };
    },
    getContext() {
      return {};
    },
  };
  return node;
}

function makeDocument() {
  const doc: Record<string, unknown> = {
    createElement(tagName: string) {
      const node = makeNode(doc);
      node.tagName = tagName.toUpperCase();
      return node;
    },
    createDocumentFragment() {
      const node = makeNode(doc);
      node.dataset.fragment = "true";
      return node;
    },
  };
  return doc;
}

describe("PdfJsAdapter continuous reading", () => {
  beforeEach(() => {
    const pages = 4;
    const pdf = {
      numPages: pages,
      getPage: vi.fn(async () => ({
        getViewport: ({ scale }: { scale: number }) => ({
          width: 600 * scale,
          height: 900 * scale,
        }),
        render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
        cleanup: vi.fn(),
      })),
    };
    getDocumentMock.mockReturnValue({
      promise: Promise.resolve(pdf),
      destroy: vi.fn(),
    });
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    vi.stubGlobal("IntersectionObserver", undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("creates page shells and lazily renders a bounded continuous PDF window", async () => {
    const ownerDocument = makeDocument();
    const container = makeNode(ownerDocument) as NodeLike & {
      clientWidth: number;
      clientHeight: number;
      scrollTop: number;
    };
    container.clientWidth = 900;
    container.clientHeight = 700;
    container.scrollTop = 0;
    const adapter = new PdfJsAdapter(container as unknown as HTMLElement);
    await adapter.open("/authorized.pdf");
    adapter.setTypography({
      comicLayout: "continuous_vertical",
      comicFit: "width",
    });
    await Promise.resolve();
    expect(container.querySelectorAll("[data-pdf-page]")).toHaveLength(4);
    expect(container.querySelectorAll("canvas").length).toBeLessThanOrEqual(3);
    await expect(adapter.goNext()).resolves.toBe(true);
    expect(adapter.getLocator()?.pageIndex).toBe(1);
    adapter.destroy();
  });

  it("supports horizontal continuous PDF layout and RTL progression", async () => {
    const ownerDocument = makeDocument();
    const container = makeNode(ownerDocument) as NodeLike & {
      clientWidth: number;
      clientHeight: number;
      scrollTop: number;
      scrollLeft: number;
    };
    container.clientWidth = 900;
    container.clientHeight = 700;
    container.scrollTop = 0;
    container.scrollLeft = 0;
    const adapter = new PdfJsAdapter(container as unknown as HTMLElement);
    await adapter.open("/authorized.pdf");
    adapter.setTypography({
      comicLayout: "continuous_horizontal",
      comicDirection: "rtl",
    });
    await Promise.resolve();
    expect(container.style.overflowX).toBe("auto");
    expect(container.style.flexDirection).toBe("row-reverse");
    await expect(adapter.goNext()).resolves.toBe(true);
    expect(adapter.getLocator()?.pageIndex).toBe(1);
    adapter.destroy();
  });

  it("keeps a bounded PDF scroll window usable without IntersectionObserver and applies image preferences", async () => {
    const ownerDocument = makeDocument();
    const container = makeNode(ownerDocument) as NodeLike & {
      clientWidth: number;
      clientHeight: number;
      scrollTop: number;
    };
    container.clientWidth = 900;
    container.clientHeight = 700;
    container.scrollTop = 0;
    const adapter = new PdfJsAdapter(container as unknown as HTMLElement);
    await adapter.open("/authorized.pdf");
    adapter.setTypography({
      comicLayout: "webtoon",
      comicBrightness: 80,
      comicContrast: 120,
      comicGrayscale: true,
      comicPageGap: 0,
    });
    await Promise.resolve();
    const sections = container.querySelectorAll("[data-pdf-page]");
    expect(sections).toHaveLength(4);
    expect(sections[0]?.style.margin).toBe("0 auto 0px");
    expect(container.querySelectorAll("canvas").length).toBeLessThanOrEqual(3);
    adapter.destroy();
  });

  it("renders the cover alone and pairs subsequent PDF pages", async () => {
    const ownerDocument = makeDocument();
    const container = makeNode(ownerDocument) as NodeLike & {
      clientWidth: number;
      clientHeight: number;
    };
    container.clientWidth = 900;
    container.clientHeight = 700;
    const adapter = new PdfJsAdapter(container as unknown as HTMLElement);
    await adapter.open("/authorized.pdf");
    adapter.setTypography({ comicLayout: "spread" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(container.querySelectorAll("canvas")).toHaveLength(2);
    adapter.destroy();
  });

  it("uses measured PDF dimensions for spread grouping and directed half progression", async () => {
    const pdf = {
      numPages: 4,
      getPage: vi.fn(async (pageNumber: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({
          width: (pageNumber === 2 ? 1500 : 600) * scale,
          height: 900 * scale,
        }),
        render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
        cleanup: vi.fn(),
      })),
    };
    getDocumentMock.mockReturnValue({
      promise: Promise.resolve(pdf),
      destroy: vi.fn(),
    });
    const ownerDocument = makeDocument();
    const container = makeNode(ownerDocument) as NodeLike & {
      clientWidth: number;
      clientHeight: number;
    };
    container.clientWidth = 900;
    container.clientHeight = 700;
    const adapter = new PdfJsAdapter(container as unknown as HTMLElement);
    adapter.setTypography({
      comicLayout: "spread",
      comicSplitWidePages: true,
      comicDirection: "rtl",
    });
    await adapter.open("/authorized.pdf");
    await adapter.goTo({ type: "page", pageIndex: 1 });
    expect(adapter.getLocator()).toMatchObject({
      pageIndex: 1,
      pageHalf: "right",
      totalProgression: 0.375,
    });
    expect(container.querySelectorAll("canvas")).toHaveLength(1);
    await adapter.goNext();
    expect(adapter.getLocator()).toMatchObject({
      pageIndex: 1,
      pageHalf: "left",
      totalProgression: 0.5,
    });
    await adapter.goNext();
    expect(adapter.getLocator()?.pageIndex).toBe(2);
    adapter.destroy();
  });
});
