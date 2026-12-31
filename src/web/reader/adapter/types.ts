import type { LocatorText, ReadingLocator } from "@shared/books";

export type ReaderFontMode = "default" | "publisher" | "family";

export interface ReaderFontFaceDescriptor {
  url: string;
  format: string;
  weightMin: number;
  weightMax: number;
  style: string;
}

export interface TypographyPreferences {
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  theme?: "light" | "dark" | "sepia";
  margins?: number;
  /** Font mode: default, publisher, or family (font picker selection). */
  fontMode?: ReaderFontMode;
  /** UUID of a font family from the registry when fontMode is "family". */
  fontFamilyId?: string | null;
  /** Resolved CSS family name for the selected font (cached for offline). */
  resolvedCssFamily?: string | null;
  /** Registry faces to inject for the selected family. */
  faces?: ReaderFontFaceDescriptor[];
  comicLayout?:
    | "single"
    | "spread"
    | "continuous_horizontal"
    | "continuous_vertical"
    | "webtoon";
  comicBackground?: "black" | "dark" | "sepia" | "light";
  comicDirection?: "ltr" | "rtl";
  comicFit?: "contain" | "width" | "height" | "original" | "custom_zoom";
  comicZoom?: number;
  comicSplitWidePages?: boolean;
  comicCrop?: "none" | "auto" | "manual";
  comicCropPercent?: number;
  comicBrightness?: number;
  comicContrast?: number;
  comicGrayscale?: boolean;
  comicPageGap?: number;
  comicTapZones?: boolean;
  comicGestureNavigation?: boolean;
  comicScrollSensitivity?: number;
  comicShowPageNumbers?: boolean;
  comicControlsAutoHideSeconds?: number;
  comicPrefetchPages?: number;
  comicDataSaver?: boolean;
  comicCompletionThreshold?: number;
  comicContinueBehavior?: "off" | "button" | "automatic";
}

export interface PublicationCapabilities {
  hasToc: boolean;
  isReflowable: boolean;
  hasMediaOverlays: boolean;
  supportsBookmarks: boolean;
  supportsAnnotations: boolean;
}

export interface TocEntry {
  href: string;
  title: string;
  children?: TocEntry[];
  thumbnailUrl?: string;
}

export interface TextSelectionPayload {
  locator: ReadingLocator;
  text: LocatorText;
}

export type OverlayPlaybackState =
  "idle" | "loading" | "playing" | "paused" | "error";

export interface OverlayState {
  playback: OverlayPlaybackState;
  segmentLabel?: string;
  segmentProgress?: number;
  error?: string;
}

export interface ReaderAdapter {
  open(manifestUrl: string, initialLocator?: ReadingLocator): Promise<void>;
  destroy(): void;
  getLocator(): ReadingLocator | null;
  goTo(locator: ReadingLocator): Promise<void>;
  goNext(): Promise<boolean>;
  goPrevious(): Promise<boolean>;
  onLocatorChange(cb: (locator: ReadingLocator) => void): void;
  setTypography(prefs: TypographyPreferences): void;
  getCapabilities(): PublicationCapabilities;
  getToc(): TocEntry[];
  onTextSelected(cb: (selection: TextSelectionPayload) => void): void;
  onOverlayStateChange(cb: (state: OverlayState) => void): void;
  playOverlay(): Promise<void>;
  pauseOverlay(): void;
  stopOverlay(): void;
  overlayNextSegment(): Promise<void>;
  overlayPreviousSegment(): Promise<void>;
  toggleTts(enabled: boolean): void;
}
