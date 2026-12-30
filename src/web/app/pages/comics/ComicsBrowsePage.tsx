import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicListItem } from "@shared/comics";
import { api } from "../../api";
import { Button, Input, Select } from "../../../components/primitives";
import { SaveLibraryView } from "../../../components/shelves/SaveLibraryView";
import { ShelfSelectionBar } from "../../../components/shelves/ShelfSelectionBar";
import { SelectableCard } from "../../../components/shelves/SelectableCard";
import { useShelfBulkSelection } from "../../../hooks/shelves/useShelfBulkSelection";
import {
  comicsUnsupportedFilters,
  comicsViewFilter,
  comicsViewSort,
} from "../../../components/shelves/saved-view-filter";
import { BookCover } from "../../../components/books/BookCover";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "../../../components/states";
import { Pagination } from "../../../components/ui";
import { queryKeys } from "../../../query/query-keys";
import styles from "./comics.module.css";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { ComicPullList } from "./ComicPullList";

export function ComicsBrowsePage({ home = false }: { home?: boolean }) {
  const [params] = useSearchParams();
  if (params.get("view") === "pull-list") {
    return <ComicPullList />;
  }
  if (home && params.get("view") !== "continue") {
    return <ComicsHomeView />;
  }
  return <ComicsCatalog home={home} />;
}

function ComicsHomeView() {
  const canStream = usePermission(PERMISSIONS.FILES_STREAM);
  const canAddMedia = usePermission(PERMISSIONS.INGEST_WRITE);
  const { t } = useTranslation("comics");

  const continueQuery = useQuery({
    queryKey: [...queryKeys.comics.list("", 1, "all"), "continue", "home"],
    queryFn: ({ signal }) =>
      api<{ data: ComicListItem[] }>("/comics?view=continue&limit=6", {
        signal,
      }),
  });
  const recentQuery = useQuery({
    queryKey: [...queryKeys.comics.list("", 1, "all"), "recent", "home"],
    queryFn: ({ signal }) =>
      api<{ data: ComicListItem[] }>("/comics?view=recent&limit=12", {
        signal,
      }),
  });
  const seriesQuery = useQuery({
    queryKey: [...queryKeys.comics.series("", false, 1), "home"],
    queryFn: ({ signal }) =>
      api<{
        data: Array<{
          id: string;
          slug: string;
          title: string;
          coverFileId: string | null;
          publisher: string | null;
          visibleComicCount: number;
          isFollowing: boolean;
        }>;
      }>("/comics/series?limit=6", { signal }),
  });

  if (
    continueQuery.isPending ||
    recentQuery.isPending ||
    seriesQuery.isPending
  ) {
    return <LoadingState />;
  }
  if (continueQuery.isError || recentQuery.isError || seriesQuery.isError) {
    return (
      <ErrorState
        onRetry={() => {
          void continueQuery.refetch();
          void recentQuery.refetch();
          void seriesQuery.refetch();
        }}
      />
    );
  }

  const continuing = continueQuery.data.data;
  const recent = recentQuery.data.data;
  const series = seriesQuery.data.data;

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>{t("yourComics")}</h1>
          <p>{t("title")}</p>
        </div>
        <div className={styles.createActions}>
          <Link className={styles.createLink} to="/comics/library">
            {t("openLibrary")}
          </Link>
          <Link
            className={styles.createLink}
            to="/comics/library?view=pull-list"
          >
            {t("pullList")}
          </Link>
          {canAddMedia ? (
            <Link className={styles.createLink} to="/comics/new">
              {t("addComic")}
            </Link>
          ) : null}
        </div>
      </header>

      <section aria-labelledby="comics-home-continue">
        <h2 id="comics-home-continue" className={styles.sectionHeading}>
          {t("continueReading")}
        </h2>
        {continuing.length ? (
          <div className={styles.grid}>
            {continuing.map((comic) => (
              <Link
                className={styles.card}
                key={comic.id}
                to={`/read/comic/${comic.slug}`}
              >
                <BookCover
                  coverUrl={
                    canStream && comic.correctedCoverId
                      ? `/api/v1/comics/${comic.id}/representations/${comic.correctedCoverId}/cover`
                      : undefined
                  }
                  coverFileId={comic.coverFileId}
                  title={comic.title}
                />
                <span className={styles.cardTitle}>{comic.title}</span>
                {comic.series ? (
                  <span className={styles.cardMeta}>
                    {comic.series.title}
                    {comic.issueNumberText
                      ? ` · #${comic.issueNumberText}`
                      : ""}
                  </span>
                ) : null}
              </Link>
            ))}
          </div>
        ) : (
          <p className={styles.cardMeta}>{t("noInProgress")}</p>
        )}
      </section>

      {series.length > 0 && (
        <section aria-labelledby="comics-home-series">
          <h2 id="comics-home-series" className={styles.sectionHeading}>
            {t("activeSeries")}
          </h2>
          <div className={styles.grid}>
            {series.map((s) => (
              <Link
                className={styles.card}
                key={s.id}
                to={`/comics/series/${s.slug}`}
              >
                <BookCover coverFileId={s.coverFileId} title={s.title} />
                <span className={styles.cardTitle}>{s.title}</span>
                <span className={styles.cardMeta}>
                  {[
                    s.publisher,
                    t("comicCount", { count: s.visibleComicCount }),
                    s.isFollowing ? t("following") : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="comics-home-recent">
        <h2 id="comics-home-recent" className={styles.sectionHeading}>
          {t("recentlyAdded")}
        </h2>
        {recent.length ? (
          <div className={styles.grid}>
            {recent.map((comic) => (
              <Link
                className={styles.card}
                key={comic.id}
                to={`/comics/${comic.slug}`}
              >
                <BookCover
                  coverUrl={
                    canStream && comic.correctedCoverId
                      ? `/api/v1/comics/${comic.id}/representations/${comic.correctedCoverId}/cover`
                      : undefined
                  }
                  coverFileId={comic.coverFileId}
                  title={comic.title}
                />
                <span className={styles.cardTitle}>{comic.title}</span>
                {comic.series ? (
                  <span className={styles.cardMeta}>
                    {comic.series.title}
                    {comic.issueNumberText
                      ? ` · #${comic.issueNumberText}`
                      : ""}
                  </span>
                ) : null}
              </Link>
            ))}
          </div>
        ) : (
          <EmptyState
            ns="comics"
            titleKey="noComics"
            detailKey="noComicsDetail"
          />
        )}
      </section>
    </section>
  );
}

function ComicsCatalog({ home = false }: { home?: boolean }) {
  const canStream = usePermission(PERMISSIONS.FILES_STREAM);
  const { t } = useTranslation("comics");
  const canAddMedia = usePermission(PERMISSIONS.INGEST_WRITE);
  const canSaveShelf = usePermission(PERMISSIONS.SHELVES_WRITE);
  const {
    selectionMode,
    selected,
    selectedIds,
    toggleSelectionMode,
    toggleItem,
    selectPage,
    clearSelection,
    cancel: cancelSelection,
  } = useShelfBulkSelection();
  const [searchParams, setSearchParams] = useSearchParams();
  const search = searchParams.get("q") ?? "";
  const view = searchParams.get("view") === "continue" ? "continue" : undefined;
  const readingValue = searchParams.get("reading");
  const readingStatus =
    readingValue === "read" || readingValue === "unread" ? readingValue : "all";
  const requestedPage = Number(searchParams.get("page") ?? "1");
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  const query = useQuery({
    queryKey: [...queryKeys.comics.list(search, page, readingStatus), view],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ page: String(page), limit: "42" });
      if (view) params.set("view", view);
      if (search.trim()) params.set("q", search.trim());
      if (readingStatus !== "all") params.set("readingStatus", readingStatus);
      return api<{
        data: ComicListItem[];
        page: { total: number; totalPages: number };
      }>(`/comics?${params.toString()}`, { signal });
    },
  });

  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />;

  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>
            {t(
              view === "continue"
                ? "continueReading"
                : home
                  ? "yourComics"
                  : "library",
            )}
          </h1>
          <p>{t("title")}</p>
        </div>
        {canAddMedia ? (
          <Link className={styles.createLink} to="/comics/new">
            {t("addComic")}
          </Link>
        ) : null}
        <label className={styles.search}>
          <span>{t("searchLabel")}</span>
          <Input
            type="search"
            value={search}
            placeholder={t("searchHint")}
            onChange={(event) => {
              const next = new URLSearchParams(searchParams);
              const value = event.currentTarget.value;
              if (value) next.set("q", value);
              else next.delete("q");
              next.delete("page");
              setSearchParams(next, { replace: true });
            }}
          />
        </label>
        <label className={styles.search}>
          <span>{t("readingStatus")}</span>
          <Select
            value={readingStatus}
            onChange={(event) => {
              const next = new URLSearchParams(searchParams);
              if (event.target.value === "all") next.delete("reading");
              else next.set("reading", event.target.value);
              next.delete("page");
              setSearchParams(next, { replace: true });
            }}
          >
            <option value="all">{t("readingAll")}</option>
            <option value="unread">{t("unread")}</option>
            <option value="read">{t("read")}</option>
          </Select>
        </label>
        {canSaveShelf && (
          <>
            <Button
              type="button"
              variant={selectionMode ? "primary" : "default"}
              aria-pressed={selectionMode}
              onClick={toggleSelectionMode}
            >
              {t("select", { ns: "books", defaultValue: "Select" })}
            </Button>
            <SaveLibraryView
              scope="comics"
              disabled={!!search.trim()}
              unsupportedFilters={comicsUnsupportedFilters({ q: search })}
              expression={comicsViewFilter({ view, readingStatus })}
              sortLevels={comicsViewSort()}
            />
          </>
        )}
      </header>
      {canSaveShelf && selectionMode && (
        <ShelfSelectionBar
          scope="comics"
          subjectType="comic"
          selectedIds={selectedIds}
          currentPageIds={query.data.data.map((c) => c.id)}
          onSelectPage={() => selectPage(query.data.data.map((c) => c.id))}
          onClearSelection={clearSelection}
          onCancel={cancelSelection}
          onDone={cancelSelection}
        />
      )}
      {query.data.data.length === 0 ? (
        <EmptyState
          ns="comics"
          titleKey="noComics"
          detailKey="noComicsDetail"
        />
      ) : (
        <>
          <div className={styles.grid}>
            {query.data.data.map((comic) => (
              <SelectableCard
                key={comic.id}
                selectionMode={canSaveShelf && selectionMode}
                selected={selected.has(comic.id)}
                label={comic.title}
                onToggle={() => toggleItem(comic.id)}
              >
                <Link className={styles.card} to={`/comics/${comic.slug}`}>
                  <BookCover
                    coverUrl={
                      canStream && comic.correctedCoverId
                        ? `/api/v1/comics/${comic.id}/representations/${comic.correctedCoverId}/cover`
                        : undefined
                    }
                    coverFileId={comic.coverFileId}
                    title={comic.title}
                  />
                  <span className={styles.cardTitle}>{comic.title}</span>
                  {comic.series ? (
                    <span className={styles.cardMeta}>
                      {comic.series.title}
                      {comic.issueNumberText
                        ? ` · #${comic.issueNumberText}`
                        : ""}
                    </span>
                  ) : comic.issueNumberText ? (
                    <span className={styles.cardMeta}>
                      #{comic.issueNumberText}
                    </span>
                  ) : null}
                </Link>
              </SelectableCard>
            ))}
          </div>
          <Pagination
            page={page}
            totalPages={query.data.page.totalPages}
            totalItems={query.data.page.total}
            pageSize={42}
            onPageChange={(nextPage) => {
              const next = new URLSearchParams(searchParams);
              next.set("page", String(nextPage));
              setSearchParams(next);
            }}
          />
        </>
      )}
    </section>
  );
}
