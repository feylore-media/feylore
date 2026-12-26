import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type RenderTask,
} from "pdfjs-dist";
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { ReadingLocator } from "@shared/books";
import type {
  OverlayState,
  PublicationCapabilities,
  ReaderAdapter,
  TextSelectionPayload,
  TocEntry,
  TypographyPreferences,
} from "./types.js";

GlobalWorkerOptions.workerSrc = workerSrc;

/** PDF.js renderer behind the shared ReaderAdapter contract. Locations use
 * representation-scoped, zero-based page identity and never depend on zoom. */
export class PdfJsAdapter implements ReaderAdapter {
  private task: PDFDocumentLoadingTask | null = null;
  private document: PDFDocumentProxy | null = null;
  private renderTask: RenderTask | null = null;
  private observer: ResizeObserver | null = null;
  private locator: ReadingLocator | null = null;
  private locatorCallback: ((locator: ReadingLocator) => void) | null = null;
  private container: HTMLElement | null = null;
  private destroyed = false;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  async open(url: string, initialLocator?: ReadingLocator) {
    this.destroyed = false;
    this.task = getDocument({
      url,
      withCredentials: true,
      disableAutoFetch: true,
      disableStream: true,
      rangeChunkSize: 64 * 1024,
    });
    this.document = await this.task.promise;
    const requested = initialLocator?.pageIndex ?? 0;
    this.locator = this.makeLocator(Math.max(0, Math.min(this.document.numPages - 1, requested)));
    await this.renderCurrentPage();
    if (this.container && typeof ResizeObserver !== "undefined") {
      this.observer = new ResizeObserver(() => void this.renderCurrentPage());
      this.observer.observe(this.container);
    }
  }

  destroy() {
    this.destroyed = true;
    this.observer?.disconnect();
    this.observer = null;
    this.renderTask?.cancel();
    this.renderTask = null;
    this.task?.destroy();
    this.task = null;
    this.document = null;
    this.locator = null;
    this.locatorCallback = null;
    if (this.container) this.container.replaceChildren();
    this.container = null;
  }

  getLocator() {
    return this.locator;
  }

  async goTo(locator: ReadingLocator) {
    if (!this.document) return;
    const pageIndex = locator.pageIndex ?? parsePageHref(locator.href) ?? 0;
    const next = Math.max(0, Math.min(this.document.numPages - 1, pageIndex));
    this.locator = this.makeLocator(next);
    await this.renderCurrentPage();
    this.locatorCallback?.(this.locator);
  }

  async goNext() {
    if (!this.locator || !this.document || this.locator.pageIndex! >= this.document.numPages - 1) return false;
    await this.goTo(this.makeLocator(this.locator.pageIndex! + 1));
    return true;
  }

  async goPrevious() {
    if (!this.locator || this.locator.pageIndex! <= 0) return false;
    await this.goTo(this.makeLocator(this.locator.pageIndex! - 1));
    return true;
  }

  onLocatorChange(cb: (locator: ReadingLocator) => void) {
    this.locatorCallback = cb;
  }

  setTypography(_prefs: TypographyPreferences) {}

  getCapabilities(): PublicationCapabilities {
    return {
      hasToc: false,
      isReflowable: false,
      hasMediaOverlays: false,
      supportsBookmarks: true,
      supportsAnnotations: false,
    };
  }

  getToc(): TocEntry[] {
    return [];
  }

  onTextSelected(_cb: (selection: TextSelectionPayload) => void) {}
  onOverlayStateChange(_cb: (state: OverlayState) => void) {}
  async playOverlay() {}
  pauseOverlay() {}
  stopOverlay() {}
  async overlayNextSegment() {}
  async overlayPreviousSegment() {}
  toggleTts(_enabled: boolean) {}

  private makeLocator(pageIndex: number): ReadingLocator {
    const total = this.document?.numPages ?? 0;
    return {
      type: "page",
      pageIndex,
      href: `page:${pageIndex + 1}`,
      pageLabel: String(pageIndex + 1),
      progression: 0,
      totalProgression: total > 0 ? (pageIndex + 1) / total : 0,
    };
  }

  private async renderCurrentPage() {
    const document = this.document;
    const container = this.container;
    const pageIndex = this.locator?.pageIndex;
    if (!document || !container || pageIndex == null || this.destroyed) return;
    this.renderTask?.cancel();
    const page = await document.getPage(pageIndex + 1);
    if (this.destroyed || this.document !== document || this.container !== container) return;
    const viewport = page.getViewport({ scale: 1 });
    const availableWidth = Math.max(container.clientWidth, 1);
    const availableHeight = Math.max(container.clientHeight, 1);
    const scale = Math.min(2, availableWidth / viewport.width, availableHeight / viewport.height);
    const rendered = page.getViewport({ scale: Math.max(scale, 0.1) * Math.min(window.devicePixelRatio || 1, 2) });
    const canvas = documentCanvas(container.ownerDocument);
    canvas.width = Math.ceil(rendered.width);
    canvas.height = Math.ceil(rendered.height);
    canvas.style.width = `${rendered.width / Math.min(window.devicePixelRatio || 1, 2)}px`;
    canvas.style.height = `${rendered.height / Math.min(window.devicePixelRatio || 1, 2)}px`;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `Page ${pageIndex + 1} of ${document.numPages}`);
    container.replaceChildren(canvas);
    this.renderTask = page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport: rendered });
    try {
      await this.renderTask.promise;
    } catch (error) {
      if (!(error instanceof Error && error.name === "RenderingCancelledException")) throw error;
    }
  }
}

function parsePageHref(href?: string) {
  const match = /^page:(\d+)$/.exec(href ?? "");
  return match ? Number(match[1]) - 1 : undefined;
}

function documentCanvas(owner: Document) {
  const canvas = owner.createElement("canvas");
  canvas.style.display = "block";
  canvas.style.margin = "auto";
  canvas.style.maxWidth = "100%";
  canvas.style.maxHeight = "100%";
  return canvas;
}
