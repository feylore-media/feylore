import { Link, useSearchParams } from "react-router";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { BookSeriesSummary } from "@shared/books";
import type { PaginatedResponse } from "@shared/api";
import { useAccountApi } from "../../useAccountApi";
import { useAuth } from "../../auth-context";
import { accountQueryScope } from "../../../query/query-keys";
import { Button, SearchField, Select } from "../../../components/primitives";
import { Badge, CoverStack, Pagination } from "../../../components/ui";
import { Icon } from "../../../components/icons/Icon";
import {
  UiBellFilledIcon,
  UiBellIcon,
  UiBookIcon,
  UiSelectedIcon,
  UiStarFilledIcon,
  UiStarIcon,
} from "../../../components/icons/ui-icons";
import { useDebouncedValue } from "../../../hooks/books/useDebouncedSearchParam";
import {
  bookPath,
  bookReaderPath,
  bookSeriesPath,
} from "../../../routes/paths";
import styles from "../../../components/books/books.module.css";

type SeriesStatusFilter =
  "all" | "in_progress" | "completed" | "unread" | "favorites" | "tracked";

export function BooksSeriesPage() {
  const { t } = useTranslation("books");
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const scope = user ? accountQueryScope(user) : "signed-out";
  const [searchParams, setSearchParams] = useSearchParams();

  const rawQ = searchParams.get("q") ?? "";
  const debouncedQ = useDebouncedValue(rawQ, 250);
  const status = (searchParams.get("status") ?? "all") as SeriesStatusFilter;
  const sortParam = searchParams.get("sort") ?? "name";
  const orderParam = searchParams.get("order") === "desc" ? "desc" : "asc";
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const limit = 24;

  const queryKey = [
    "account",
    scope,
    "books",
    "series",
    { q: debouncedQ, status, sort: sortParam, order: orderParam, page, limit },
  ];

  const query = useQuery({
    queryKey,
    enabled: !authLoading && !!user,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => {
      const qs = new URLSearchParams({
        status,
        sort: sortParam,
        order: orderParam,
        page: String(page),
        limit: String(limit),
      });
      if (debouncedQ) qs.set("q", debouncedQ);
      return accountApi<PaginatedResponse<BookSeriesSummary>>(
        `/books/series?${qs.toString()}`,
        { signal },
      );
    },
  });

  const favoriteMutation = useMutation({
    mutationFn: ({ id, favorite }: { id: string; favorite: boolean }) =>
      accountApi(`/books/series/${id}/favorite`, {
        method: "PUT",
        body: JSON.stringify({ favorite }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["account", scope, "books", "series"],
      });
    },
  });

  const trackMutation = useMutation({
    mutationFn: ({ id, tracked }: { id: string; tracked: boolean }) =>
      accountApi(`/books/series/${id}/track`, {
        method: "PUT",
        body: JSON.stringify({ tracked }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["account", scope, "books", "series"],
      });
    },
  });

  function patchParams(
    updates: Record<string, string | null>,
    resetPage = true,
  ) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(updates)) {
        if (!v || v === "all") next.delete(k);
        else next.set(k, v);
      }
      if (resetPage) next.delete("page");
      return next;
    });
  }

  const seriesList = query.data?.data ?? [];
  const total = query.data?.page.total ?? seriesList.length;
  const totalPages = query.data?.page.totalPages ?? 1;

  return (
    <div className={styles.seriesPage}>
      <div className={styles.pageHeaderRow}>
        <h1 className={styles.pageTitle}>
          {t("browseSeries", { defaultValue: "Browse All Series" })}
          {!query.isPending && (
            <span className={styles.pageCount}>{total}</span>
          )}
        </h1>
      </div>

      <div className={styles.seriesToolbar}>
        <div className={styles.seriesSearchWrap}>
          <SearchField
            value={rawQ}
            onChange={(q) => patchParams({ q: q || null })}
            label={t("searchSeriesPlaceholder", {
              defaultValue: "Search by series name or author…",
            })}
            clearLabel={t("clearSearch")}
          />
        </div>
        <Select
          aria-label={t("seriesStatusFilter", {
            defaultValue: "Filter series",
          })}
          value={status}
          onChange={(e) => patchParams({ status: e.target.value })}
        >
          <option value="all">{t("all", { defaultValue: "All" })}</option>
          <option value="in_progress">
            {t("seriesInProgress", { defaultValue: "In Progress" })}
          </option>
          <option value="completed">
            {t("seriesCompleted", { defaultValue: "Completed" })}
          </option>
          <option value="unread">
            {t("seriesUnread", { defaultValue: "Unread" })}
          </option>
          <option value="favorites">
            {t("favorites", { defaultValue: "Favorites" })}
          </option>
          <option value="tracked">
            {t("trackedReleases", { defaultValue: "Tracked Releases" })}
          </option>
        </Select>
        <Select
          aria-label={t("sortLabel")}
          value={`${sortParam}:${orderParam}`}
          onChange={(e) => {
            const [s, o] = e.target.value.split(":");
            patchParams({ sort: s ?? "name", order: o ?? "asc" });
          }}
        >
          <option value="name:asc">
            {t("sortNameAZ", { defaultValue: "Name (A–Z)" })}
          </option>
          <option value="name:desc">
            {t("sortNameZA", { defaultValue: "Name (Z–A)" })}
          </option>
          <option value="bookCount:desc">
            {t("sortMostBooks", { defaultValue: "Most Books" })}
          </option>
          <option value="progress:desc">
            {t("sortProgress", { defaultValue: "Completion Progress" })}
          </option>
        </Select>
      </div>

      {query.isError && (
        <div className={styles.errorBanner} role="alert">
          <span>{t("loadError")}</span>
          <Button type="button" onClick={() => void query.refetch()}>
            {t("retry")}
          </Button>
        </div>
      )}

      {!query.isPending && seriesList.length === 0 ? (
        <div className={styles.emptyInline}>
          <h2 className={styles.emptyInlineTitle}>
            {rawQ || status !== "all"
              ? t("noResults")
              : t("noSeries", { defaultValue: "No series yet" })}
          </h2>
          <p className={styles.emptyInlineDetail}>
            {rawQ || status !== "all"
              ? t("noResultsDetail")
              : t("noSeriesDetail", {
                  defaultValue:
                    "Series appear here automatically once books in your library belong to a series.",
                })}
          </p>
          {(rawQ || status !== "all") && (
            <Button
              type="button"
              onClick={() =>
                patchParams({ q: null, status: null, sort: null, order: null })
              }
            >
              {t("clearFilters")}
            </Button>
          )}
        </div>
      ) : (
        <div className={styles.seriesBrowseGrid}>
          {seriesList.map((s) => {
            const actionBook = s.continueBook ?? s.nextBook;
            const actionHref = actionBook
              ? actionBook.canReadInApp && s.continueBook
                ? bookReaderPath(actionBook.slug)
                : bookPath(actionBook.slug)
              : null;
            const isComplete =
              s.accessibleBooksCount > 0 &&
              s.completedBooksCount >= s.accessibleBooksCount;

            return (
              <article key={s.id} className={styles.seriesBrowseCard}>
                <div className={styles.seriesCardMedia}>
                  <Link
                    to={bookSeriesPath(s.id)}
                    className={styles.seriesCardCoverLink}
                    aria-label={s.name}
                  >
                    <CoverStack coverFileIds={s.coverFileIds} title={s.name} />
                  </Link>
                  <div className={styles.seriesCardQuickActions}>
                    <Button
                      type="button"
                      className={`${styles.seriesIconBtn} ${
                        s.favorite ? styles.seriesIconBtnActive : ""
                      }`}
                      aria-pressed={s.favorite}
                      aria-label={
                        s.favorite
                          ? t("unfavoriteSeries", {
                              defaultValue: "Remove series from favorites",
                            })
                          : t("favoriteSeries", {
                              defaultValue: "Favorite series",
                            })
                      }
                      onPress={() =>
                        favoriteMutation.mutate({
                          id: s.id,
                          favorite: !s.favorite,
                        })
                      }
                    >
                      <Icon
                        icon={s.favorite ? UiStarFilledIcon : UiStarIcon}
                        size="sm"
                      />
                    </Button>
                    <Button
                      type="button"
                      className={`${styles.seriesIconBtn} ${
                        s.tracked ? styles.seriesIconBtnTracked : ""
                      }`}
                      aria-pressed={s.tracked}
                      aria-label={
                        s.tracked
                          ? t("untrackSeries", {
                              defaultValue: "Stop tracking series releases",
                            })
                          : t("trackSeries", {
                              defaultValue: "Track series releases",
                            })
                      }
                      onPress={() =>
                        trackMutation.mutate({ id: s.id, tracked: !s.tracked })
                      }
                    >
                      <Icon
                        icon={s.tracked ? UiBellFilledIcon : UiBellIcon}
                        size="sm"
                      />
                    </Button>
                  </div>
                </div>

                <div className={styles.seriesCardBody}>
                  <Link
                    to={bookSeriesPath(s.id)}
                    className={styles.seriesCardTitleLink}
                  >
                    <h2 className={styles.seriesCardTitle}>{s.name}</h2>
                  </Link>
                  {s.authors.length > 0 && (
                    <div className={styles.seriesCardAuthor}>
                      {s.authors.map((a) => a.name).join(", ")}
                    </div>
                  )}

                  <div className={styles.seriesProgressRow}>
                    <div
                      className={styles.seriesProgressTrack}
                      role="progressbar"
                      aria-valuenow={s.completionPercent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={t("seriesCompletionLabel", {
                        defaultValue: "{{completed}} of {{total}} books read",
                        completed: s.completedBooksCount,
                        total: s.accessibleBooksCount,
                      })}
                    >
                      <div
                        className={
                          isComplete
                            ? styles.seriesProgressFillComplete
                            : styles.seriesProgressFill
                        }
                        style={{ width: `${s.completionPercent}%` }}
                      />
                    </div>
                    <span className={styles.seriesProgressFraction}>
                      {s.completedBooksCount}/{s.accessibleBooksCount}
                    </span>
                  </div>

                  <div className={styles.seriesCardFooter}>
                    {actionBook && actionHref ? (
                      <Link to={actionHref} className={styles.seriesActionLink}>
                        <Icon icon={UiBookIcon} size="sm" />
                        <span>
                          {s.continueBook
                            ? t("continueReading", {
                                defaultValue: "Continue Reading",
                              })
                            : t("readNext", { defaultValue: "Read Next" })}
                        </span>
                      </Link>
                    ) : isComplete ? (
                      <Badge role="success">
                        <Icon icon={UiSelectedIcon} size={13} />{" "}
                        {t("seriesCompleted", { defaultValue: "Completed" })}
                      </Badge>
                    ) : (
                      <Link
                        to={bookSeriesPath(s.id)}
                        className={styles.seriesActionLink}
                      >
                        {t("viewSeries", { defaultValue: "View series" })}
                      </Link>
                    )}

                    {s.tracked && (
                      <Badge role="info">
                        {t("tracking", { defaultValue: "Tracking" })}
                      </Badge>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {!query.isPending && seriesList.length > 0 && (
        <Pagination
          page={page}
          totalPages={totalPages}
          totalItems={total}
          pageSize={limit}
          onPageChange={(nextPage) =>
            patchParams(
              { page: nextPage === 1 ? null : String(nextPage) },
              false,
            )
          }
        />
      )}
    </div>
  );
}
