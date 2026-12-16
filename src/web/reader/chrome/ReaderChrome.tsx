import { useEffect, useRef, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { ReadingLocator } from "@shared/books";
import type { TocEntry } from "../adapter/types";
import type { BookmarkItem, AnnotationItem } from "../session/types";
import { Button } from "../../components/primitives";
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
import styles from "../reader.module.css";

interface ReaderChromeProps {
  bookId: string;
  bookTitle: string;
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
  };
  selectionVisible: boolean;
  selectionClubActions?: ReactNode;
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
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activePanel, onSetPanel]);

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
            {t("backToBook")}
          </Button>
          <span className={styles.readerIdentity}>
            <strong className={styles.readerTitle} title={props.bookTitle}>
              {props.bookTitle}
            </strong>
            {chapter && (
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
            <Tooltip content={t("annotations")}>
              <Button
                type="button"
                aria-label={t("annotations")}
                aria-pressed={props.activePanel === "annotations"}
                onPress={() => {
                  props.onSetPanel(
                    props.activePanel === "annotations" ? null : "annotations",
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
                <label htmlFor="readerFontMode">{t("fontFamily")}</label>
                <select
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
                </select>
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
                <label htmlFor="readerFontSize">
                  {t("fontSize")}: {props.typography.fontSize ?? 100}%
                </label>
                <input
                  id="readerFontSize"
                  type="range"
                  min={80}
                  max={200}
                  value={props.typography.fontSize ?? 100}
                  onChange={(e) =>
                    props.onTypographyChange({
                      fontSize: Number(e.target.value),
                    })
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
                <select
                  id="readerTheme"
                  value={props.typography.theme ?? "light"}
                  onChange={(e) =>
                    props.onTypographyChange({ theme: e.target.value })
                  }
                >
                  <option value="light">{t("themeLight")}</option>
                  <option value="dark">{t("themeDark")}</option>
                  <option value="sepia">{t("themeSepia")}</option>
                </select>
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
    </>
  );
}

export function ReaderErrorState({
  code,
  message,
  onBack,
}: {
  code: string;
  message?: string | null;
  onBack: () => void;
}) {
  const { t } = useTranslation("books");
  const labels: Record<string, string> = {
    loading: t("readerLoading"),
    publication_unavailable: t("readerUnavailable"),
    unsupported_format: t("readerUnsupportedFormat"),
    malformed_epub: t("readerMalformedEpub"),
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
      <p>{t("readerRecoveryHint")}</p>
      <Button type="button" onClick={() => window.location.reload()}>
        {t("readerRetry")}
      </Button>
      <Button type="button" onClick={onBack}>
        {t("cancel")}
      </Button>
    </div>
  );
}
