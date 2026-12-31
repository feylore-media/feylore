import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ReadingLocator } from "@shared/books";
import type { TocEntry } from "../adapter/types";
import type { BookmarkItem, AnnotationItem } from "../session/types";
import type { ReaderPreferenceScope } from "../session/ReaderSessionContext";
import { Button, Select, Switch } from "../../components/primitives";
import { Slider } from "../../components/ui/Slider";
import { FontPicker } from "../../fonts/FontPicker";
import type { FontSelection } from "../../fonts/types";
import { Icon } from "../../components/icons/Icon";
import {
  UiBackIcon,
  UiForwardIcon,
  UiListViewIcon,
  UiSettingsIcon,
  UiBookmarkIcon,
  UiNotesIcon,
  UiPlayIcon,
  UiPauseIcon,
  UiPreviousIcon,
  UiNextIcon,
} from "../../components/icons/ui-icons";
import { Tooltip } from "../../components/ui/Tooltip";
import { CloseIconButton } from "../../components/icons/UiIconButtons";
import { JournalComposerDialog } from "../../components/journal/JournalComposerDialog";
import styles from "../reader.module.css";

interface ReaderChromeProps {
  bookId: string;
  bookTitle: string;
  backLabel?: string;
  showControls: boolean;
  capabilities: {
    hasToc: boolean;
    hasMediaOverlays: boolean;
  } | null;
  activePanel: "toc" | "bookmarks" | "annotations" | "typography" | null;
  toc: TocEntry[];
  bookmarks: BookmarkItem[];
  annotations: AnnotationItem[];
  isBookmarked: boolean;
  currentLocator: ReadingLocator | null;
  overlayPlayback: string;
  ttsEnabled: boolean;
  progressLabel: string;
  typography: {
    fontFamily?: string;
    fontSize?: number;
    lineHeight?: number;
    theme?: string;
    margins?: number;
    fontMode?: string;
    fontFamilyId?: string | null;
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
    comicBrightness?: number;
    comicContrast?: number;
    comicGrayscale?: boolean;
    comicPageGap?: number;
    comicSplitWidePages?: boolean;
    comicCrop?: "none" | "auto" | "manual";
    comicCropPercent?: number;
    comicTapZones?: boolean;
    comicGestureNavigation?: boolean;
    comicScrollSensitivity?: number;
    comicShowPageNumbers?: boolean;
    comicControlsAutoHideSeconds?: number;
    comicPrefetchPages?: number;
    comicDataSaver?: boolean;
    comicCompletionThreshold?: number;
    comicContinueBehavior?: "off" | "button" | "automatic";
  };
  selectionVisible: boolean;
  selectionClubActions?: ReactNode;
  fixedPageControls?: boolean;
  supportsContinuousScroll?: boolean;
  preferenceScope?: ReaderPreferenceScope;
  onPreferenceScopeChange?: (scope: ReaderPreferenceScope) => void;
  onToggleControls: () => void;
  onSetPanel: (
    panel: "toc" | "bookmarks" | "annotations" | "typography" | null,
  ) => void;
  onGoBack: () => void;
  onGoTo: (locator: ReadingLocator) => void;
  onGoPrevious: () => void;
  onGoNext: () => void;
  onAddBookmark: () => void;
  onRemoveBookmark: (id: string) => void;
  onDeleteAnnotation: (id: string) => void;
  onHighlight: () => void;
  onAddNote: () => void;
  onClearSelection: () => void;
  onTypographyChange: (update: Record<string, unknown>) => void;
  onPlayOverlay: () => void;
  onPauseOverlay: () => void;
  onOverlayNext: () => void;
  onOverlayPrevious: () => void;
  onToggleTts: () => void;
}

function TocList({
  entries,
  onGoTo,
  depth = 0,
}: {
  entries: TocEntry[];
  onGoTo: (locator: ReadingLocator) => void;
  depth?: number;
}) {
  return (
    <ul
      className={styles.panelList}
      style={{ paddingLeft: depth ? "1rem" : 0 }}
    >
      {entries.map((entry) => (
        <li key={entry.href + entry.title}>
          <button
            type="button"
            className={styles.panelListButton}
            onClick={() =>
              onGoTo({ type: "epub-cfi", href: entry.href, title: entry.title })
            }
          >
            {entry.thumbnailUrl ? (
              <img
                className={styles.tocThumbnail}
                src={entry.thumbnailUrl}
                alt=""
                loading="lazy"
                decoding="async"
              />
            ) : null}
            {entry.title}
          </button>
          {entry.children && entry.children.length > 0 && (
            <TocList
              entries={entry.children}
              onGoTo={onGoTo}
              depth={depth + 1}
            />
          )}
        </li>
      ))}
    </ul>
  );
}

export function ReaderChrome(props: ReaderChromeProps) {
  const { t } = useTranslation("books");
  const panelRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [fullscreenError, setFullscreenError] = useState(false);
  const [showMoreControls, setShowMoreControls] = useState(false);
  const [journalOpen, setJournalOpen] = useState(false);
  useEffect(() => {
    const update = () => setFullscreen(document.fullscreenElement != null);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const { activePanel, onSetPanel, isBookmarked, bookmarks, currentLocator } =
    props;
  const resourcePath = (href: string) =>
    new URL(href, window.location.origin).searchParams.get("path") ??
    href.split("#")[0];
  const findChapter = (entries: TocEntry[]): string | undefined => {
    for (const entry of entries) {
      if (
        currentLocator?.href &&
        resourcePath(entry.href) === resourcePath(currentLocator.href)
      )
        return entry.title;
      const child = entry.children && findChapter(entry.children);
      if (child) return child;
    }
  };
  const chapter = findChapter(props.toc) ?? currentLocator?.title;

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" && activePanel) {
        onSetPanel(null);
        return;
      }
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      if (activePanel) return;
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(target.tagName))
      )
        return;
      const verticalLayout = ["continuous_vertical", "webtoon"].includes(
        props.typography.comicLayout ?? "",
      );
      const isVerticalKey = e.key === "ArrowDown" || e.key === "ArrowUp";
      const isHorizontalKey = e.key === "ArrowRight" || e.key === "ArrowLeft";
      if (props.fixedPageControls && verticalLayout && isHorizontalKey) return;
      if (isHorizontalKey || (props.fixedPageControls && isVerticalKey)) {
        e.preventDefault();
        const forward = isVerticalKey
          ? e.key === "ArrowDown"
          : e.key === "ArrowRight";
        const rtl =
          props.fixedPageControls &&
          !verticalLayout &&
          props.typography.comicDirection === "rtl";
        if (forward !== !!rtl) props.onGoNext();
        else props.onGoPrevious();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activePanel, onSetPanel, props]);

  const bookmarkAtLocation = isBookmarked
    ? bookmarks.find(
        (bm) =>
          (currentLocator?.cfi && bm.locator.cfi === currentLocator.cfi) ||
          (currentLocator?.href &&
            bm.locator.href === currentLocator.href &&
            bm.locator.progression === currentLocator.progression),
      )
    : undefined;

  return (
    <>
      {props.showControls && (
        <div
          className={styles.readerToolbar}
          role="toolbar"
          aria-label={t("readerToolbar")}
          onClick={(event) => event.stopPropagation()}
        >
          <Button type="button" onPress={props.onGoBack}>
            <Icon icon={UiBackIcon} size="sm" aria-hidden />
            {props.backLabel ?? t("backToBook")}
          </Button>
          <span className={styles.readerIdentity}>
            <strong className={styles.readerTitle} title={props.bookTitle}>
              {props.bookTitle}
            </strong>
            {chapter && !props.progressLabel.startsWith(chapter) && (
              <span className={styles.readerChapter} title={chapter}>
                {chapter}
              </span>
            )}
          </span>
          <span
            className={styles.readerProgress}
            role="status"
            aria-live="polite"
          >
            {props.progressLabel}
          </span>
          <div className={styles.readerControls}>
            <Button
              type="button"
              onPress={props.onGoPrevious}
              aria-label={t("previousPage")}
              title={t("previousPage")}
              disabled={
                props.currentLocator?.totalProgression === 0 &&
                props.currentLocator?.progression === 0
              }
            >
              <Icon icon={UiBackIcon} aria-hidden />
            </Button>
            <Button
              type="button"
              onPress={props.onGoNext}
              aria-label={t("nextPage")}
              title={t("nextPage")}
            >
              <Icon icon={UiForwardIcon} aria-hidden />
            </Button>
            {props.capabilities?.hasToc && (
              <Tooltip content={t("toc")}>
                <Button
                  type="button"
                  aria-label={t("toc")}
                  aria-pressed={props.activePanel === "toc"}
                  onPress={() => {
                    props.onSetPanel(
                      props.activePanel === "toc" ? null : "toc",
                    );
                  }}
                >
                  <Icon icon={UiListViewIcon} aria-hidden />
                </Button>
              </Tooltip>
            )}
            <Tooltip content={t("readerSettings")}>
              <Button
                type="button"
                aria-label={t("readerSettings")}
                aria-pressed={props.activePanel === "typography"}
                onPress={() => {
                  props.onSetPanel(
                    props.activePanel === "typography" ? null : "typography",
                  );
                }}
              >
                <Icon icon={UiSettingsIcon} aria-hidden />
              </Button>
            </Tooltip>
            <Tooltip content="Add journal entry">
              <Button
                type="button"
                aria-label="Add journal entry"
                onPress={() => setJournalOpen(true)}
              >
                <Icon icon={UiNotesIcon} aria-hidden />
              </Button>
            </Tooltip>
            <Button
              type="button"
              className={styles.mobileMoreToggle}
              aria-label="More reader tools"
              aria-expanded={showMoreControls}
              onPress={() => setShowMoreControls((v) => !v)}
            >
              •••
            </Button>
            <div
              className={`${styles.secondaryControls} ${showMoreControls ? styles.secondaryControlsOpen : ""}`}
            >
              <Tooltip
                content={fullscreen ? t("exitFullscreen") : t("fullscreen")}
              >
                <Button
                  type="button"
                  aria-label={
                    fullscreen ? t("exitFullscreen") : t("fullscreen")
                  }
                  onPress={() => {
                    setFullscreenError(false);
                    const shell = document.querySelector<HTMLElement>(
                      "[data-reader-shell]",
                    );
                    const action = document.fullscreenElement
                      ? document.exitFullscreen()
                      : shell?.requestFullscreen();
                    if (!action) {
                      setFullscreenError(true);
                      return;
                    }
                    void action.catch(() => setFullscreenError(true));
                  }}
                >
                  {fullscreen ? t("exitFullscreen") : t("fullscreen")}
                </Button>
              </Tooltip>
              {fullscreenError ? (
                <span role="status">{t("fullscreenUnavailable")}</span>
              ) : null}
              <Tooltip
                content={props.isBookmarked ? t("bookmarked") : t("bookmark")}
              >
                <Button
                  type="button"
                  aria-label={
                    props.isBookmarked ? t("bookmarked") : t("bookmark")
                  }
                  aria-pressed={props.isBookmarked}
                  onPress={() => {
                    if (props.isBookmarked && bookmarkAtLocation) {
                      props.onRemoveBookmark(bookmarkAtLocation.id);
                    } else {
                      props.onAddBookmark();
                    }
                  }}
                >
                  <Icon icon={UiBookmarkIcon} aria-hidden />
                </Button>
              </Tooltip>
              <Tooltip content={t("bookmarks")}>
                <Button
                  type="button"
                  aria-label={t("bookmarks")}
                  aria-pressed={props.activePanel === "bookmarks"}
                  onPress={() => {
                    props.onSetPanel(
                      props.activePanel === "bookmarks" ? null : "bookmarks",
                    );
                  }}
                >
                  <Icon icon={UiListViewIcon} aria-hidden />
                </Button>
              </Tooltip>
              {props.fixedPageControls && (
                <Tooltip content={t("addNote")}>
                  <Button
                    type="button"
                    aria-label={t("addNote")}
                    onPress={props.onAddNote}
                  >
                    <Icon icon={UiNotesIcon} aria-hidden />
                  </Button>
                </Tooltip>
              )}
              <Tooltip content={t("annotations")}>
                <Button
                  type="button"
                  aria-label={t("annotations")}
                  aria-pressed={props.activePanel === "annotations"}
                  onPress={() => {
                    props.onSetPanel(
                      props.activePanel === "annotations"
                        ? null
                        : "annotations",
                    );
                  }}
                >
                  <Icon icon={UiNotesIcon} aria-hidden />
                </Button>
              </Tooltip>
              {props.capabilities?.hasMediaOverlays ? (
                <>
                  <Button
                    type="button"
                    aria-label={
                      props.overlayPlayback === "playing"
                        ? t("pauseReadAlong")
                        : t("playReadAlong")
                    }
                    title={
                      props.overlayPlayback === "playing"
                        ? t("pauseReadAlong")
                        : t("playReadAlong")
                    }
                    onPress={() => {
                      if (props.overlayPlayback === "playing") {
                        props.onPauseOverlay();
                      } else {
                        props.onPlayOverlay();
                      }
                    }}
                  >
                    <Icon
                      icon={
                        props.overlayPlayback === "playing"
                          ? UiPauseIcon
                          : UiPlayIcon
                      }
                      aria-hidden
                    />
                  </Button>
                  <Button
                    type="button"
                    onPress={() => {
                      props.onOverlayPrevious();
                    }}
                    aria-label={t("previousSegment")}
                  >
                    <Icon icon={UiPreviousIcon} aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    onPress={() => {
                      props.onOverlayNext();
                    }}
                    aria-label={t("nextSegment")}
                  >
                    <Icon icon={UiNextIcon} aria-hidden />
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  aria-label={
                    props.ttsEnabled ? t("stopReadAloud") : t("readAloud")
                  }
                  title={props.ttsEnabled ? t("stopReadAloud") : t("readAloud")}
                  onPress={() => {
                    props.onToggleTts();
                  }}
                >
                  <Icon
                    icon={props.ttsEnabled ? UiPauseIcon : UiPlayIcon}
                    aria-hidden
                  />
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {props.activePanel && (
        <div
          ref={panelRef}
          className={styles.readerPanel}
          role="dialog"
          aria-label={props.activePanel}
          onClick={(event) => event.stopPropagation()}
        >
          <div className={styles.readerPanelHeader}>
            <h2>{props.activePanel}</h2>
            <Button type="button" onPress={() => props.onSetPanel(null)}>
              {t("close")}
            </Button>
          </div>
          <div className={styles.readerPanelBody}>
            {props.activePanel === "toc" &&
              (props.toc.length > 0 ? (
                <TocList
                  entries={props.toc}
                  onGoTo={(locator) => {
                    props.onGoTo(locator);
                    props.onSetPanel(null);
                  }}
                />
              ) : (
                <p>{t("noToc")}</p>
              ))}
            {props.activePanel === "bookmarks" &&
              (props.bookmarks.length > 0 ? (
                <ul className={styles.panelList}>
                  {props.bookmarks.map((bm) => (
                    <li key={bm.id} className={styles.panelListRow}>
                      <button
                        type="button"
                        className={styles.panelListButton}
                        onClick={() => {
                          props.onGoTo(bm.locator);
                          props.onSetPanel(null);
                        }}
                      >
                        {bm.label ?? bm.locator.title ?? t("bookmark")}
                      </button>
                      <CloseIconButton
                        aria-label={t("deleteBookmark")}
                        onClick={() => props.onRemoveBookmark(bm.id)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t("noBookmarks")}</p>
              ))}
            {props.activePanel === "annotations" &&
              (props.annotations.length > 0 ? (
                <ul className={styles.panelList}>
                  {props.annotations.map((ann) => (
                    <li key={ann.id} className={styles.panelListRow}>
                      <button
                        type="button"
                        className={styles.panelListButton}
                        onClick={() => {
                          props.onGoTo(ann.locator);
                          props.onSetPanel(null);
                        }}
                      >
                        {ann.highlightText ?? ann.note ?? t("annotation")}
                      </button>
                      <CloseIconButton
                        aria-label={t("deleteAnnotation")}
                        onClick={() => props.onDeleteAnnotation(ann.id)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p>{t("noAnnotations")}</p>
              ))}
            {props.activePanel === "typography" && (
              <div className={styles.typographyPanel}>
                {props.fixedPageControls && (
                  <>
                    {props.onPreferenceScopeChange ? (
                      <>
                        <label htmlFor="readerPreferenceScope">
                          {t("preferenceScope")}
                        </label>
                        <Select
                          id="readerPreferenceScope"
                          value={props.preferenceScope ?? "work"}
                          onChange={(event) =>
                            props.onPreferenceScopeChange?.(
                              event.target.value as ReaderPreferenceScope,
                            )
                          }
                        >
                          <option value="global">
                            {t("globalReaderPreferences")}
                          </option>
                          <option value="comics">
                            {t("comicsReaderPreferences")}
                          </option>
                          <option value="series">
                            {t("seriesReaderPreferences")}
                          </option>
                          <option value="work">
                            {t("publicationReaderPreferences")}
                          </option>
                          <option value="representation">
                            {t("representationReaderPreferences")}
                          </option>
                          <option value="session">
                            {t("temporarySessionPreferences")}
                          </option>
                        </Select>
                      </>
                    ) : null}
                    <label htmlFor="comicReaderLayout">{t("pageLayout")}</label>
                    <Select
                      id="comicReaderLayout"
                      value={props.typography.comicLayout ?? "single"}
                      onChange={(event) =>
                        props.onTypographyChange({
                          comicLayout: event.target.value,
                        })
                      }
                    >
                      <option value="single">{t("singlePage")}</option>
                      <option value="spread">{t("twoPageSpread")}</option>
                      {props.supportsContinuousScroll ? (
                        <>
                          <option value="continuous_horizontal">
                            {t("continuousHorizontal")}
                          </option>
                          <option value="continuous_vertical">
                            {t("continuousVertical")}
                          </option>
                          <option value="webtoon">{t("webtoon")}</option>
                        </>
                      ) : null}
                    </Select>
                    <label htmlFor="comicReaderDirection">
                      {t("readingDirection")}
                    </label>
                    <Select
                      id="comicReaderDirection"
                      value={props.typography.comicDirection ?? "ltr"}
                      onChange={(event) =>
                        props.onTypographyChange({
                          comicDirection: event.target.value,
                        })
                      }
                    >
                      <option value="ltr">{t("leftToRight")}</option>
                      <option value="rtl">{t("rightToLeft")}</option>
                    </Select>
                    <label htmlFor="comicReaderFit">{t("pageFit")}</label>
                    <Select
                      id="comicReaderFit"
                      value={props.typography.comicFit ?? "contain"}
                      onChange={(event) =>
                        props.onTypographyChange({
                          comicFit: event.target.value,
                        })
                      }
                    >
                      <option value="contain">{t("fitPage")}</option>
                      <option value="width">{t("fitWidth")}</option>
                      <option value="height">{t("fitHeight")}</option>
                      <option value="original">{t("actualSize")}</option>
                      <option value="custom_zoom">{t("customZoom")}</option>
                    </Select>
                    <label htmlFor="comicReaderZoom">{t("zoom")}</label>
                    <Select
                      id="comicReaderZoom"
                      value={props.typography.comicZoom ?? 100}
                      onChange={(event) =>
                        props.onTypographyChange({
                          comicZoom: Number(event.target.value),
                        })
                      }
                    >
                      {[50, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300].map(
                        (zoom) => (
                          <option key={zoom} value={zoom}>
                            {zoom}%
                          </option>
                        ),
                      )}
                    </Select>
                    <Slider
                      id="comicBrightness"
                      label={t("brightness")}
                      value={props.typography.comicBrightness ?? 100}
                      minValue={50}
                      maxValue={150}
                      onChange={(value) =>
                        props.onTypographyChange({ comicBrightness: value })
                      }
                    />
                    <Slider
                      id="comicContrast"
                      label={t("contrast")}
                      value={props.typography.comicContrast ?? 100}
                      minValue={50}
                      maxValue={150}
                      onChange={(value) =>
                        props.onTypographyChange({ comicContrast: value })
                      }
                    />
                    <Slider
                      id="comicPageGap"
                      label={t("pageGap")}
                      value={props.typography.comicPageGap ?? 16}
                      minValue={0}
                      maxValue={64}
                      step={4}
                      formatValue={(value) => `${value}px`}
                      onChange={(value) =>
                        props.onTypographyChange({ comicPageGap: value })
                      }
                    />
                    <Switch
                      isSelected={props.typography.comicGrayscale ?? false}
                      onChange={(value) =>
                        props.onTypographyChange({ comicGrayscale: value })
                      }
                    >
                      {t("grayscale")}
                    </Switch>
                    <label htmlFor="comicBackground">
                      {t("readerBackground")}
                    </label>
                    <Select
                      id="comicBackground"
                      value={props.typography.comicBackground ?? "black"}
                      onChange={(event) =>
                        props.onTypographyChange({
                          comicBackground: event.target.value,
                        })
                      }
                    >
                      <option value="black">{t("backgroundBlack")}</option>
                      <option value="dark">{t("backgroundDark")}</option>
                      <option value="sepia">{t("backgroundSepia")}</option>
                      <option value="light">{t("backgroundLight")}</option>
                    </Select>
                    <label htmlFor="comicCrop">{t("pageCrop")}</label>
                    <Select
                      id="comicCrop"
                      value={props.typography.comicCrop ?? "none"}
                      onChange={(event) =>
                        props.onTypographyChange({
                          comicCrop: event.target.value,
                        })
                      }
                    >
                      <option value="none">{t("cropNone")}</option>
                      <option value="auto">{t("cropAuto")}</option>
                      <option value="manual">{t("cropManual")}</option>
                    </Select>
                    {props.typography.comicCrop === "manual" ? (
                      <Slider
                        id="comicCropPercent"
                        label={t("cropAmount")}
                        value={props.typography.comicCropPercent ?? 0}
                        minValue={0}
                        maxValue={20}
                        onChange={(value) =>
                          props.onTypographyChange({ comicCropPercent: value })
                        }
                      />
                    ) : null}
                    <Switch
                      isSelected={props.typography.comicSplitWidePages ?? false}
                      onChange={(value) =>
                        props.onTypographyChange({ comicSplitWidePages: value })
                      }
                    >
                      {t("splitWidePages")}
                    </Switch>
                    <Switch
                      isSelected={props.typography.comicTapZones ?? true}
                      onChange={(value) =>
                        props.onTypographyChange({ comicTapZones: value })
                      }
                    >
                      {t("tapZones")}
                    </Switch>
                    <Switch
                      isSelected={
                        props.typography.comicGestureNavigation ?? true
                      }
                      onChange={(value) =>
                        props.onTypographyChange({
                          comicGestureNavigation: value,
                        })
                      }
                    >
                      {t("gestureNavigation")}
                    </Switch>
                    <Switch
                      isSelected={props.typography.comicShowPageNumbers ?? true}
                      onChange={(value) =>
                        props.onTypographyChange({
                          comicShowPageNumbers: value,
                        })
                      }
                    >
                      {t("showPageNumbers")}
                    </Switch>
                    <Slider
                      id="comicPrefetchPages"
                      label={t("prefetchPages")}
                      value={props.typography.comicPrefetchPages ?? 1}
                      minValue={0}
                      maxValue={3}
                      onChange={(value) =>
                        props.onTypographyChange({ comicPrefetchPages: value })
                      }
                    />
                    <Switch
                      isSelected={props.typography.comicDataSaver ?? false}
                      onChange={(value) =>
                        props.onTypographyChange({ comicDataSaver: value })
                      }
                    >
                      {t("dataSaver")}
                    </Switch>
                    <Slider
                      id="comicScrollSensitivity"
                      label={t("scrollSensitivity")}
                      value={props.typography.comicScrollSensitivity ?? 100}
                      minValue={50}
                      maxValue={200}
                      onChange={(value) =>
                        props.onTypographyChange({
                          comicScrollSensitivity: value,
                        })
                      }
                    />
                    <Slider
                      id="comicControlsAutoHideSeconds"
                      label={t("controlsAutoHide")}
                      value={props.typography.comicControlsAutoHideSeconds ?? 5}
                      minValue={0}
                      maxValue={30}
                      onChange={(value) =>
                        props.onTypographyChange({
                          comicControlsAutoHideSeconds: value,
                        })
                      }
                    />
                    <Slider
                      id="comicCompletionThreshold"
                      label={t("completionThreshold")}
                      value={props.typography.comicCompletionThreshold ?? 99}
                      minValue={80}
                      maxValue={100}
                      onChange={(value) =>
                        props.onTypographyChange({
                          comicCompletionThreshold: value,
                        })
                      }
                    />
                    <label htmlFor="comicContinueBehavior">
                      {t("continueBehavior")}
                    </label>
                    <Select
                      id="comicContinueBehavior"
                      value={props.typography.comicContinueBehavior ?? "button"}
                      onChange={(event) =>
                        props.onTypographyChange({
                          comicContinueBehavior: event.target.value,
                        })
                      }
                    >
                      <option value="off">{t("continueOff")}</option>
                      <option value="button">{t("continueButton")}</option>
                      <option value="automatic">
                        {t("continueAutomatic")}
                      </option>
                    </Select>
                  </>
                )}
                {!props.fixedPageControls && (
                  <>
                    <label htmlFor="readerFontMode">{t("fontFamily")}</label>
                    <Select
                      id="readerFontMode"
                      value={props.typography.fontMode ?? "default"}
                      onChange={(e) => {
                        const mode = e.target.value;
                        if (mode === "publisher") {
                          props.onTypographyChange({
                            fontMode: "publisher",
                            fontFamily: undefined,
                            fontFamilyId: null,
                          });
                        } else if (mode === "default") {
                          props.onTypographyChange({
                            fontMode: "default",
                            fontFamily: "Georgia, serif",
                            fontFamilyId: null,
                          });
                        } else {
                          props.onTypographyChange({ fontMode: "family" });
                        }
                      }}
                    >
                      <option value="default">
                        {t("readerDefault", {
                          defaultValue: "Application default",
                        })}
                      </option>
                      <option value="publisher">
                        {t("publisherDefault", {
                          defaultValue: "Publisher default",
                        })}
                      </option>
                      <option value="family">
                        {t("chooseFont", { defaultValue: "Choose font…" })}
                      </option>
                    </Select>
                    {props.typography.fontMode === "family" && (
                      <FontPicker
                        id="readerFontFamily"
                        value={props.typography.fontFamilyId ?? null}
                        showPublisherOption={false}
                        onChange={(sel: FontSelection) => {
                          props.onTypographyChange({
                            fontFamilyId: sel.familyId,
                            fontFamily: sel.cssFamily
                              ? `"${sel.cssFamily}", Georgia, serif`
                              : "Georgia, serif",
                          });
                        }}
                      />
                    )}
                    <Slider
                      id="readerFontSize"
                      label={t("fontSize")}
                      minValue={80}
                      maxValue={200}
                      value={props.typography.fontSize ?? 100}
                      formatValue={(value) => `${value}%`}
                      onChange={(fontSize) =>
                        props.onTypographyChange({ fontSize })
                      }
                    />
                    <label htmlFor="readerLineHeight">
                      {t("lineHeight", { defaultValue: "Line height" })}:{" "}
                      {(props.typography.lineHeight ?? 1.5).toFixed(1)}
                    </label>
                    <input
                      id="readerLineHeight"
                      type="range"
                      min={1.1}
                      max={2.4}
                      step={0.1}
                      value={props.typography.lineHeight ?? 1.5}
                      onChange={(e) =>
                        props.onTypographyChange({
                          lineHeight: Number(e.target.value),
                        })
                      }
                    />
                    <label htmlFor="readerMargins">
                      {t("readingMargins")}: {props.typography.margins ?? 20}
                    </label>
                    <input
                      id="readerMargins"
                      type="range"
                      min={0}
                      max={80}
                      step={5}
                      value={props.typography.margins ?? 20}
                      onChange={(event) =>
                        props.onTypographyChange({
                          margins: Number(event.target.value),
                        })
                      }
                    />
                    <label htmlFor="readerTheme">{t("theme")}</label>
                    <Select
                      id="readerTheme"
                      value={props.typography.theme ?? "light"}
                      onChange={(e) =>
                        props.onTypographyChange({ theme: e.target.value })
                      }
                    >
                      <option value="light">{t("themeLight")}</option>
                      <option value="dark">{t("themeDark")}</option>
                      <option value="sepia">{t("themeSepia")}</option>
                    </Select>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {props.selectionVisible && (
        <div
          className={styles.selectionToolbar}
          role="toolbar"
          aria-label={t("selectionActions")}
        >
          <Button type="button" onPress={props.onHighlight}>
            {t("highlight")}
          </Button>
          <Button type="button" onPress={props.onAddNote}>
            {t("addNote")}
          </Button>
          {props.selectionClubActions}
          <Button type="button" onPress={props.onClearSelection}>
            {t("cancel")}
          </Button>
        </div>
      )}

      <JournalComposerDialog
        open={journalOpen}
        onOpenChange={setJournalOpen}
        context={{
          workType: "book",
          workId: props.bookId,
          workTitle: props.bookTitle,
          locator: props.currentLocator
            ? {
                href: props.currentLocator.href ?? "#",
                type: props.currentLocator.type ?? "application/xhtml+xml",
                locations: {
                  totalProgression: props.currentLocator.totalProgression,
                  progression: props.currentLocator.progression,
                  position: props.currentLocator.position,
                },
              }
            : null,
          locatorSummary: props.progressLabel || null,
        }}
      />
    </>
  );
}

export function ReaderErrorState({
  code,
  message,
  isComic,
  onBack,
}: {
  code: string;
  message?: string | null;
  isComic?: boolean;
  onBack: () => void;
}) {
  const { t } = useTranslation("books");
  const labels: Record<string, string> = {
    loading: t("readerLoading"),
    publication_unavailable: t("readerUnavailable"),
    unsupported_format: t("readerUnsupportedFormat"),
    malformed_epub: isComic
      ? "This comic could not be opened."
      : t("readerMalformedEpub"),
    resource_failure: t("readerResourceFailure"),
    preferences_failure: t("readerPreferencesFailure"),
    bookmarks_failure: t("readerBookmarksFailure"),
    annotations_failure: t("readerAnnotationsFailure"),
    overlay_failure: t("readerOverlayFailure"),
    offline_unavailable: t("readerOfflineUnavailable"),
  };
  return (
    <div className={styles.readerError}>
      <p role="alert">{message ?? labels[code] ?? t("readerUnavailable")}</p>
      <p>
        {isComic
          ? "Return to the comic to check its available representations, or retry opening it."
          : t("readerRecoveryHint")}
      </p>
      <Button type="button" onClick={() => window.location.reload()}>
        {t("readerRetry")}
      </Button>
      <Button type="button" onClick={onBack}>
        {t("cancel")}
      </Button>
    </div>
  );
}
