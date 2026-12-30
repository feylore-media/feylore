import { readingLocatorSchema } from "@shared/books";
import { ShareWithClub } from "../../components/clubs/ShareWithClub";
import { useEffect, useRef, useState, type RefObject } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { NavBackLink } from "../../../components/icons/NavLinks";
import { useTranslation } from "react-i18next";
import type { BookDetail } from "@shared/books";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { PdfJsAdapter } from "../../../reader/adapter/PdfJsAdapter";
import { createEpubReader } from "../../../reader/adapter/EpubReadiumAdapter";
import type { ReaderAdapter } from "../../../reader/adapter/types";
import {
  ReaderSessionProvider,
  useReaderSession,
} from "../../../reader/session/ReaderSessionContext";
import {
  ReaderChrome,
  ReaderErrorState,
} from "../../../reader/chrome/ReaderChrome";
import { bookPath, bookReaderPath } from "../../../routes/paths";
import styles from "../../../reader/reader.module.css";

function ReaderContent({
  containerRef,
  slug,
}: {
  containerRef: RefObject<HTMLDivElement | null>;
  slug: string;
}) {
  const { t } = useTranslation("books");
  const navigate = useNavigate();
  const {
    state,
    goTo,
    goNext,
    goPrevious,
    setPanel,
    toggleControls,
    setTypography,
    addBookmark,
    removeBookmark,
    createAnnotation,
    deleteAnnotation,
    playOverlay,
    pauseOverlay,
    overlayNextSegment,
    overlayPreviousSegment,
    toggleTts,
    clearSelection,
  } = useReaderSession();

  const jumped = useRef(false);
  useEffect(() => {
    if (state.loading || !state.capabilities || jumped.current) return;
    const raw = new URLSearchParams(location.search).get("locator");
    jumped.current = true;
    if (!raw) return;
    try {
      const locator = readingLocatorSchema.parse(JSON.parse(raw));
      if (locator.href || locator.cfi) void goTo(locator);
    } catch {
      /* Invalid canonical jumps are ignored. */
    }
  }, [state.loading, state.capabilities, goTo]);
  const progressLabel =
    state.currentLocator?.totalProgression != null
      ? `${Math.round(state.currentLocator.totalProgression * 100)}%`
      : (state.currentLocator?.title ?? "");

  if (state.error && state.error !== "loading" && !state.capabilities) {
    return (
      <ReaderErrorState
        code={state.error}
        message={state.errorMessage}
        onBack={() => navigate(bookPath(slug))}
      />
    );
  }

  const isPdf = state.capabilities?.supportsBookmarks && state.capabilities?.isReflowable === false && state.currentLocator?.type === "pdf-page";

  return (
    <div
      className={styles.readerShell}
      data-reader-shell
      data-reader-appearance={state.typography.theme ?? "light"}
      data-reader-layout={
        state.capabilities?.isReflowable === false ? "fixed" : "reflowable"
      }
      onClick={toggleControls}
    >
      <ReaderChrome
        bookId={slug}
        bookTitle={state.bookTitle}
        showControls={state.showControls}
        capabilities={state.capabilities}
        activePanel={state.activePanel}
        toc={state.toc}
        bookmarks={state.bookmarks}
        annotations={state.annotations}
        isBookmarked={state.isCurrentLocationBookmarked}
        currentLocator={state.currentLocator}
        overlayPlayback={state.overlayState.playback}
        ttsEnabled={state.ttsEnabled}
        progressLabel={progressLabel}
        typography={state.typography}
        fixedPageControls={isPdf}
        supportsContinuousScroll={isPdf}
        selectionVisible={!!state.selection}
        selectionClubActions={
          state.selection && (
            <ShareWithClub
              workId={state.bookId}
              locator={state.selection.locator}
              text={state.selection.text.highlight}
            />
          )
        }
        onToggleControls={toggleControls}
        onSetPanel={setPanel}
        onGoBack={() => navigate(bookPath(slug))}
        onGoTo={(locator) => void goTo(locator)}
        onGoPrevious={() => void goPrevious()}
        onGoNext={() => void goNext()}
        onAddBookmark={() => void addBookmark()}
        onRemoveBookmark={(id) => void removeBookmark(id)}
        onDeleteAnnotation={(id) => void deleteAnnotation(id)}
        onHighlight={() => void createAnnotation({ highlightOnly: true })}
        onAddNote={() => void createAnnotation({ note: "" })}
        onClearSelection={clearSelection}
        onTypographyChange={(update) => setTypography(update)}
        onPlayOverlay={() => void playOverlay()}
        onPauseOverlay={pauseOverlay}
        onOverlayNext={() => void overlayNextSegment()}
        onOverlayPrevious={() => void overlayPreviousSegment()}
        onToggleTts={toggleTts}
      />
      {state.loading && (
        <p className={styles.readerError} role="status">
          {t("readerLoading")}
        </p>
      )}
      {state.overlayState.error && (
        <p role="alert">{state.overlayState.error}</p>
      )}
      <div ref={containerRef} className={styles.readerViewport} />
    </div>
  );
}

export function BookReaderPage() {
  const { t } = useTranslation("books");
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const containerRef = useRef<HTMLDivElement>(null);
  const [book, setBook] = useState<BookDetail | null>(null);
  const repParam = searchParams.get("rep");

  // Ensure production /read/* routes load with the scoped reader CSP header
  // even when reached via client-side SPA navigation from another route.
  useEffect(() => {
    if (!import.meta.env.PROD || typeof performance === "undefined") return;
    const navEntry = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (!navEntry?.name) return;
    try {
      const initialPath = new URL(navEntry.name).pathname;
      if (!initialPath.startsWith("/read/")) {
        window.location.replace(window.location.href);
      }
    } catch {
      // Ignore malformed navigation URL
    }
  }, []);

  useEffect(() => {
    if (!slug) return;
    void api<{ data: BookDetail }>(`/books/${slug}`).then((r) =>
      setBook(r.data),
    );
  }, [slug]);

  if (!book || !slug) return <p role="status">{t("readerLoading")}</p>;

  const readableReps = book.representations.filter(
    (r) =>
      ["epub", "pdf"].includes(r.format.toLowerCase()) && !r.unavailableAt,
  );

  if (readableReps.length === 0) {
    return (
      <div className={styles.readerShell}>
        <ReaderErrorState
          code="unsupported_format"
          onBack={() => navigate(bookPath(slug))}
        />
      </div>
    );
  }

  const needsPicker =
    !repParam &&
    !book.userState.progressRepresentationId &&
    readableReps.length > 1;

  if (needsPicker) {
    return (
      <div className={styles.readerShell}>
        <div className={styles.readerToolbar}>
          <NavBackLink to={bookPath(slug)}>{book.title}</NavBackLink>
        </div>
        <div className={styles.repPicker}>
          <h2>{t("selectRepresentation")}</h2>
          {readableReps.map((rep) => (
            <Button
              key={rep.id}
              type="button"
              onClick={() => {
                navigate(
                  `${bookReaderPath(slug)}?rep=${encodeURIComponent(rep.id)}`,
                  {
                    replace: true,
                  },
                );
              }}
            >
              {t("readerRepOption", {
                defaultValue: "{{format}} · {{count}} file(s)",
                format: rep.format.toUpperCase(),
                count: rep.files.length,
              })}
            </Button>
          ))}
        </div>
      </div>
    );
  }

  const initialRepId =
    repParam ??
    (book.userState.progressRepresentationId &&
    readableReps.some((r) => r.id === book.userState.progressRepresentationId)
      ? book.userState.progressRepresentationId
      : readableReps[0]!.id);
  const selectedRep =
    readableReps.find((r) => r.id === initialRepId) ?? readableReps[0]!;
  const isPdfRep = selectedRep.format.toLowerCase() === "pdf";
  const pdfFileId =
    selectedRep.files.find((f) => f.role === "content")?.id ??
    selectedRep.files[0]?.id;

  return (
    <ReaderSessionProvider
      bookSlug={slug}
      book={book}
      initialRepresentationId={selectedRep.id}
      containerRef={containerRef}
      publicationUrl={
        isPdfRep && pdfFileId
          ? `/api/v1/files/${encodeURIComponent(pdfFileId)}/content`
          : undefined
      }
      adapterFactory={(container, format): ReaderAdapter =>
        format.toLowerCase() === "pdf"
          ? new PdfJsAdapter(container)
          : createEpubReader(container)
      }
    >
      <ReaderContent containerRef={containerRef} slug={slug} />
    </ReaderSessionProvider>
  );
}
