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

interface ComicPageManifest {
  contentRevision?: string;
  revisionMismatch?: boolean;
  pages: Array<{
    pageIndex: number;
    sourceIndex?: number;
    href: string;
    excluded: boolean;
    solo?: boolean;
    split?: boolean;
    splitHalf?: "left" | "right" | null;
    resourceFingerprint?: string;
  }>;
  pageCount: number;
}

interface ImageSize {
  width: number;
  height: number;
}

/** ReaderAdapter for authorized comic archive page endpoints. Page identity
 * remains the canonical archive index even when a user excludes pages. */
export class ImagePublicationAdapter implements ReaderAdapter {
  private container: HTMLElement | null;
  private manifestUrl = "";
  private manifest: ComicPageManifest | null = null;
  private locator: ReadingLocator | null = null;
  private callback: ((locator: ReadingLocator) => void) | null = null;
  private destroyed = false;
  private preferences: TypographyPreferences = {};
  private scrollHandler: (() => void) | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private imageSizes = new Map<number, ImageSize>();
  private prefetched = new Map<number, HTMLImageElement>();
  private navigationDirection: -1 | 1 = 1;
  private continuousLoaded = new Set<number>();

  constructor(container: HTMLElement) {
    this.container = container;
  }

  async open(manifestUrl: string, initialLocator?: ReadingLocator) {
    this.destroyed = false;
    this.manifestUrl = manifestUrl;
    const response = await fetch(manifestUrl, { credentials: "same-origin" });
    if (!response.ok)
      throw new Error("Comic page manifest could not be loaded");
    const result = (await response.json()) as { data: ComicPageManifest };
    this.manifest = result.data;
    const page =
      initialLocator?.pageIndex == null && !initialLocator?.resourceFingerprint
        ? this.visibleIndices()[0]
        : this.resolveLocator(initialLocator);
    if (page == null)
      throw new Error("Comic representation has no readable pages");
    this.locator = this.makeLocator(
      page,
      initialLocator?.pageHalf ?? undefined,
      initialLocator?.viewportOffsetY ?? undefined,
    );
    this.render();
    if (this.container && typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.render());
      this.resizeObserver.observe(this.container);
    }
  }

  destroy() {
    this.destroyed = true;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    if (this.container && this.scrollHandler)
      this.container.removeEventListener("scroll", this.scrollHandler);
    this.cancelPrefetch();
    this.container?.replaceChildren();
    this.container = null;
    this.manifest = null;
    this.imageSizes.clear();
    this.continuousLoaded.clear();
    this.callback = null;
  }

  getLocator() {
    return this.locator;
  }

  async goTo(locator: ReadingLocator) {
    const pageIndex = this.resolveLocator(locator);
    if (pageIndex == null) return;
    if (this.locator?.pageIndex != null && pageIndex !== this.locator.pageIndex)
      this.navigationDirection = pageIndex > this.locator.pageIndex ? 1 : -1;
    const half =
      locator.pageHalf ??
      (this.isSplitWide(pageIndex) ? this.firstHalf() : undefined);
    this.locator = this.makeLocator(
      pageIndex,
      half,
      locator.viewportOffsetY ?? undefined,
    );
    this.render();
    this.callback?.(this.locator);
  }

  async goNext() {
    this.navigationDirection = 1;
    const current = this.locator?.pageIndex ?? -1;
    if (this.isSplitWide(current)) {
      if (!this.locator?.pageHalf) {
        await this.goTo(this.makeLocator(current, this.firstHalf()));
        return true;
      }
      if (this.locator.pageHalf === this.firstHalf()) {
        await this.goTo(this.makeLocator(current, this.secondHalf()));
        return true;
      }
      const next = this.nextVisible(current);
      if (next == null) return false;
      await this.goTo(this.makeLocator(next));
      return true;
    }
    const spread = this.shouldSpread() ? this.spread(current) : [current];
    const next = this.nextVisible(spread.at(-1) ?? current);
    if (next == null) return false;
    if (this.isContinuous()) return this.scrollToPage(next);
    await this.goTo(this.makeLocator(next));
    return true;
  }

  async goPrevious() {
    this.navigationDirection = -1;
    const current = this.locator?.pageIndex ?? 0;
    if (this.isSplitWide(current)) {
      if (this.locator?.pageHalf === this.secondHalf()) {
        await this.goTo(this.makeLocator(current, this.firstHalf()));
        return true;
      }
      const previous = this.previousVisible(current);
      if (previous == null) return false;
      await this.goTo(
        this.makeLocator(
          previous,
          this.isSplitWide(previous) ? this.secondHalf() : undefined,
        ),
      );
      return true;
    }
    const spread = this.shouldSpread() ? this.spread(current) : [current];
    const previous = this.previousVisible(spread[0] ?? current);
    if (previous == null) return false;
    if (this.isContinuous()) return this.scrollToPage(previous);
    await this.goTo(this.makeLocator(previous));
    return true;
  }

  onLocatorChange(callback: (locator: ReadingLocator) => void) {
    this.callback = callback;
  }

  setTypography(prefs: TypographyPreferences) {
    const oldLocator = this.locator;
    this.preferences = prefs;
    if (oldLocator?.pageHalf && !this.isSplitWide(oldLocator.pageIndex ?? -1)) {
      this.locator = this.makeLocator(
        oldLocator.pageIndex ?? 0,
        undefined,
        oldLocator.viewportOffsetY ?? undefined,
      );
    } else if (oldLocator?.pageHalf) {
      this.locator = this.makeLocator(
        oldLocator.pageIndex ?? 0,
        oldLocator.pageHalf ?? undefined,
        oldLocator.viewportOffsetY ?? undefined,
      );
    } else if (
      oldLocator?.pageIndex != null &&
      this.isSplitWide(oldLocator.pageIndex)
    ) {
      this.locator = this.makeLocator(oldLocator.pageIndex, this.firstHalf());
    }
    this.render();
    // Fixed-page relayout preserves the locator. Report completion even when
    // no split half changed so ReaderSession does not restore over navigation.
    if (this.locator) this.callback?.(this.locator);
  }

  getCapabilities(): PublicationCapabilities {
    return {
      hasToc: (this.manifest?.pages.length ?? 0) > 0,
      isReflowable: false,
      hasMediaOverlays: false,
      supportsBookmarks: true,
      supportsAnnotations: false,
    };
  }

  getToc(): TocEntry[] {
    return (this.manifest?.pages ?? [])
      .filter((page) => !page.excluded)
      .slice(0, 200)
      .map((page) => ({
        href: `page:${page.pageIndex + 1}`,
        title: `Page ${this.pagePosition(page.pageIndex)}`,
        thumbnailUrl: `${this.manifestUrl}/${page.pageIndex}`,
      }));
  }

  onTextSelected(_callback: (selection: TextSelectionPayload) => void) {}
  onOverlayStateChange(_callback: (state: OverlayState) => void) {}
  async playOverlay() {}
  pauseOverlay() {}
  stopOverlay() {}
  async overlayNextSegment() {}
  async overlayPreviousSegment() {}
  toggleTts(_enabled: boolean) {}

  private visibleIndices() {
    return (this.manifest?.pages ?? [])
      .filter((page) => !page.excluded)
      .map((page) => page.pageIndex);
  }

  private nextVisible(index: number) {
    const visible = this.visibleIndices();
    return visible[visible.indexOf(index) + 1];
  }

  private previousVisible(index: number) {
    const visible = this.visibleIndices();
    return visible[visible.indexOf(index) - 1];
  }

  private shouldSpread() {
    return (
      this.preferences.comicLayout === "spread" &&
      (this.container?.clientWidth ?? 0) >= 720
    );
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

  private isSplitWide(index: number) {
    if (!this.preferences.comicSplitWidePages || this.isContinuous())
      return false;
    const page = this.manifest?.pages.find((item) => item.pageIndex === index);
    const size = this.imageSizes.get(index);
    return Boolean(size && !page?.split && size.width / size.height >= 1.3);
  }

  private firstHalf(): "left" | "right" {
    return this.preferences.comicDirection === "rtl" ? "right" : "left";
  }

  private secondHalf(): "left" | "right" {
    return this.firstHalf() === "left" ? "right" : "left";
  }

  private resolveLocator(locator: ReadingLocator) {
    const visible = this.visibleIndices();
    if (locator.resourceFingerprint) {
      const matches = this.manifest?.pages.filter(
        (page) =>
          page.resourceFingerprint === locator.resourceFingerprint &&
          !page.excluded,
      );
      if (matches?.length !== 1)
        throw new Error(
          "Saved page cannot be identified after corrections. Review its location.",
        );
      return matches[0]!.pageIndex;
    }
    if (
      this.manifest?.revisionMismatch ||
      (locator.contentRevision &&
        locator.contentRevision !== this.manifest?.contentRevision)
    )
      throw new Error(
        "Archive pages changed. Review the saved location before resuming.",
      );
    const requested = locator.pageIndex ?? parsePageHref(locator.href) ?? 0;
    if (!visible.includes(requested))
      throw new Error(
        "Saved page is excluded or unavailable. Review page corrections.",
      );
    return requested;
  }

  private spread(current: number) {
    const visible = this.manifest?.pages.filter((page) => !page.excluded) ?? [];
    return comicSpread(
      visible.map((page) => page.pageIndex),
      current,
      {
        solo: (index) => {
          const page = visible.find((item) => item.pageIndex === index);
          return Boolean(page?.solo || page?.split);
        },
        wide: (index) => this.isSplitWide(index) || this.isKnownWide(index),
      },
    );
  }

  private isKnownWide(index: number) {
    const size = this.imageSizes.get(index);
    const page = this.manifest?.pages.find((item) => item.pageIndex === index);
    return Boolean(size && !page?.split && size.width / size.height >= 1.3);
  }

  private makeLocator(
    pageIndex: number,
    pageHalf?: "left" | "right",
    viewportOffsetY?: number,
  ) {
    const visiblePages =
      this.manifest?.pages.filter((page) => !page.excluded) ?? [];
    const sources = [
      ...new Set(
        visiblePages.map((page) => page.sourceIndex ?? page.pageIndex),
      ),
    ];
    const page = visiblePages.find((item) => item.pageIndex === pageIndex);
    const total = sources.length;
    const position =
      Math.max(0, sources.indexOf(page?.sourceIndex ?? pageIndex)) + 1;
    const size = this.imageSizes.get(pageIndex);
    const half =
      page?.splitHalf ??
      (pageHalf && (!size || this.isSplitWide(pageIndex))
        ? pageHalf
        : undefined);
    const splitSiblings = page?.split
      ? visiblePages.filter(
          (item) =>
            (item.sourceIndex ?? item.pageIndex) ===
            (page.sourceIndex ?? page.pageIndex),
        )
      : [];
    const splitPosition = splitSiblings.findIndex(
      (item) => item.pageIndex === pageIndex,
    );
    const withinPage = half
      ? page?.split && splitSiblings.length > 1
        ? (splitPosition + 1) / splitSiblings.length
        : half === this.firstHalf()
          ? 0.5
          : 1
      : (viewportOffsetY ?? 1);
    const progression = total
      ? Math.min(1, Math.max(0, (position - 1 + withinPage) / total))
      : 0;
    return {
      type: "page",
      pageIndex,
      pageHalf: half ?? null,
      href: `page:${pageIndex + 1}${half ? `#${half}` : ""}`,
      resourceFingerprint: this.manifest?.pages.find(
        (page) => page.pageIndex === pageIndex,
      )?.resourceFingerprint,
      contentRevision: this.manifest?.contentRevision,
      displayTotalPages: total,
      pageLabel: String(position),
      position,
      viewportOffsetY: viewportOffsetY ?? null,
      progression,
      totalProgression: progression,
    } satisfies ReadingLocator;
  }

  private render() {
    const pageIndex = this.locator?.pageIndex;
    if (!this.container || pageIndex == null || this.destroyed) return;
    if (this.isContinuous()) {
      this.renderContinuous(pageIndex, this.isHorizontalContinuous());
      return;
    }
    const pageIndices = this.shouldSpread()
      ? this.spread(pageIndex)
      : [pageIndex];
    const container = this.container;
    container.style.overflow =
      (this.preferences.comicZoom ?? 100) > 100 ||
      this.preferences.comicFit === "original"
        ? "auto"
        : "hidden";
    const spread = container.ownerDocument.createElement("div");
    spread.style.display = "flex";
    spread.style.width = "100%";
    spread.style.height = "100%";
    spread.style.alignItems = "center";
    spread.style.justifyContent = "center";
    spread.style.gap = `${this.preferences.comicPageGap ?? 8}px`;
    spread.style.flexDirection =
      this.preferences.comicDirection === "rtl" ? "row-reverse" : "row";
    const pan =
      (this.preferences.comicZoom ?? 100) > 100 ||
      this.preferences.comicFit === "original";
    spread.style.overflow = pan ? "auto" : "hidden";

    for (const index of pageIndices) {
      const frame = container.ownerDocument.createElement("div");
      frame.dataset.comicDisplayPage = String(index);
      frame.style.display = "flex";
      frame.style.alignItems = "center";
      frame.style.justifyContent = "center";
      frame.style.width = pageIndices.length > 1 ? "50%" : "100%";
      frame.style.height = "100%";
      frame.style.overflow = pan ? "auto" : "hidden";
      frame.tabIndex = pan ? 0 : -1;
      const image = this.takeImage(index);
      image.alt = `Page ${this.pagePosition(index)} of ${this.visibleIndices().length}`;
      image.decoding = "async";
      image.loading = "eager";
      image.referrerPolicy = "no-referrer";
      const fit = this.preferences.comicFit ?? "contain";
      image.style.width = fit === "width" ? "100%" : "auto";
      image.style.height = fit === "height" ? "100%" : "auto";
      image.style.maxWidth =
        fit === "height" || fit === "original" ? "none" : "100%";
      image.style.maxHeight =
        fit === "width" || fit === "original" ? "none" : "100%";
      image.style.objectFit = "contain";
      image.style.filter = this.imageFilter();
      image.style.clipPath = cropClip(
        this.preferences.comicCrop,
        this.preferences.comicCropPercent,
      );
      const half =
        this.locator?.pageIndex === index ? this.locator.pageHalf : undefined;
      const zoom = Math.max(
        0.5,
        Math.min(3, (this.preferences.comicZoom ?? 100) / 100),
      );
      image.style.transformOrigin =
        half === "right" ? "right center" : "left center";
      image.style.transform = half ? `scale(${2 * zoom})` : `scale(${zoom})`;
      if (half) frame.style.background = "transparent";
      image.onload = () => this.onImageMeasured(index, image);
      image.onerror = () => this.showUnavailable(frame, index);
      frame.append(image);
      if (!image.getAttribute("src"))
        image.src = `${this.manifestUrl}/${index}`;
      spread.append(frame);
    }
    container.replaceChildren(spread);
    this.updatePrefetch(
      this.navigationDirection > 0
        ? (pageIndices.at(-1) ?? pageIndex)
        : (pageIndices[0] ?? pageIndex),
    );
  }

  private renderContinuous(currentPage: number, horizontal: boolean) {
    const container = this.container;
    if (!container || !this.manifest) return;
    this.cancelPrefetch();
    this.continuousLoaded.clear();
    if (this.scrollHandler)
      container.removeEventListener("scroll", this.scrollHandler);
    container.style.overflowX = horizontal ? "auto" : "hidden";
    container.style.overflowY = horizontal ? "hidden" : "auto";
    container.style.scrollSnapType = horizontal ? "x mandatory" : "y proximity";
    const root = container.ownerDocument.createElement("div");
    root.style.display = "flex";
    root.style.flexDirection = horizontal
      ? this.preferences.comicDirection === "rtl"
        ? "row-reverse"
        : "row"
      : "column";
    root.style.direction = this.preferences.comicDirection ?? "ltr";
    root.style.alignItems = "center";
    root.style.gap = `${this.preferences.comicLayout === "webtoon" ? 0 : (this.preferences.comicPageGap ?? 16)}px`;
    root.style.width = "100%";
    root.style.height = horizontal ? "100%" : "auto";
    const visible = this.visibleIndices();
    const center = Math.max(0, visible.indexOf(currentPage));
    const radius = this.preferences.comicDataSaver
      ? 0
      : Math.min(3, Math.max(0, this.preferences.comicPrefetchPages ?? 1));
    for (const [position, index] of visible.entries()) {
      const page = container.ownerDocument.createElement("figure");
      page.dataset.comicPage = String(index);
      page.style.display = "flex";
      page.style.justifyContent = "center";
      page.style.width = "100%";
      page.style.minWidth = horizontal ? "100%" : "0";
      page.style.flex = horizontal ? "0 0 100%" : "0 0 auto";
      page.style.scrollSnapAlign = horizontal ? "start" : "none";
      page.style.minHeight = horizontal
        ? "100%"
        : this.preferences.comicLayout === "webtoon"
          ? "0"
          : "65vh";
      page.style.margin = "0";
      const inWindow = Math.abs(position - center) <= radius;
      if (inWindow) {
        const image = this.takeImage(index);
        this.continuousLoaded.add(index);
        page.removeAttribute("aria-hidden");
        this.styleContinuousImage(image, index, horizontal);
        image.onload = () => this.onImageMeasured(index, image);
        image.onerror = () => this.showUnavailable(page, index);
        if (!image.getAttribute("src"))
          image.src = `${this.manifestUrl}/${index}`;
        page.append(image);
      } else {
        page.setAttribute("aria-hidden", "true");
      }
      root.append(page);
    }
    container.replaceChildren(root);
    const current = container.querySelector<HTMLElement>(
      `[data-comic-page="${currentPage}"]`,
    );
    if (current) {
      if (horizontal)
        container.scrollLeft = Math.max(
          0,
          current.offsetLeft - container.offsetLeft,
        );
      else {
        const offset = this.locator?.viewportOffsetY ?? 0;
        container.scrollTop = Math.max(
          0,
          current.offsetTop -
            container.offsetTop +
            current.offsetHeight * offset,
        );
      }
    }
    const pageNodes = [
      ...container.querySelectorAll<HTMLElement>("[data-comic-page]"),
    ];
    const visualPages =
      horizontal && this.preferences.comicDirection === "rtl"
        ? [...pageNodes].reverse()
        : pageNodes;
    let scrollTimer: ReturnType<typeof setTimeout> | null = null;
    this.scrollHandler = () => {
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        if (this.destroyed || this.container !== container) return;
        const bounds = container.getBoundingClientRect();
        const centerPoint = horizontal
          ? bounds.left + container.clientWidth / 2
          : bounds.top + container.clientHeight / 2;
        const active = nearestPage(visualPages, centerPoint, horizontal);
        const index = Number(active?.dataset.comicPage);
        if (active && Number.isSafeInteger(index) && index >= 0) {
          const rect = active.getBoundingClientRect();
          const offset =
            !horizontal && rect.height
              ? Math.max(0, Math.min(1, (bounds.top - rect.top) / rect.height))
              : undefined;
          if (
            index !== this.locator?.pageIndex ||
            (offset != null &&
              Math.abs(offset - (this.locator?.viewportOffsetY ?? 0)) >= 0.03)
          ) {
            this.locator = this.makeLocator(index, undefined, offset);
            this.callback?.(this.locator);
          }
          const activePosition = visible.indexOf(index);
          const loadWindow = new Set(
            visible.slice(
              Math.max(0, activePosition - radius),
              Math.min(visible.length, activePosition + radius + 1),
            ),
          );
          for (const pageIndex of this.continuousLoaded) {
            if (loadWindow.has(pageIndex)) continue;
            const section = container.querySelector<HTMLElement>(
              `[data-comic-page="${pageIndex}"]`,
            );
            section?.querySelector("img")?.removeAttribute("src");
            section?.replaceChildren();
            section?.setAttribute("aria-hidden", "true");
            this.continuousLoaded.delete(pageIndex);
          }
          for (const pageIndex of loadWindow) {
            if (this.continuousLoaded.has(pageIndex)) continue;
            const section = container.querySelector<HTMLElement>(
              `[data-comic-page="${pageIndex}"]`,
            );
            if (!section) continue;
            const nextImage = this.takeImage(pageIndex);
            this.styleContinuousImage(nextImage, pageIndex, horizontal);
            nextImage.onload = () => this.onImageMeasured(pageIndex, nextImage);
            nextImage.onerror = () => this.showUnavailable(section, pageIndex);
            nextImage.src = `${this.manifestUrl}/${pageIndex}`;
            section.removeAttribute("aria-hidden");
            section.replaceChildren(nextImage);
            this.continuousLoaded.add(pageIndex);
          }
        }
      }, 80);
    };
    container.addEventListener("scroll", this.scrollHandler, { passive: true });
  }

  private scrollToPage(index: number) {
    const page = this.container?.querySelector<HTMLElement>(
      `[data-comic-page="${index}"]`,
    );
    if (!page) return false;
    this.locator = this.makeLocator(index);
    page.scrollIntoView({
      block: "start",
      inline: this.isHorizontalContinuous() ? "start" : "nearest",
      behavior: reducedMotion() ? "auto" : "smooth",
    });
    this.callback?.(this.locator);
    return true;
  }

  private styleContinuousImage(
    image: HTMLImageElement,
    index: number,
    horizontal: boolean,
  ) {
    image.alt = `Page ${this.pagePosition(index)} of ${this.visibleIndices().length}`;
    image.decoding = "async";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.style.width =
      this.preferences.comicFit === "width" ||
      this.preferences.comicLayout === "webtoon" ||
      horizontal
        ? "100%"
        : "auto";
    image.style.maxWidth = "100%";
    image.style.maxHeight =
      this.preferences.comicFit === "height" || horizontal ? "100%" : "none";
    image.style.height =
      this.preferences.comicFit === "height" && horizontal ? "100%" : "auto";
    image.style.transform = `scale(${Math.max(0.5, Math.min(3, (this.preferences.comicZoom ?? 100) / 100))})`;
    image.style.filter = this.imageFilter();
    image.style.clipPath = cropClip(
      this.preferences.comicCrop,
      this.preferences.comicCropPercent,
    );
  }

  private imageFilter() {
    return `brightness(${this.preferences.comicBrightness ?? 100}%) contrast(${this.preferences.comicContrast ?? 100}%) grayscale(${this.preferences.comicGrayscale ? 1 : 0})`;
  }

  private takeImage(index: number) {
    const preloaded = this.prefetched.get(index);
    if (preloaded) this.prefetched.delete(index);
    return preloaded ?? this.container!.ownerDocument.createElement("img");
  }

  private onImageMeasured(index: number, image: HTMLImageElement) {
    if (this.destroyed || !image.naturalWidth || !image.naturalHeight) return;
    const old = this.imageSizes.get(index);
    const next = { width: image.naturalWidth, height: image.naturalHeight };
    if (old?.width === next.width && old.height === next.height) return;
    this.imageSizes.set(index, next);
    const wide = this.isKnownWide(index);
    if (
      wide &&
      this.preferences.comicSplitWidePages &&
      !this.isContinuous() &&
      this.locator?.pageIndex === index
    ) {
      const half =
        this.locator?.pageIndex === index ? this.locator.pageHalf : undefined;
      if (!half) {
        this.locator = this.makeLocator(index, this.firstHalf());
        this.callback?.(this.locator);
      }
      this.render();
    } else if (
      !wide &&
      this.locator?.pageIndex === index &&
      this.locator.pageHalf
    ) {
      this.locator = this.makeLocator(index);
      this.callback?.(this.locator);
      this.render();
    } else if (this.shouldSpread()) {
      this.render();
    }
  }

  private pagePosition(index: number) {
    const visiblePages =
      this.manifest?.pages.filter((page) => !page.excluded) ?? [];
    const sources = [
      ...new Set(
        visiblePages.map((page) => page.sourceIndex ?? page.pageIndex),
      ),
    ];
    const page = visiblePages.find((item) => item.pageIndex === index);
    return sources.indexOf(page?.sourceIndex ?? index) + 1;
  }

  private showUnavailable(container: HTMLElement, index: number) {
    if (this.destroyed || !this.container?.contains(container)) return;
    const message = this.container.ownerDocument.createElement("div");
    message.className = readerStyles.readerError;
    message.setAttribute("role", "status");
    const text = this.container.ownerDocument.createElement("p");
    text.textContent = `Page ${this.pagePosition(index)} could not be loaded. Retry or continue to another page.`;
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

  private updatePrefetch(afterIndex: number) {
    const count = this.preferences.comicDataSaver
      ? 0
      : Math.min(3, Math.max(0, this.preferences.comicPrefetchPages ?? 1));
    if (!count || this.isContinuous() || typeof Image === "undefined") {
      this.cancelPrefetch();
      return;
    }
    const visible = this.visibleIndices();
    const start = visible.indexOf(afterIndex);
    const next =
      this.navigationDirection > 0
        ? visible.slice(Math.max(0, start + 1), start + 1 + count)
        : visible.slice(Math.max(0, start - count), start).reverse();
    const keep = new Set(next);
    for (const [index, image] of this.prefetched) {
      if (keep.has(index)) continue;
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("src");
      this.prefetched.delete(index);
    }
    for (const index of next) {
      if (this.prefetched.has(index)) continue;
      const image = new Image();
      image.decoding = "async";
      image.referrerPolicy = "no-referrer";
      image.onload = () => this.onImageMeasured(index, image);
      image.src = `${this.manifestUrl}/${index}`;
      this.prefetched.set(index, image);
    }
  }

  private cancelPrefetch() {
    for (const image of this.prefetched.values()) {
      image.onload = null;
      image.onerror = null;
      image.removeAttribute("src");
    }
    this.prefetched.clear();
  }
}

function cropClip(mode?: string, amount = 0) {
  const inset = mode === "manual" ? amount : mode === "auto" ? 2 : 0;
  return inset > 0 ? `inset(${inset}% ${inset}% ${inset}% ${inset}%)` : "none";
}

function nearestPage(
  pages: HTMLElement[],
  coordinate: number,
  horizontal: boolean,
) {
  if (!pages.length) return null;
  let low = 0;
  let high = pages.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const rect = pages[middle]!.getBoundingClientRect();
    const center = horizontal
      ? rect.left + rect.width / 2
      : rect.top + rect.height / 2;
    if (center < coordinate) low = middle + 1;
    else high = middle;
  }
  const candidates = [
    pages[Math.max(0, low - 1)],
    pages[Math.min(pages.length - 1, low)],
  ];
  return candidates.reduce<HTMLElement | null>((best, candidate) => {
    if (!candidate) return best;
    if (!best) return candidate;
    const a = candidate.getBoundingClientRect();
    const b = best.getBoundingClientRect();
    const aCenter = horizontal ? a.left + a.width / 2 : a.top + a.height / 2;
    const bCenter = horizontal ? b.left + b.width / 2 : b.top + b.height / 2;
    return Math.abs(aCenter - coordinate) < Math.abs(bCenter - coordinate)
      ? candidate
      : best;
  }, null);
}

function parsePageHref(href?: string) {
  const match = /^page:(\d+)(?:#(?:left|right))?$/.exec(href ?? "");
  return match ? Number(match[1]) - 1 : undefined;
}

function reducedMotion() {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
