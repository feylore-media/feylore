import { readingLocatorSchema, type ReadingLocator } from "@shared/books";
import type { ComicDetail } from "@shared/comics";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { ErrorState, LoadingState } from "../../../components/states";
import { PdfJsAdapter } from "../../../reader/adapter/PdfJsAdapter";
import { ImagePublicationAdapter } from "../../../reader/adapter/ImagePublicationAdapter";
import type { ReaderAdapter } from "../../../reader/adapter/types";
import {
  ReaderSessionProvider,
  type ReaderPreferenceScope,
  useReaderSession,
} from "../../../reader/session/ReaderSessionContext";
import {
  ReaderChrome,
  ReaderErrorState,
} from "../../../reader/chrome/ReaderChrome";
import readerStyles from "../../../reader/reader.module.css";
import styles from "./comics.module.css";

type ComicContinuationTarget = {
  slug: string;
  title: string;
  issueNumberText: string | null;
  href?: string;
  readingState?: { digital: boolean; physical: boolean; external: boolean };
};

function ComicReaderContent({
  comic,
  containerRef,
  orderContext,
}: {
  comic: ComicDetail;
  containerRef: RefObject<HTMLDivElement | null>;
  orderContext: { orderId: string; entryId: string | null } | null;
}) {
  const { t } = useTranslation("comics");
  const navigate = useNavigate();
  const {
    state,
    goTo,
    goNext,
    goPrevious,
    setPanel,
    toggleControls,
    setTypography,
    loadPreferenceScope,
    addBookmark,
    completeReading,
    removeBookmark,
    createAnnotation,
    deleteAnnotation,
    clearSelection,
  } = useReaderSession();
  const currentRep = comic.representations.find(
    (rep) => rep.id === state.representationId,
  );
  const accessibleMark = (mark: { representationId: string | null }) =>
    mark.representationId === currentRep?.id ||
    mark.representationId === currentRep?.equivalentId ||
    (!mark.representationId && comic.representations.length === 1);
  const jumped = useRef(false);
  const completed = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const touchNavigated = useRef(false);
  const [completionError, setCompletionError] = useState(false);
  const [preferenceScope, setPreferenceScope] =
    useState<ReaderPreferenceScope>("work");
  const isFinished =
    (state.currentLocator?.totalProgression ?? 0) >=
    (state.typography.comicCompletionThreshold ?? 99) / 100;
  const continueBehavior = state.typography.comicContinueBehavior ?? "button";
  const nextQuery = useQuery<{ data: ComicContinuationTarget | null }>({
    queryKey: [
      "account",
      "comics",
      "next",
      comic.id,
      orderContext?.orderId,
      orderContext?.entryId,
    ],
    queryFn: ({ signal }) =>
      orderContext
        ? api<{ data: ComicContinuationTarget | null }>(
            `/orders/${encodeURIComponent(orderContext.orderId)}/comics/next${orderContext.entryId ? `?entry=${encodeURIComponent(orderContext.entryId)}` : ""}`,
            { signal },
          )
        : api<{ data: ComicContinuationTarget | null }>(
            `/comics/${encodeURIComponent(comic.id)}/next`,
            { signal },
          ),
    enabled: isFinished && (!!orderContext || !!comic.series),
  });

  useEffect(() => {
    if (state.loading || !state.capabilities || jumped.current) return;
    jumped.current = true;
    const raw = new URLSearchParams(location.search).get("locator");
    if (!raw) return;
    try {
      const locator = readingLocatorSchema.parse(JSON.parse(raw));
      if (locator.pageIndex != null || locator.href) void goTo(locator);
    } catch {
      // Ignore malformed external locators.
    }
  }, [state.loading, state.capabilities, goTo]);

  useEffect(() => {
    if (
      !state.showControls ||
      state.typography.comicControlsAutoHideSeconds === 0
    )
      return;
    const timeout = window.setTimeout(
      toggleControls,
      (state.typography.comicControlsAutoHideSeconds ?? 5) * 1000,
    );
    return () => window.clearTimeout(timeout);
  }, [
    state.showControls,
    state.typography.comicControlsAutoHideSeconds,
    toggleControls,
  ]);

  useEffect(() => {
    if (!isFinished || completed.current) return;
    completed.current = true;
    void completeReading().catch(() => setCompletionError(true));
  }, [isFinished, completeReading]);

  useEffect(() => {
    if (
      !isFinished ||
      continueBehavior !== "automatic" ||
      !nextQuery.data?.data
    )
      return;
    if (nextQuery.data.data?.href) {
      if (nextQuery.data.data.href.startsWith("/read/"))
        navigate(nextQuery.data.data.href);
      return;
    }
    if (nextQuery.data.data?.readingState?.digital === false) return;
    if (nextQuery.data.data)
      navigate(`/read/comic/${encodeURIComponent(nextQuery.data.data.slug)}`);
  }, [isFinished, continueBehavior, nextQuery.data, navigate, orderContext]);

  if (state.error && state.error !== "loading" && !state.capabilities) {
    return (
      <ReaderErrorState
        code={state.error}
        message={state.errorMessage}
        isComic
        onBack={() => navigate(`/comics/${comic.slug}`)}
      />
    );
  }

  const page = state.currentLocator?.pageIndex;
  const progressLabel =
    state.loading && page == null
      ? t("openingReader")
      : state.typography.comicShowPageNumbers === false
        ? ""
        : t("pagePosition", {
            page: state.currentLocator?.position ?? (page ?? 0) + 1,
            total:
              state.currentLocator?.displayTotalPages ??
              comic.representations.find(
                (rep) => rep.id === state.representationId,
              )?.pageCount ??
              "—",
          });

  return (
    <div
      className={readerStyles.readerShell}
      data-reader-shell
      data-reader-appearance={state.typography.theme ?? "dark"}
      data-reader-layout="fixed"
      data-reader-comic-background={state.typography.comicBackground ?? "black"}
    >
      <ReaderChrome
        bookId={comic.id}
        bookTitle={comic.title}
        backLabel={t("backToComic", "Back to comic")}
        showControls={state.showControls}
        capabilities={state.capabilities}
        activePanel={state.activePanel}
        toc={state.toc}
        bookmarks={state.bookmarks.filter(accessibleMark)}
        annotations={state.annotations.filter(accessibleMark)}
        isBookmarked={state.isCurrentLocationBookmarked}
        currentLocator={state.currentLocator}
        overlayPlayback={state.overlayState.playback}
        ttsEnabled={state.ttsEnabled}
        progressLabel={progressLabel}
        typography={state.typography}
        selectionVisible={false}
        fixedPageControls
        supportsContinuousScroll
        preferenceScope={preferenceScope}
        onPreferenceScopeChange={(scope) => {
          setPreferenceScope(scope);
          loadPreferenceScope(scope);
        }}
        onToggleControls={toggleControls}
        onSetPanel={setPanel}
        onGoBack={() => navigate(`/comics/${comic.slug}`)}
        onGoTo={(locator: ReadingLocator) => void goTo(locator)}
        onGoPrevious={() => void goPrevious()}
        onGoNext={() => void goNext()}
        onAddBookmark={() => void addBookmark()}
        onRemoveBookmark={(id) => void removeBookmark(id)}
        onDeleteAnnotation={(id) => void deleteAnnotation(id)}
        onHighlight={() => void createAnnotation({ highlightOnly: true })}
        onAddNote={() => {
          const note = window.prompt(t("annotationNotePrompt"));
          if (note?.trim()) void createAnnotation({ note: note.trim() });
        }}
        onClearSelection={clearSelection}
        onTypographyChange={(update) =>
          setTypography(
            update as Partial<typeof state.typography>,
            preferenceScope,
          )
        }
        onPlayOverlay={() => undefined}
        onPauseOverlay={() => undefined}
        onOverlayNext={() => undefined}
        onOverlayPrevious={() => undefined}
        onToggleTts={() => undefined}
      />
      {state.loading ? (
        <p className={readerStyles.readerError} role="status">
          {t("readerLoading")}
        </p>
      ) : null}
      {state.error && state.capabilities ? (
        <p className={styles.readerError} role="alert">
          {state.errorMessage ?? t("readerError")}
        </p>
      ) : null}
      <div
        ref={containerRef}
        className={readerStyles.readerViewport}
        aria-label={t("readerViewport")}
        onClick={(event) => {
          if (touchNavigated.current) {
            touchNavigated.current = false;
            return;
          }
          if (!state.typography.comicTapZones) {
            toggleControls();
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          const forward = (event.clientX - rect.left) / rect.width >= 0.5;
          const isNext =
            (state.typography.comicDirection ?? "ltr") === "rtl"
              ? !forward
              : forward;
          if (isNext) void goNext();
          else void goPrevious();
        }}
        onTouchStart={(event) => {
          touchNavigated.current = false;
          if (event.touches.length !== 1) {
            touchStart.current = null;
            return;
          }
          touchStart.current = {
            x: event.touches[0]?.clientX ?? 0,
            y: event.touches[0]?.clientY ?? 0,
          };
        }}
        onTouchMove={(event) => {
          if (event.touches.length !== 1) touchStart.current = null;
        }}
        onTouchEnd={(event) => {
          const start = touchStart.current;
          touchStart.current = null;
          if (!start || !state.typography.comicGestureNavigation) return;
          const delta = (event.changedTouches[0]?.clientX ?? start.x) - start.x;
          const verticalDelta =
            (event.changedTouches[0]?.clientY ?? start.y) - start.y;
          if (
            Math.abs(delta) < 48 ||
            Math.abs(delta) <= Math.abs(verticalDelta)
          )
            return;
          touchNavigated.current = true;
          const forward =
            (state.typography.comicDirection ?? "ltr") === "rtl"
              ? delta > 0
              : delta < 0;
          if (forward) void goNext();
          else void goPrevious();
        }}
        onWheel={(event) => {
          const sensitivity = state.typography.comicScrollSensitivity ?? 100;
          if (
            sensitivity === 100 ||
            ![
              "continuous_vertical",
              "continuous_horizontal",
              "webtoon",
            ].includes(state.typography.comicLayout ?? "")
          )
            return;
          event.preventDefault();
          if (state.typography.comicLayout === "continuous_horizontal")
            event.currentTarget.scrollLeft +=
              (event.deltaY * sensitivity) / 100;
          else
            event.currentTarget.scrollTop += (event.deltaY * sensitivity) / 100;
        }}
      />
      {isFinished && continueBehavior === "button" && nextQuery.data?.data ? (
        <Button
          className={styles.readerNextPublication}
          onPress={() => {
            const nextData = nextQuery.data!.data!;
            const nextHref =
              nextData.href ??
              (nextData.readingState?.digital === false
                ? `/comics/${encodeURIComponent(nextData.slug)}`
                : `/read/comic/${encodeURIComponent(nextData.slug)}`);
            void completeReading()
              .then(() => navigate(nextHref))
              .catch(() => setCompletionError(true));
          }}
        >
          {t("continueWithPublication", {
            title: nextQuery.data.data.title,
            number: nextQuery.data.data.issueNumberText
              ? ` #${nextQuery.data.data.issueNumberText}`
              : "",
          })}
        </Button>
      ) : null}
      {completionError ? (
        <p className={styles.readerError} role="alert">
          {t("completionSaveError")}
        </p>
      ) : null}
    </div>
  );
}

export function ComicReaderPage() {
  const { ref = "" } = useParams();
  const { t } = useTranslation("comics");
  const [searchParams] = useSearchParams();
  const orderId = searchParams.get("order");
  const orderContext = orderId
    ? { orderId, entryId: searchParams.get("entry") }
    : null;
  const containerRef = useRef<HTMLDivElement>(null);
  const query = useQuery({
    queryKey: ["account", "comics", "detail", ref],
    queryFn: ({ signal }) =>
      api<{ data: ComicDetail }>(`/comics/${encodeURIComponent(ref)}`, {
        signal,
      }),
    enabled: !!ref,
  });
  const comic = query.data?.data;
  const readable = useMemo(
    () =>
      (comic?.representations ?? []).filter(
        (rep) =>
          rep.fileCount > 0 &&
          rep.status === "active" &&
          ["cbz", "cbr", "cb7", "pdf"].includes(rep.format.toLowerCase()),
      ),
    [comic],
  );
  const selected = useMemo(() => {
    const wanted = searchParams.get("representation");
    return readable.find((rep) => rep.id === wanted) ?? readable[0];
  }, [readable, searchParams]);
  const readerRepresentations = useMemo(
    () =>
      readable.map((rep) => ({ id: rep.id, format: rep.format.toLowerCase() })),
    [readable],
  );

  if (query.isPending) return <LoadingState />;
  if (query.isError || !comic)
    return <ErrorState onRetry={() => void query.refetch()} />;
  if (!selected) return <ErrorState message={t("noReadableRepresentation")} />;
  const root = `/api/v1/comics/${encodeURIComponent(comic.id)}/representations/${encodeURIComponent(selected.id)}`;
  const format = selected.format.toLowerCase();
  const isPdf = format === "pdf";
  const repUrl = `/representations/${encodeURIComponent(selected.id)}/reading-progress`;
  return (
    <ReaderSessionProvider
      bookSlug={comic.slug}
      book={null}
      workType="comic"
      workId={comic.id}
      workTitle={comic.title}
      representations={readerRepresentations}
      initialRepresentationId={selected.id}
      containerRef={containerRef}
      bookmarkUrl={`/comics/${encodeURIComponent(comic.id)}/bookmarks`}
      annotationUrl={`/comics/${encodeURIComponent(comic.id)}/annotations`}
      progressReadUrl={repUrl}
      progressWriteUrl={repUrl}
      publicationUrl={isPdf ? `${root}/content` : `${root}/pages`}
      seriesPreferencesUrl={
        comic.series
          ? `/comic-series/${encodeURIComponent(comic.series.id)}/reader-preferences`
          : undefined
      }
      workPreferencesUrl={`/comics/${encodeURIComponent(comic.id)}/reader-preferences`}
      representationPreferencesUrl={`/comics/${encodeURIComponent(comic.id)}/representations/${encodeURIComponent(selected.id)}/reader-preferences`}
      adapterFactory={(container, selectedFormat): ReaderAdapter =>
        selectedFormat === "pdf"
          ? new PdfJsAdapter(container)
          : new ImagePublicationAdapter(container)
      }
    >
      <ComicReaderContent
        comic={comic}
        containerRef={containerRef}
        orderContext={orderContext}
      />
    </ReaderSessionProvider>
  );
}
