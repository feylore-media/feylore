import type { ReadingLocator } from "@shared/books";
import type {
  OverlayState,
  PublicationCapabilities,
  ReaderAdapter,
  TextSelectionPayload,
  TocEntry,
  TypographyPreferences,
} from "./types.js";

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
    const next = this.visibleIndices().find((index) => index > (this.locator?.pageIndex ?? -1));
    if (next == null) return false;
    await this.goTo(this.makeLocator(next));
    return true;
  }

  async goPrevious() {
    const previous = [...this.visibleIndices()].reverse().find((index) => index < (this.locator?.pageIndex ?? 0));
    if (previous == null) return false;
    await this.goTo(this.makeLocator(previous));
    return true;
  }

  onLocatorChange(callback: (locator: ReadingLocator) => void) { this.callback = callback; }
  setTypography(_prefs: TypographyPreferences) {}
  getCapabilities(): PublicationCapabilities {
    return { hasToc: false, isReflowable: false, hasMediaOverlays: false, supportsBookmarks: true, supportsAnnotations: false };
  }
  getToc(): TocEntry[] { return []; }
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
    const image = this.container.ownerDocument.createElement("img");
    image.alt = `Page ${pageIndex + 1}`;
    image.decoding = "async";
    image.loading = "eager";
    image.referrerPolicy = "no-referrer";
    image.src = `${this.manifestUrl}/${pageIndex}`;
    image.style.maxWidth = "100%";
    image.style.maxHeight = "100%";
    image.style.objectFit = "contain";
    image.style.display = "block";
    image.style.margin = "auto";
    this.container.replaceChildren(image);
  }
}

function parsePageHref(href?: string) {
  const match = /^page:(\d+)$/.exec(href ?? "");
  return match ? Number(match[1]) - 1 : undefined;
}
