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

interface ComicPageManifest {
  pages: Array<{ pageIndex: number; href: string; excluded: boolean }>;
  pageCount: number;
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

  constructor(container: HTMLElement) {
    this.container = container;
  }

  async open(manifestUrl: string, initialLocator?: ReadingLocator) {
    this.manifestUrl = manifestUrl;
    const response = await fetch(manifestUrl, { credentials: "same-origin" });
    if (!response.ok) throw new Error("Comic page manifest could not be loaded");
    const result = await response.json() as { data: ComicPageManifest };
    this.manifest = result.data;
    const pageIndex = initialLocator?.pageIndex ?? 0;
    const page = this.nearestVisible(pageIndex);
    if (page == null) throw new Error("Comic representation has no readable pages");
    this.locator = this.makeLocator(page);
    this.render();
  }

  destroy() {
    this.destroyed = true;
    if (this.container && this.scrollHandler) this.container.removeEventListener("scroll", this.scrollHandler);
    this.container?.replaceChildren();
    this.container = null;
    this.manifest = null;
    this.callback = null;
  }

  getLocator() { return this.locator; }

  async goTo(locator: ReadingLocator) {
    const requested = locator.pageIndex ?? parsePageHref(locator.href) ?? 0;
    const pageIndex = this.nearestVisible(requested);
    if (pageIndex == null) return;
    this.locator = this.makeLocator(pageIndex);
    this.render();
    this.callback?.(this.locator);
  }

  async goNext() {
    const current = this.locator?.pageIndex ?? -1;
    const target = this.shouldSpread() && !this.isContinuous()
      ? nextComicSpreadPage(this.visibleIndices(), current, 1) ?? Number.MAX_SAFE_INTEGER
      : current + 1;
    const next = this.visibleIndices().find((index) => index >= target);
    if (next == null) return false;
    if (this.isContinuous()) return this.scrollToPage(next);
    await this.goTo(this.makeLocator(next));
    return true;
  }

  async goPrevious() {
    const current = this.locator?.pageIndex ?? 0;
    const target = this.shouldSpread() && !this.isContinuous()
      ? nextComicSpreadPage(this.visibleIndices(), current, -1) ?? -1
      : current - 1;
    const previous = [...this.visibleIndices()].reverse().find((index) => index <= target);
    if (previous == null) return false;
    if (this.isContinuous()) return this.scrollToPage(previous);
    await this.goTo(this.makeLocator(previous));
    return true;
  }

  onLocatorChange(callback: (locator: ReadingLocator) => void) { this.callback = callback; }
  setTypography(prefs: TypographyPreferences) {
    this.preferences = prefs;
    this.render();
  }
  getCapabilities(): PublicationCapabilities {
    return { hasToc: (this.manifest?.pages.length ?? 0) > 0, isReflowable: false, hasMediaOverlays: false, supportsBookmarks: true, supportsAnnotations: false };
  }
  getToc(): TocEntry[] {
    return (this.manifest?.pages ?? []).filter((page) => !page.excluded).slice(0, 200).map((page) => ({
      href: `page:${page.pageIndex + 1}`,
      title: `Page ${page.pageIndex + 1}`,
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
    return (this.manifest?.pages ?? []).filter((page) => !page.excluded).map((page) => page.pageIndex);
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

  private nearestVisible(requested: number) {
    const visible = this.visibleIndices();
    return visible.find((index) => index >= requested) ?? visible.at(-1);
  }

  private makeLocator(pageIndex: number): ReadingLocator {
    const total = this.manifest?.pageCount ?? 0;
    return {
      type: "page",
      pageIndex,
      href: `page:${pageIndex + 1}`,
      pageLabel: String(pageIndex + 1),
      progression: 0,
      totalProgression: total ? (pageIndex + 1) / total : 0,
    };
  }

  private render() {
    const pageIndex = this.locator?.pageIndex;
    if (!this.container || pageIndex == null || this.destroyed) return;
    if (this.isContinuous()) {
      this.renderContinuous(pageIndex, this.isHorizontalContinuous());
      return;
    }
    const pageIndices = [pageIndex];
    if (this.shouldSpread()) {
      pageIndices.splice(0, pageIndices.length, ...comicSpread(this.visibleIndices(), pageIndex));
    }
    const pages = pageIndices.map((index) => {
      const image = this.container!.ownerDocument.createElement("img");
      image.alt = `Page ${index + 1}`;
      image.decoding = "async";
      image.loading = "eager";
      image.referrerPolicy = "no-referrer";
      image.src = `${this.manifestUrl}/${index}`;
      image.style.maxWidth = this.preferences.comicFit === "height" ? "none" : this.shouldSpread() ? "calc(50% - 0.25rem)" : "100%";
      image.style.maxHeight = this.preferences.comicFit === "width" ? "none" : "100%";
      if (this.preferences.comicFit === "original") {
        image.style.maxWidth = "none";
        image.style.maxHeight = "none";
      }
      image.style.width = this.preferences.comicFit === "width" ? (this.shouldSpread() ? "50%" : "100%") : "auto";
      image.style.height = this.preferences.comicFit === "height" ? "100%" : "auto";
      image.style.objectFit = "contain";
      image.style.filter = `brightness(${this.preferences.comicBrightness ?? 100}%) contrast(${this.preferences.comicContrast ?? 100}%) grayscale(${this.preferences.comicGrayscale ? 1 : 0})`;
      image.style.display = "block";
      image.style.margin = "auto";
      const zoom = Math.max(0.5, Math.min(3, (this.preferences.comicZoom ?? 100) / 100));
      image.style.clipPath = cropClip(this.preferences.comicCrop, this.preferences.comicCropPercent);
      image.style.transformOrigin = "center center";
      image.style.transform = `scale(${zoom})`;
      return image;
    });
    const zoom = Math.max(0.5, Math.min(2, (this.preferences.comicZoom ?? 100) / 100));
    this.container.style.overflow = zoom > 1 || this.preferences.comicFit === "original" ? "auto" : "hidden";
    const spread = this.container.ownerDocument.createElement("div");
    spread.style.display = "flex";
    spread.style.width = "100%";
    spread.style.height = "100%";
    spread.style.alignItems = "center";
    spread.style.justifyContent = "center";
    spread.style.gap = "0.5rem";
    spread.style.flexDirection = this.preferences.comicDirection === "rtl" ? "row-reverse" : "row";
    for (const image of pages) spread.append(image);
    this.container.replaceChildren(spread);
  }

  private scrollToPage(index: number) {
    const page = this.container?.querySelector<HTMLElement>(`[data-comic-page="${index}"]`);
    if (!page) return false;
    this.locator = this.makeLocator(index);
    page.scrollIntoView({ block: "start", inline: this.isHorizontalContinuous() ? "start" : "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
    this.callback?.(this.locator);
    return true;
  }

  private renderContinuous(currentPage: number, horizontal: boolean) {
    const container = this.container;
    if (!container || !this.manifest) return;
    if (this.scrollHandler) container.removeEventListener("scroll", this.scrollHandler);
    container.style.overflowX = horizontal ? "auto" : "hidden";
    container.style.overflowY = horizontal ? "hidden" : "auto";
    container.style.scrollSnapType = horizontal ? "x mandatory" : "y proximity";
    const root = container.ownerDocument.createElement("div");
    root.style.display = "flex";
    root.style.flexDirection = horizontal ? (this.preferences.comicDirection === "rtl" ? "row-reverse" : "row") : "column";
    root.style.direction = this.preferences.comicDirection ?? "ltr";
    root.style.alignItems = "center";
    root.style.gap = `${this.preferences.comicLayout === "webtoon" ? 0 : this.preferences.comicPageGap ?? 16}px`;
    root.style.width = "100%";
    root.style.height = horizontal ? "100%" : "auto";
    for (const index of this.visibleIndices()) {
      const page = container.ownerDocument.createElement("figure");
      page.dataset.comicPage = String(index);
      page.style.display = "flex";
      page.style.justifyContent = "center";
      page.style.width = "100%";
      page.style.minWidth = horizontal ? "100%" : "0";
      page.style.flex = horizontal ? "0 0 100%" : "0 0 auto";
      page.style.scrollSnapAlign = horizontal ? "start" : "none";
      page.style.minHeight = horizontal ? "100%" : this.preferences.comicLayout === "webtoon" ? "0" : "65vh";
      page.style.margin = "0";
      const image = container.ownerDocument.createElement("img");
      image.alt = `Page ${index + 1}`;
      image.decoding = "async";
      image.loading = "lazy";
      image.referrerPolicy = "no-referrer";
      image.src = `${this.manifestUrl}/${index}`;
      image.style.width = this.preferences.comicFit === "width" || this.preferences.comicLayout === "webtoon" || horizontal ? "100%" : "auto";
      image.style.maxWidth = "100%";
      image.style.maxHeight = this.preferences.comicFit === "height" || horizontal ? "100%" : "none";
      image.style.height = "auto";
      const zoom = Math.max(0.5, Math.min(3, (this.preferences.comicZoom ?? 100) / 100));
      image.style.clipPath = cropClip(this.preferences.comicCrop, this.preferences.comicCropPercent);
      image.style.transform = `scale(${zoom})`;
      image.style.filter = `brightness(${this.preferences.comicBrightness ?? 100}%) contrast(${this.preferences.comicContrast ?? 100}%) grayscale(${this.preferences.comicGrayscale ? 1 : 0})`;
      page.append(image);
      root.append(page);
    }
    container.replaceChildren(root);
    const current = container.querySelector<HTMLElement>(`[data-comic-page="${currentPage}"]`);
    if (current) {
      if (horizontal) container.scrollLeft = Math.max(0, current.offsetLeft - container.offsetLeft);
      else container.scrollTop = Math.max(0, current.offsetTop - container.offsetTop);
    }
    let scrollTimer: ReturnType<typeof setTimeout> | null = null;
    this.scrollHandler = () => {
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        if (this.destroyed || this.container !== container) return;
        const bounds = container.getBoundingClientRect();
        const center = horizontal ? bounds.left + container.clientWidth / 2 : bounds.top + container.clientHeight / 2;
        const pages = [...container.querySelectorAll<HTMLElement>("[data-comic-page]")];
        const visible = pages.reduce<HTMLElement | null>((best, candidate) => {
          const rect = candidate.getBoundingClientRect();
          if (horizontal ? rect.right < bounds.left || rect.left > bounds.right : rect.bottom < bounds.top || rect.top > bounds.bottom) return best;
          if (!best) return candidate;
          const old = best.getBoundingClientRect();
          const candidateCenter = horizontal ? rect.left + rect.width / 2 : rect.top + rect.height / 2;
          const oldCenter = horizontal ? old.left + old.width / 2 : old.top + old.height / 2;
          return Math.abs(candidateCenter - center) < Math.abs(oldCenter - center) ? candidate : best;
        }, null);
        const index = Number(visible?.dataset.comicPage);
        if (Number.isSafeInteger(index) && index >= 0 && index !== this.locator?.pageIndex) {
          this.locator = this.makeLocator(index);
          this.callback?.(this.locator);
        }
      }, 80);
    };
    container.addEventListener("scroll", this.scrollHandler, { passive: true });
  }
}

function cropClip(mode?: string, amount = 0) {
  const inset = mode === "manual" ? amount : mode === "auto" ? 2 : 0;
  return inset > 0 ? `inset(${inset}% ${inset}% ${inset}% ${inset}%)` : "none";
}

function reducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function parsePageHref(href?: string) {
  const match = /^page:(\d+)$/.exec(href ?? "");
  return match ? Number(match[1]) - 1 : undefined;
}
