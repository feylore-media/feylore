import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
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
import { comicSpread } from "./comicLayout.js";
import readerStyles from "../reader.module.css";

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
  private continuousPages = new Map<number, PDFPageProxy>();
  private continuousPending = new Set<number>();
  private continuousRendered = new Set<number>();
  private continuousScrollHandler: (() => void) | null = null;
  private locator: ReadingLocator | null = null;
  private locatorCallback: ((locator: ReadingLocator) => void) | null = null;
  private container: HTMLElement | null = null;
  private destroyed = false;
  private preferences: TypographyPreferences = {};
  private pageSizes = new Map<number, { width: number; height: number }>();
  private prefetchedPages = new Map<number, PDFPageProxy>();
  private prefetchPending = new Map<number, Promise<void>>();
  private activePrefetchIndices = new Set<number>();
  private navigationDirection: -1 | 1 = 1;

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
    const pageIndex = Math.max(
      0,
      Math.min(this.document.numPages - 1, requested),
    );
    await this.measureNearbyPages(pageIndex);
    this.locator = this.makeLocator(
      pageIndex,
      initialLocator?.pageHalf ?? undefined,
      initialLocator?.viewportOffsetY ?? undefined,
    );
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
    if (this.container && this.continuousScrollHandler)
      this.container.removeEventListener(
        "scroll",
        this.continuousScrollHandler,
      );
    this.continuousScrollHandler = null;
    for (const task of this.continuousTasks.values()) task.cancel();
    this.continuousTasks.clear();
    for (const page of this.continuousPages.values()) page.cleanup();
    this.continuousPages.clear();
    this.continuousPending.clear();
    this.continuousRendered.clear();
    this.pageSizes.clear();
    for (const page of this.prefetchedPages.values()) page.cleanup();
    this.prefetchedPages.clear();
    this.activePrefetchIndices.clear();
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
    if (this.locator?.pageIndex != null && next !== this.locator.pageIndex)
      this.navigationDirection = next > this.locator.pageIndex ? 1 : -1;
    await this.measureNearbyPages(next);
    const half = this.isSplitWide(next)
      ? (locator.pageHalf ?? undefined)
      : undefined;
    this.locator = this.makeLocator(
      next,
      half,
      locator.viewportOffsetY ?? undefined,
    );
    if (this.isContinuous()) {
      this.renderContinuous();
      this.scrollToPage(next, locator.viewportOffsetY ?? undefined);
    } else await this.renderCurrentPage();
    this.locatorCallback?.(this.locator);
  }

  async goNext() {
    if (!this.locator || !this.document) return false;
    const current = this.locator.pageIndex!;
    this.navigationDirection = 1;
    const document = this.document;
    if (this.isSplitWide(current)) {
      if (!this.locator.pageHalf) {
        await this.goTo(this.makeLocator(current, this.firstHalf()));
        return true;
      }
      if (this.locator.pageHalf === this.firstHalf()) {
        await this.goTo(this.makeLocator(current, this.secondHalf()));
        return true;
      }
    }
    if (current >= document.numPages - 1) return false;
    const next = this.shouldSpread()
      ? this.nextSpreadPage(current, 1)
      : current + 1;
    if (next == null) return false;
    if (this.isContinuous()) return this.scrollToPage(next);
    await this.goTo(this.makeLocator(next));
    return true;
  }

  async goPrevious() {
    if (!this.locator || !this.document) return false;
    const current = this.locator.pageIndex!;
    this.navigationDirection = -1;
    if (
      this.isSplitWide(current) &&
      this.locator.pageHalf === this.secondHalf()
    ) {
      await this.goTo(this.makeLocator(current, this.firstHalf()));
      return true;
    }
    if (current <= 0) return false;
    const previous = this.shouldSpread()
      ? this.nextSpreadPage(current, -1)
      : current - 1;
    if (previous == null) return false;
    if (this.isContinuous()) return this.scrollToPage(previous);
    await this.measureNearbyPages(previous);
    await this.goTo(
      this.makeLocator(
        previous,
        this.isSplitWide(previous) ? this.secondHalf() : undefined,
      ),
    );
    return true;
  }

  onLocatorChange(cb: (locator: ReadingLocator) => void) {
    this.locatorCallback = cb;
  }

  setTypography(prefs: TypographyPreferences) {
    const current = this.locator;
    this.preferences = prefs;
    if (current?.pageIndex != null && !this.isSplitWide(current.pageIndex)) {
      this.locator = this.makeLocator(
        current.pageIndex,
        undefined,
        current.viewportOffsetY ?? undefined,
      );
    } else if (current?.pageIndex != null && current.pageHalf) {
      this.locator = this.makeLocator(
        current.pageIndex,
        current.pageHalf ?? undefined,
        current.viewportOffsetY ?? undefined,
      );
    }
    void this.renderCurrentPage().then(() => {
      if (this.locator && current?.pageHalf)
        this.locatorCallback?.(this.locator);
    });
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

  private makeLocator(
    pageIndex: number,
    pageHalf?: "left" | "right",
    viewportOffsetY?: number,
  ): ReadingLocator {
    const total = this.document?.numPages ?? 0;
    const half =
      pageHalf &&
      (!this.pageSizes.has(pageIndex) || this.isSplitWide(pageIndex))
        ? pageHalf
        : undefined;
    const position = half
      ? pageIndex + (half === this.firstHalf() ? 0.5 : 1)
      : pageIndex + (viewportOffsetY ?? 1);
    return {
      type: "page",
      pageIndex,
      pageHalf: half ?? null,
      href: `page:${pageIndex + 1}${half ? `#${half}` : ""}`,
      pageLabel: String(pageIndex + 1),
      progression: 0,
      viewportOffsetY: viewportOffsetY ?? null,
      totalProgression: total > 0 ? Math.min(1, position / total) : 0,
    };
  }

  private shouldSpread() {
    return (
      this.preferences.comicLayout === "spread" &&
      (this.container?.clientWidth ?? 0) >= 720
    );
  }

  private isSplitWide(pageIndex: number) {
    const size = this.pageSizes.get(pageIndex);
    return Boolean(
      this.preferences.comicSplitWidePages &&
      size &&
      size.width / size.height >= 1.3 &&
      !this.isContinuous(),
    );
  }

  private firstHalf(): "left" | "right" {
    return this.preferences.comicDirection === "rtl" ? "right" : "left";
  }

  private secondHalf(): "left" | "right" {
    return this.firstHalf() === "left" ? "right" : "left";
  }

  private spread(pageIndex: number) {
    if (!this.document) return [pageIndex];
    return comicSpread(
      Array.from({ length: this.document.numPages }, (_, index) => index),
      pageIndex,
      { wide: (index) => this.isSplitWide(index) || this.isKnownWide(index) },
    );
  }

  private isKnownWide(pageIndex: number) {
    const size = this.pageSizes.get(pageIndex);
    return Boolean(size && size.width / size.height >= 1.3);
  }

  private nextSpreadPage(pageIndex: number, direction: -1 | 1) {
    const total = this.document?.numPages ?? 0;
    const pages = Array.from({ length: total }, (_, index) => index);
    const groups: number[][] = [];
    for (let index = 0; index < pages.length;) {
      const group = comicSpread(pages, pages[index]!, {
        wide: (candidate) => this.isKnownWide(candidate),
      });
      groups.push(group);
      index += Math.max(1, group.length);
    }
    const at = groups.findIndex((group) => group.includes(pageIndex));
    const next = groups[at + direction];
    return direction > 0 ? next?.[0] : next?.at(-1);
  }

  private prefetchRadius() {
    return this.preferences.comicDataSaver
      ? 0
      : Math.min(3, Math.max(0, this.preferences.comicPrefetchPages ?? 1));
  }

  private async measureNearbyPages(pageIndex: number) {
    const document = this.document;
    if (!document) return;
    const start = Math.max(0, pageIndex - 2);
    const end = Math.min(document.numPages - 1, pageIndex + 2);
    for (let index = start; index <= end; index += 1) {
      if (this.pageSizes.has(index)) continue;
      try {
        const page = await document.getPage(index + 1);
        const viewport = page.getViewport({ scale: 1 });
        this.pageSizes.set(index, {
          width: viewport.width,
          height: viewport.height,
        });
      } catch {
        // The selected page render reports failures; adjacent dimension probes are optional.
      }
    }
  }

  private async prefetchAfter(afterIndex: number) {
    const document = this.document;
    if (!document) return;
    const count = this.preferences.comicDataSaver
      ? 0
      : Math.min(3, Math.max(0, this.preferences.comicPrefetchPages ?? 1));
    const requested = Array.from(
      { length: count },
      (_, offset) => afterIndex + this.navigationDirection * (offset + 1),
    ).filter((index) => index >= 0 && index < document.numPages);
    const keep = new Set(requested);
    this.activePrefetchIndices = keep;
    for (const [index, page] of this.prefetchedPages) {
      if (keep.has(index)) continue;
      page.cleanup();
      this.prefetchedPages.delete(index);
    }
    for (const index of requested) {
      if (
        this.prefetchedPages.has(index) ||
        this.prefetchPending.has(index) ||
        this.destroyed
      )
        continue;
      if (this.prefetchPending.size >= count) break;
      const pending = document
        .getPage(index + 1)
        .then((page) => {
          if (this.prefetchPending.get(index) === pending)
            this.prefetchPending.delete(index);
          if (
            this.destroyed ||
            this.document !== document ||
            !this.activePrefetchIndices.has(index)
          ) {
            page.cleanup();
            return;
          }
          const viewport = page.getViewport({ scale: 1 });
          this.pageSizes.set(index, {
            width: viewport.width,
            height: viewport.height,
          });
          this.prefetchedPages.set(index, page);
        })
        .catch(() => {
          if (this.prefetchPending.get(index) === pending)
            this.prefetchPending.delete(index);
          // Navigation will surface the page-specific failure if the user opens it.
        });
      this.prefetchPending.set(index, pending);
    }
  }

  private showUnavailable(container: HTMLElement, index: number) {
    if (this.destroyed || !this.container?.contains(container)) return;
    const message = this.container.ownerDocument.createElement("div");
    message.className = readerStyles.readerError;
    message.setAttribute("role", "status");
    const text = this.container.ownerDocument.createElement("p");
    text.textContent = `Page ${index + 1} could not be rendered. Retry or continue to another page.`;
    const retry = this.container.ownerDocument.createElement("button");
    retry.className = readerStyles.readerPageRetry;
    retry.type = "button";
    retry.textContent = "Retry page";
    retry.addEventListener("click", (event) => {
      event.stopPropagation();
      void this.goTo(this.makeLocator(index));
    });
    message.append(text, retry);
    container.replaceChildren(message);
  }

  private isContinuous() {
    return [
      "scroll",
      "continuous_horizontal",
      "continuous_vertical",
      "webtoon",
    ].includes(this.preferences.comicLayout ?? "");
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
    await this.measureNearbyPages(pageIndex);
    if (this.isSplitWide(pageIndex) && !this.locator?.pageHalf) {
      this.locator = this.makeLocator(pageIndex, this.firstHalf());
      this.locatorCallback?.(this.locator);
    } else if (!this.isSplitWide(pageIndex) && this.locator?.pageHalf) {
      this.locator = this.makeLocator(pageIndex);
    }
    const pageIndices = this.shouldSpread()
      ? this.spread(pageIndex)
      : [pageIndex];
    const zoomPercent = this.preferences.comicZoom ?? 100;
    container.style.overflow =
      zoomPercent > 100 || this.preferences.comicFit === "original"
        ? "auto"
        : "hidden";
    const wrapper = container.ownerDocument.createElement("div");
    wrapper.style.display = "flex";
    wrapper.style.alignItems = "center";
    wrapper.style.justifyContent = "center";
    wrapper.style.width = "100%";
    wrapper.style.height = "100%";
    wrapper.style.gap = "0.5rem";
    wrapper.style.flexDirection =
      this.preferences.comicDirection === "rtl" ? "row-reverse" : "row";
    const pan = zoomPercent > 100 || this.preferences.comicFit === "original";
    wrapper.style.overflow = pan ? "auto" : "hidden";
    container.replaceChildren(wrapper);
    for (const index of pageIndices) {
      const pageFrame = container.ownerDocument.createElement("div");
      pageFrame.style.display = "flex";
      pageFrame.style.alignItems = "center";
      pageFrame.style.justifyContent = "center";
      pageFrame.style.width = pageIndices.length > 1 ? "50%" : "100%";
      pageFrame.style.height = "100%";
      pageFrame.style.overflow = pan ? "auto" : "hidden";
      pageFrame.tabIndex = pan ? 0 : -1;
      wrapper.append(pageFrame);
      let page: Awaited<ReturnType<PDFDocumentProxy["getPage"]>>;
      try {
        page = await document.getPage(index + 1);
      } catch {
        this.showUnavailable(pageFrame, index);
        continue;
      }
      if (
        this.destroyed ||
        this.document !== document ||
        this.container !== container
      )
        return;
      const viewport = page.getViewport({ scale: 1 });
      const availableWidth = Math.max(
        container.clientWidth / pageIndices.length,
        1,
      );
      const availableHeight = Math.max(container.clientHeight, 1);
      const fit = this.preferences.comicFit ?? "contain";
      const fitScale =
        fit === "width"
          ? availableWidth / viewport.width
          : fit === "height"
            ? availableHeight / viewport.height
            : fit === "original"
              ? 1
              : Math.min(
                  availableWidth / viewport.width,
                  availableHeight / viewport.height,
                );
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const scale = Math.max(Math.min(2, fitScale), 0.1);
      const rendered = page.getViewport({ scale: scale * dpr });
      const canvas = documentCanvas(container.ownerDocument);
      canvas.width = Math.ceil(rendered.width);
      canvas.height = Math.ceil(rendered.height);
      canvas.style.width = `${rendered.width / dpr}px`;
      canvas.style.height = `${rendered.height / dpr}px`;
      canvas.style.filter = `brightness(${this.preferences.comicBrightness ?? 100}%) contrast(${this.preferences.comicContrast ?? 100}%) grayscale(${this.preferences.comicGrayscale ? 1 : 0})`;
      canvas.style.clipPath = cropClip(
        this.preferences.comicCrop,
        this.preferences.comicCropPercent,
      );
      const half =
        this.locator?.pageIndex === index ? this.locator.pageHalf : undefined;
      canvas.style.transformOrigin =
        half === "right" ? "right center" : "left center";
      canvas.style.transform = `scale(${Math.max(0.5, Math.min(3, (this.preferences.comicZoom ?? 100) / 100)) * (half ? 2 : 1)})`;
      canvas.setAttribute("role", "img");
      canvas.setAttribute(
        "aria-label",
        `Page ${index + 1} of ${document.numPages}`,
      );
      pageFrame.append(canvas);
      this.renderTask = page.render({
        canvas,
        canvasContext: canvas.getContext("2d")!,
        viewport: rendered,
      });
      try {
        await this.renderTask.promise;
      } catch (error) {
        if (!(
          error instanceof Error && error.name === "RenderingCancelledException"
        )) {
          this.showUnavailable(pageFrame, index);
        }
      }
    }
    this.prefetchAfter(pageIndices.at(-1) ?? pageIndex);
  }

  private scrollToPage(index: number, viewportOffsetY?: number) {
    const container = this.container;
    const page = container?.querySelector<HTMLElement>(
      `[data-pdf-page="${index}"]`,
    );
    if (!page || !container) return false;
    this.locator = this.makeLocator(index, undefined, viewportOffsetY);
    const horizontal = this.isHorizontalContinuous();
    const offset = viewportOffsetY ?? 0;
    const left = Math.max(
      0,
      page.offsetLeft -
        container.offsetLeft +
        (horizontal ? page.offsetWidth * offset : 0),
    );
    const top = Math.max(
      0,
      page.offsetTop -
        container.offsetTop +
        (!horizontal ? page.offsetHeight * offset : 0),
    );
    const behavior = reducedMotion() ? "instant" : "smooth";
    if (typeof container.scrollTo === "function")
      container.scrollTo({ left, top, behavior });
    else if (horizontal) container.scrollLeft = left;
    else container.scrollTop = top;
    this.locatorCallback?.(this.locator);
    return true;
  }

  private renderContinuous() {
    const document = this.document;
    const container = this.container;
    const currentIndex = this.locator?.pageIndex ?? 0;
    if (!document || !container || this.destroyed) return;
    this.activePrefetchIndices.clear();
    for (const page of this.prefetchedPages.values()) page.cleanup();
    this.prefetchedPages.clear();
    this.continuousObserver?.disconnect();
    if (this.continuousScrollHandler)
      container.removeEventListener("scroll", this.continuousScrollHandler);
    this.continuousScrollHandler = null;
    for (const task of this.continuousTasks.values()) task.cancel();
    this.continuousTasks.clear();
    this.continuousPending.clear();
    this.continuousRendered.clear();
    for (const page of this.continuousPages.values()) page.cleanup();
    this.continuousPages.clear();
    const horizontal = this.isHorizontalContinuous();
    container.style.overflowX = horizontal ? "auto" : "hidden";
    container.style.overflowY = horizontal ? "hidden" : "auto";
    container.style.scrollSnapType = horizontal ? "x mandatory" : "y proximity";
    container.style.display = horizontal ? "flex" : "block";
    container.style.flexDirection =
      horizontal && this.preferences.comicDirection === "rtl"
        ? "row-reverse"
        : "row";
    const fragment = container.ownerDocument.createDocumentFragment();
    for (let index = 0; index < document.numPages; index += 1) {
      const section = container.ownerDocument.createElement("section");
      section.dataset.pdfPage = String(index);
      section.setAttribute(
        "aria-label",
        `Page ${index + 1} of ${document.numPages}`,
      );
      section.style.width = "100%";
      section.style.minWidth = horizontal ? "100%" : "0";
      section.style.flex = horizontal ? "0 0 100%" : "0 0 auto";
      section.style.scrollSnapAlign = horizontal ? "start" : "none";
      section.style.minHeight = horizontal
        ? "100%"
        : this.preferences.comicLayout === "webtoon"
          ? "0"
          : "65vh";
      section.style.display = "flex";
      section.style.alignItems = "center";
      section.style.justifyContent = "center";
      const gap =
        this.preferences.comicLayout === "webtoon"
          ? 0
          : (this.preferences.comicPageGap ?? 16);
      section.style.margin = horizontal ? `0 ${gap}px 0 0` : `0 auto ${gap}px`;
      fragment.append(section);
    }
    container.replaceChildren(fragment);
    const target = container.querySelector<HTMLElement>(
      `[data-pdf-page="${currentIndex}"]`,
    );
    if (target) {
      if (horizontal)
        container.scrollLeft = Math.max(
          0,
          target.offsetLeft - container.offsetLeft,
        );
      else {
        const offset = this.locator?.viewportOffsetY ?? 0;
        container.scrollTop = Math.max(
          0,
          target.offsetTop - container.offsetTop + target.offsetHeight * offset,
        );
      }
    }

    const renderOne = async (section: HTMLElement) => {
      const index = Number(section.dataset.pdfPage);
      if (
        !Number.isSafeInteger(index) ||
        index < 0 ||
        index >= document.numPages ||
        section.querySelector("canvas") ||
        this.continuousPending.has(index)
      )
        return;
      this.continuousPending.add(index);
      let page;
      try {
        page = await document.getPage(index + 1);
      } catch {
        this.continuousPending.delete(index);
        return;
      }
      if (
        this.destroyed ||
        this.document !== document ||
        this.container !== container
      ) {
        this.continuousPending.delete(index);
        page.cleanup();
        return;
      }
      this.prefetchedPages.delete(index);
      this.continuousPages.set(index, page);
      const base = page.getViewport({ scale: 1 });
      const fit = this.preferences.comicFit ?? "contain";
      const scaleForFit =
        fit === "original"
          ? 1
          : fit === "height" || horizontal
            ? Math.max(container.clientHeight / base.height, 0.1)
            : Math.max((container.clientWidth || 800) / base.width, 0.1);
      const zoom = Math.max(
        0.5,
        Math.min(3, (this.preferences.comicZoom ?? 100) / 100),
      );
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const viewport = page.getViewport({
        scale: Math.max(0.1, Math.min(3, scaleForFit * zoom * dpr)),
      });
      const canvas = documentCanvas(container.ownerDocument);
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      canvas.style.width = `${viewport.width / dpr}px`;
      canvas.style.height = `${viewport.height / dpr}px`;
      canvas.style.maxWidth = "100%";
      canvas.style.filter = `brightness(${this.preferences.comicBrightness ?? 100}%) contrast(${this.preferences.comicContrast ?? 100}%) grayscale(${this.preferences.comicGrayscale ? 1 : 0})`;
      canvas.style.clipPath = cropClip(
        this.preferences.comicCrop,
        this.preferences.comicCropPercent,
      );
      canvas.setAttribute("role", "img");
      canvas.setAttribute(
        "aria-label",
        `Page ${index + 1} of ${document.numPages}`,
      );
      section.replaceChildren(canvas);
      const task = page.render({
        canvas,
        canvasContext: canvas.getContext("2d")!,
        viewport,
      });
      this.continuousTasks.set(index, task);
      this.continuousRendered.add(index);
      try {
        await task.promise;
      } catch (error) {
        if (!(
          error instanceof Error && error.name === "RenderingCancelledException"
        )) {
          this.showUnavailable(section, index);
        }
      } finally {
        this.continuousPending.delete(index);
        if (this.continuousTasks.get(index) === task)
          this.continuousTasks.delete(index);
      }
    };

    if (typeof IntersectionObserver === "undefined") {
      const sections = [
        ...container.querySelectorAll<HTMLElement>("[data-pdf-page]"),
      ];
      const prefetchRadius = this.prefetchRadius();
      const renderWindow = () => {
        const bounds = container.getBoundingClientRect();
        const visible = sections.filter((section) => {
          const rect = section.getBoundingClientRect();
          return horizontal
            ? rect.right >= bounds.left && rect.left <= bounds.right
            : rect.bottom >= bounds.top && rect.top <= bounds.bottom;
        });
        const focus =
          visible[0] ??
          sections[
            Math.max(
              0,
              Math.min(sections.length - 1, this.locator?.pageIndex ?? 0),
            )
          ];
        const focusIndex = Number(focus?.dataset.pdfPage ?? 0);
        for (const section of sections) {
          const index = Number(section.dataset.pdfPage);
          if (
            Math.abs(index - focusIndex) <= prefetchRadius &&
            (visible.includes(section) ||
              Math.abs(index - focusIndex) <= prefetchRadius)
          )
            void renderOne(section);
        }
        const current = visible.reduce<HTMLElement | null>((best, section) => {
          if (!best) return section;
          const a = section.getBoundingClientRect();
          const b = best.getBoundingClientRect();
          const center = horizontal
            ? bounds.left + bounds.width / 2
            : bounds.top + bounds.height / 2;
          const aCenter = horizontal
            ? a.left + a.width / 2
            : a.top + a.height / 2;
          const bCenter = horizontal
            ? b.left + b.width / 2
            : b.top + b.height / 2;
          return Math.abs(aCenter - center) < Math.abs(bCenter - center)
            ? section
            : best;
        }, null);
        const currentIndex = Number(current?.dataset.pdfPage);
        if (Number.isSafeInteger(currentIndex)) {
          const rect = current?.getBoundingClientRect();
          const offset =
            !horizontal && rect?.height
              ? Math.max(0, Math.min(1, (bounds.top - rect.top) / rect.height))
              : undefined;
          if (
            currentIndex !== this.locator?.pageIndex ||
            (offset != null &&
              Math.abs(offset - (this.locator?.viewportOffsetY ?? 0)) >= 0.03)
          ) {
            this.locator = this.makeLocator(currentIndex, undefined, offset);
            this.locatorCallback?.(this.locator);
          }
        }
        for (const index of this.continuousRendered) {
          if (Math.abs(index - focusIndex) <= prefetchRadius) continue;
          container
            .querySelector<HTMLElement>(`[data-pdf-page="${index}"]`)
            ?.replaceChildren();
          this.continuousRendered.delete(index);
          this.continuousPages.get(index)?.cleanup();
          this.continuousPages.delete(index);
        }
        for (const [index, task] of this.continuousTasks) {
          if (Math.abs(index - focusIndex) <= prefetchRadius) continue;
          task.cancel();
          this.continuousTasks.delete(index);
          this.continuousPages.get(index)?.cleanup();
          this.continuousPages.delete(index);
        }
      };
      this.continuousScrollHandler = renderWindow;
      container.addEventListener("scroll", renderWindow, { passive: true });
      renderWindow();
      return;
    }
    const prefetchRadius = this.prefetchRadius();
    const margin = `${prefetchRadius * 75}%`;
    const candidates = new Map<HTMLElement, number>();
    this.continuousObserver = new IntersectionObserver(
      (entries) => {
        let visible: { index: number; ratio: number } | null = null;
        for (const entry of entries) {
          const section = entry.target as HTMLElement;
          const index = Number(section.dataset.pdfPage);
          if (entry.isIntersecting) {
            void renderOne(section);
            if (!visible || entry.intersectionRatio > visible.ratio)
              visible = { index, ratio: entry.intersectionRatio };
            candidates.set(section, entry.intersectionRatio);
          } else candidates.delete(section);
        }
        const bounds = container.getBoundingClientRect();
        const visibleCandidates = [...candidates.entries()].filter(
          ([section]) => {
            const rect = section.getBoundingClientRect();
            return horizontal
              ? rect.right >= bounds.left && rect.left <= bounds.right
              : rect.bottom >= bounds.top && rect.top <= bounds.bottom;
          },
        );
        const mostVisible = visibleCandidates.sort((a, b) => b[1] - a[1])[0];
        const selected = mostVisible
          ? Number(mostVisible[0].dataset.pdfPage)
          : visible?.index;
        if (selected !== undefined && Number.isSafeInteger(selected)) {
          const section = container.querySelector<HTMLElement>(
            `[data-pdf-page="${selected}"]`,
          );
          const rect = section?.getBoundingClientRect();
          const offset =
            !horizontal && rect?.height
              ? Math.max(0, Math.min(1, (bounds.top - rect.top) / rect.height))
              : undefined;
          if (
            selected !== this.locator?.pageIndex ||
            (offset != null &&
              Math.abs(offset - (this.locator?.viewportOffsetY ?? 0)) >= 0.03)
          ) {
            this.locator = this.makeLocator(selected, undefined, offset);
            this.locatorCallback?.(this.locator);
          }
        }
        if (selected !== undefined && Number.isSafeInteger(selected)) {
          for (const index of this.continuousRendered) {
            if (Math.abs(index - selected) <= prefetchRadius) continue;
            container
              .querySelector<HTMLElement>(`[data-pdf-page="${index}"]`)
              ?.replaceChildren();
            this.continuousRendered.delete(index);
            this.continuousPages.get(index)?.cleanup();
            this.continuousPages.delete(index);
          }
        }
        for (const index of [...this.continuousTasks.keys()]) {
          if (
            ![...candidates.keys()].some(
              (section) =>
                Math.abs(Number(section.dataset.pdfPage) - index) <=
                prefetchRadius,
            )
          ) {
            this.continuousTasks.get(index)?.cancel();
            this.continuousTasks.delete(index);
          }
        }
      },
      {
        root: container,
        rootMargin: horizontal
          ? `0px ${margin} 0px ${margin}`
          : `${margin} 0px ${margin} 0px`,
        threshold: [0.1, 0.5, 0.9],
      },
    );
    for (const section of container.querySelectorAll<HTMLElement>(
      "[data-pdf-page]",
    ))
      this.continuousObserver.observe(section);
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
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
