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
import { comicSpread, nextComicSpreadPage } from "./comicLayout.js";

GlobalWorkerOptions.workerSrc = workerSrc;

/** PDF.js renderer behind the shared ReaderAdapter contract. Locations use
 * representation-scoped, zero-based page identity and never depend on zoom. */
export class PdfJsAdapter implements ReaderAdapter {
  private task: PDFDocumentLoadingTask | null = null;
  private document: PDFDocumentProxy | null = null;
  private renderTask: RenderTask | null = null;
  private observer: ResizeObserver | null = null;
  private continuousObserver: IntersectionObserver | null = null;
  private continuousTasks = new Map<number, RenderTask>();
  private continuousPending = new Set<number>();
  private continuousRendered = new Set<number>();
  private continuousScrollHandler: (() => void) | null = null;
  private locator: ReadingLocator | null = null;
  private locatorCallback: ((locator: ReadingLocator) => void) | null = null;
  private container: HTMLElement | null = null;
  private destroyed = false;
  private preferences: TypographyPreferences = {};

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
      this.observer = new ResizeObserver(() => {
        if (this.isContinuous()) this.renderContinuous();
        else void this.renderCurrentPage();
      });
      this.observer.observe(this.container);
    }
  }

  destroy() {
    this.destroyed = true;
    this.observer?.disconnect();
    this.observer = null;
    this.continuousObserver?.disconnect();
    this.continuousObserver = null;
    if (this.container && this.continuousScrollHandler) this.container.removeEventListener("scroll", this.continuousScrollHandler);
    this.continuousScrollHandler = null;
    for (const task of this.continuousTasks.values()) task.cancel();
    this.continuousTasks.clear();
    this.continuousPending.clear();
    this.continuousRendered.clear();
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
    if (this.isContinuous()) {
      this.renderContinuous();
      this.scrollToPage(next);
    } else await this.renderCurrentPage();
    this.locatorCallback?.(this.locator);
  }

  async goNext() {
    if (!this.locator || !this.document || this.locator.pageIndex! >= this.document.numPages - 1) return false;
    const current = this.locator.pageIndex!;
    const document = this.document;
    const next = this.shouldSpread() ? nextComicSpreadPage(Array.from({ length: document.numPages }, (_, i) => i), current, 1) : current + 1;
    if (next == null) return false;
    if (this.isContinuous()) return this.scrollToPage(next);
    await this.goTo(this.makeLocator(next));
    return true;
  }

  async goPrevious() {
    if (!this.locator || !this.document || this.locator.pageIndex! <= 0) return false;
    const current = this.locator.pageIndex!;
    const document = this.document;
    const previous = this.shouldSpread() ? nextComicSpreadPage(Array.from({ length: document.numPages }, (_, i) => i), current, -1) : current - 1;
    if (previous == null) return false;
    if (this.isContinuous()) return this.scrollToPage(previous);
    await this.goTo(this.makeLocator(previous));
    return true;
  }

  onLocatorChange(cb: (locator: ReadingLocator) => void) {
    this.locatorCallback = cb;
  }

  setTypography(prefs: TypographyPreferences) {
    this.preferences = prefs;
    void this.renderCurrentPage();
  }

  getCapabilities(): PublicationCapabilities {
    return {
      hasToc: (this.document?.numPages ?? 0) > 0,
      isReflowable: false,
      hasMediaOverlays: false,
      supportsBookmarks: true,
      supportsAnnotations: false,
    };
  }

  getToc(): TocEntry[] {
    const total = Math.min(this.document?.numPages ?? 0, 200);
    return Array.from({ length: total }, (_, pageIndex) => ({
      href: `page:${pageIndex + 1}`,
      title: `Page ${pageIndex + 1}`,
    }));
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

  private shouldSpread() {
    return this.preferences.comicLayout === "spread" && (this.container?.clientWidth ?? 0) >= 720;
  }

  private isContinuous() {
    return ["scroll", "continuous_horizontal", "continuous_vertical", "webtoon"].includes(this.preferences.comicLayout ?? "");
  }

  private isHorizontalContinuous() {
    return this.preferences.comicLayout === "continuous_horizontal";
  }

  private async renderCurrentPage() {
    const document = this.document;
    const container = this.container;
    const pageIndex = this.locator?.pageIndex;
    if (!document || !container || pageIndex == null || this.destroyed) return;
    if (this.isContinuous()) {
      this.renderContinuous();
      return;
    }
    this.renderTask?.cancel();
    const pageIndices = [pageIndex];
    if (this.shouldSpread()) {
      pageIndices.splice(0, pageIndices.length, ...comicSpread(Array.from({ length: document.numPages }, (_, i) => i), pageIndex));
    }
    const zoomPercent = this.preferences.comicZoom ?? 100;
    container.style.overflow = zoomPercent > 100 || this.preferences.comicFit === "original" ? "auto" : "hidden";
    const wrapper = container.ownerDocument.createElement("div");
    wrapper.style.display = "flex";
    wrapper.style.alignItems = "center";
    wrapper.style.justifyContent = "center";
    wrapper.style.width = "100%";
    wrapper.style.height = "100%";
    wrapper.style.gap = "0.5rem";
    wrapper.style.flexDirection = this.preferences.comicDirection === "rtl" ? "row-reverse" : "row";
    container.replaceChildren(wrapper);
    for (const index of pageIndices) {
      const page = await document.getPage(index + 1);
      if (this.destroyed || this.document !== document || this.container !== container) return;
      const viewport = page.getViewport({ scale: 1 });
      const availableWidth = Math.max(container.clientWidth / pageIndices.length, 1);
      const availableHeight = Math.max(container.clientHeight, 1);
      const fit = this.preferences.comicFit ?? "contain";
      const fitScale = fit === "width"
        ? availableWidth / viewport.width
        : fit === "height"
          ? availableHeight / viewport.height
          : fit === "original"
            ? 1
            : Math.min(availableWidth / viewport.width, availableHeight / viewport.height);
      const zoom = Math.max(0.5, Math.min(3, (this.preferences.comicZoom ?? 100) / 100));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const scale = Math.max(Math.min(2, fitScale * zoom), 0.1);
      const rendered = page.getViewport({ scale: scale * dpr });
      const canvas = documentCanvas(container.ownerDocument);
      canvas.width = Math.ceil(rendered.width);
      canvas.height = Math.ceil(rendered.height);
      canvas.style.width = `${rendered.width / dpr}px`;
      canvas.style.height = `${rendered.height / dpr}px`;
      canvas.style.filter = `brightness(${this.preferences.comicBrightness ?? 100}%) contrast(${this.preferences.comicContrast ?? 100}%) grayscale(${this.preferences.comicGrayscale ? 1 : 0})`;
      canvas.style.clipPath = cropClip(this.preferences.comicCrop, this.preferences.comicCropPercent);
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Page ${index + 1} of ${document.numPages}`);
      wrapper.append(canvas);
      this.renderTask = page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport: rendered });
      try {
        await this.renderTask.promise;
      } catch (error) {
        if (!(error instanceof Error && error.name === "RenderingCancelledException")) throw error;
      }
    }
  }

  private scrollToPage(index: number) {
    const page = this.container?.querySelector<HTMLElement>(`[data-pdf-page="${index}"]`);
    if (!page) return false;
    this.locator = this.makeLocator(index);
    page.scrollIntoView({ block: "start", inline: this.isHorizontalContinuous() ? "start" : "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    this.locatorCallback?.(this.locator);
    return true;
  }

  private renderContinuous() {
    const document = this.document;
    const container = this.container;
    const currentIndex = this.locator?.pageIndex ?? 0;
    if (!document || !container || this.destroyed) return;
    this.continuousObserver?.disconnect();
    if (this.continuousScrollHandler) container.removeEventListener("scroll", this.continuousScrollHandler);
    this.continuousScrollHandler = null;
    for (const task of this.continuousTasks.values()) task.cancel();
    this.continuousTasks.clear();
    this.continuousPending.clear();
    this.continuousRendered.clear();
    const horizontal = this.isHorizontalContinuous();
    container.style.overflowX = horizontal ? "auto" : "hidden";
    container.style.overflowY = horizontal ? "hidden" : "auto";
    container.style.scrollSnapType = horizontal ? "x mandatory" : "y proximity";
    container.style.display = horizontal ? "flex" : "block";
    container.style.flexDirection = horizontal && this.preferences.comicDirection === "rtl" ? "row-reverse" : "row";
    const fragment = container.ownerDocument.createDocumentFragment();
    for (let index = 0; index < document.numPages; index += 1) {
      const section = container.ownerDocument.createElement("section");
      section.dataset.pdfPage = String(index);
      section.setAttribute("aria-label", `Page ${index + 1} of ${document.numPages}`);
      section.style.width = "100%";
      section.style.minWidth = horizontal ? "100%" : "0";
      section.style.flex = horizontal ? "0 0 100%" : "0 0 auto";
      section.style.scrollSnapAlign = horizontal ? "start" : "none";
      section.style.minHeight = horizontal ? "100%" : this.preferences.comicLayout === "webtoon" ? "0" : "65vh";
      section.style.display = "flex";
      section.style.alignItems = "center";
      section.style.justifyContent = "center";
      const gap = this.preferences.comicLayout === "webtoon" ? 0 : this.preferences.comicPageGap ?? 16;
      section.style.margin = horizontal ? `0 ${gap}px 0 0` : `0 auto ${gap}px`;
      fragment.append(section);
    }
    container.replaceChildren(fragment);
    const target = container.querySelector<HTMLElement>(`[data-pdf-page="${currentIndex}"]`);
    if (target) {
      if (horizontal) container.scrollLeft = Math.max(0, target.offsetLeft - container.offsetLeft);
      else container.scrollTop = Math.max(0, target.offsetTop - container.offsetTop);
    }

    const renderOne = async (section: HTMLElement) => {
      const index = Number(section.dataset.pdfPage);
      if (!Number.isSafeInteger(index) || index < 0 || index >= document.numPages || section.querySelector("canvas") || this.continuousPending.has(index)) return;
      this.continuousPending.add(index);
      let page;
      try {
        page = await document.getPage(index + 1);
      } catch {
        this.continuousPending.delete(index);
        return;
      }
      if (this.destroyed || this.document !== document || this.container !== container) {
        this.continuousPending.delete(index);
        return;
      }
      const base = page.getViewport({ scale: 1 });
      const fit = this.preferences.comicFit ?? "contain";
      const scaleForFit = fit === "original" ? 1 : fit === "height" || horizontal
        ? Math.max(container.clientHeight / base.height, 0.1)
        : Math.max((container.clientWidth || 800) / base.width, 0.1);
      const zoom = Math.max(0.5, Math.min(3, (this.preferences.comicZoom ?? 100) / 100));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({ scale: Math.max(0.1, Math.min(3, scaleForFit * zoom * dpr)) });
      const canvas = documentCanvas(container.ownerDocument);
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = `${viewport.width / dpr}px`;
      canvas.style.height = `${viewport.height / dpr}px`;
      canvas.style.maxWidth = "100%";
      canvas.style.filter = `brightness(${this.preferences.comicBrightness ?? 100}%) contrast(${this.preferences.comicContrast ?? 100}%) grayscale(${this.preferences.comicGrayscale ? 1 : 0})`;
      canvas.style.clipPath = cropClip(this.preferences.comicCrop, this.preferences.comicCropPercent);
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", `Page ${index + 1} of ${document.numPages}`);
      section.replaceChildren(canvas);
      const task = page.render({ canvas, canvasContext: canvas.getContext("2d")!, viewport });
      this.continuousTasks.set(index, task);
      this.continuousRendered.add(index);
      try { await task.promise; } catch (error) {
        if (!(error instanceof Error && error.name === "RenderingCancelledException")) throw error;
      } finally {
        this.continuousPending.delete(index);
        if (this.continuousTasks.get(index) === task) this.continuousTasks.delete(index);
      }
    };

    if (typeof IntersectionObserver === "undefined") {
      const sections = [...container.querySelectorAll<HTMLElement>("[data-pdf-page]")];
      const renderWindow = () => {
        const bounds = container.getBoundingClientRect();
        const visible = sections.filter((section) => {
          const rect = section.getBoundingClientRect();
          return horizontal
            ? rect.right >= bounds.left && rect.left <= bounds.right
            : rect.bottom >= bounds.top && rect.top <= bounds.bottom;
        });
        const focus = visible[0] ?? sections[Math.max(0, Math.min(sections.length - 1, this.locator?.pageIndex ?? 0))];
        const focusIndex = Number(focus?.dataset.pdfPage ?? 0);
        for (const section of sections) {
          const index = Number(section.dataset.pdfPage);
          if (Math.abs(index - focusIndex) <= 2 && (visible.includes(section) || Math.abs(index - focusIndex) <= 1)) void renderOne(section);
        }
        const current = visible.reduce<HTMLElement | null>((best, section) => {
          if (!best) return section;
          const a = section.getBoundingClientRect();
          const b = best.getBoundingClientRect();
          const center = horizontal ? bounds.left + bounds.width / 2 : bounds.top + bounds.height / 2;
          const aCenter = horizontal ? a.left + a.width / 2 : a.top + a.height / 2;
          const bCenter = horizontal ? b.left + b.width / 2 : b.top + b.height / 2;
          return Math.abs(aCenter - center) < Math.abs(bCenter - center) ? section : best;
        }, null);
        const currentIndex = Number(current?.dataset.pdfPage);
        if (Number.isSafeInteger(currentIndex) && currentIndex !== this.locator?.pageIndex) {
          this.locator = this.makeLocator(currentIndex);
          this.locatorCallback?.(this.locator);
        }
        for (const index of this.continuousRendered) {
          if (Math.abs(index - focusIndex) <= 2) continue;
          container.querySelector<HTMLElement>(`[data-pdf-page="${index}"]`)?.replaceChildren();
          this.continuousRendered.delete(index);
        }
      };
      this.continuousScrollHandler = renderWindow;
      container.addEventListener("scroll", renderWindow, { passive: true });
      renderWindow();
      return;
    }
    const candidates = new Map<HTMLElement, number>();
    this.continuousObserver = new IntersectionObserver((entries) => {
      let visible: { index: number; ratio: number } | null = null;
      for (const entry of entries) {
        const section = entry.target as HTMLElement;
        const index = Number(section.dataset.pdfPage);
        if (entry.isIntersecting) {
          void renderOne(section);
          if (!visible || entry.intersectionRatio > visible.ratio) visible = { index, ratio: entry.intersectionRatio };
          candidates.set(section, entry.intersectionRatio);
        } else candidates.delete(section);
      }
      const mostVisible = [...candidates.entries()].sort((a, b) => b[1] - a[1])[0];
      const selected = mostVisible ? Number(mostVisible[0].dataset.pdfPage) : visible?.index;
      if (selected !== undefined && Number.isSafeInteger(selected) && selected !== this.locator?.pageIndex) {
        this.locator = this.makeLocator(selected);
        this.locatorCallback?.(this.locator);
      }
      if (selected !== undefined && Number.isSafeInteger(selected)) {
        for (const index of this.continuousRendered) {
          if (Math.abs(index - selected) <= 2) continue;
          container.querySelector<HTMLElement>(`[data-pdf-page="${index}"]`)?.replaceChildren();
          this.continuousRendered.delete(index);
        }
      }
      for (const index of [...this.continuousTasks.keys()]) {
        if (![...candidates.keys()].some((section) => Math.abs(Number(section.dataset.pdfPage) - index) <= 2)) {
          this.continuousTasks.get(index)?.cancel();
          this.continuousTasks.delete(index);
        }
      }
    }, { root: container, threshold: [0.1, 0.5, 0.9] });
    for (const section of container.querySelectorAll<HTMLElement>("[data-pdf-page]")) this.continuousObserver.observe(section);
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

function cropClip(mode?: string, amount = 0) {
  const inset = mode === "manual" ? amount : mode === "auto" ? 2 : 0;
  return inset > 0 ? `inset(${inset}% ${inset}% ${inset}% ${inset}%)` : "none";
}

function reducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}
