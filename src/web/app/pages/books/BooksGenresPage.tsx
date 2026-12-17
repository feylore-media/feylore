import { Link, useSearchParams } from "react-router";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { BookGenreSummary } from "@shared/books";
import type { PaginatedResponse } from "@shared/api";
import { useAccountApi } from "../../useAccountApi";
import { useAuth } from "../../auth-context";
import { accountQueryScope } from "../../../query/query-keys";
import { SearchField, Select, Button } from "../../../components/primitives";
import { Badge, CoverStack, Pagination } from "../../../components/ui";
import { useDebouncedValue } from "../../../hooks/books/useDebouncedSearchParam";
import styles from "../../../components/books/books.module.css";

export function BooksGenresPage() {
  const { t } = useTranslation("books");
  const { user, loading: authLoading } = useAuth();
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : "signed-out";
  const [searchParams, setSearchParams] = useSearchParams();

  const rawQ = searchParams.get("q") ?? "";
  const debouncedQ = useDebouncedValue(rawQ, 250);
  const sort = searchParams.get("sort") === "name" ? "name" : "count";
  const order =
    searchParams.get("order") === "asc"
      ? "asc"
      : sort === "name"
        ? "asc"
        : "desc";
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const limit = 24;

  const query = useQuery({
    queryKey: [
      "account",
      scope,
      "books",
      "genres",
      { q: debouncedQ, sort, order, page, limit },
    ],
    enabled: !authLoading && !!user,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => {
      const qs = new URLSearchParams({
        sort,
        order,
        page: String(page),
        limit: String(limit),
      });
      if (debouncedQ) qs.set("q", debouncedQ);
      return accountApi<PaginatedResponse<BookGenreSummary>>(
        `/books/genres?${qs.toString()}`,
        { signal },
      );
    },
  });

  const genres = query.data?.data ?? [];
  const total = query.data?.page.total ?? genres.length;
  const totalPages = query.data?.page.totalPages ?? 1;

  function patchParams(
    updates: Record<string, string | null>,
    resetPage = true,
  ) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(updates)) {
        if (!v) next.delete(k);
        else next.set(k, v);
      }
      if (resetPage) next.delete("page");
      return next;
    });
  }

  return (
    <div className={styles.seriesPage}>
      <div className={styles.pageHeaderRow}>
        <h1 className={styles.pageTitle}>
          {t("genres", { defaultValue: "Genres" })}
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
            label={t("searchGenresPlaceholder", {
              defaultValue: "Search genres…",
            })}
            clearLabel={t("clearSearch")}
          />
        </div>
        <Select
          aria-label={t("sortLabel")}
          value={`${sort}:${order}`}
          onChange={(e) => {
            const [nextSort, nextOrder] = e.target.value.split(":");
            patchParams({
              sort: nextSort ?? "count",
              order: nextOrder ?? "desc",
            });
          }}
        >
          <option value="count:desc">
            {t("sortMostBooks", { defaultValue: "Most books" })}
          </option>
          <option value="name:asc">
            {t("sortNameAZ", { defaultValue: "Name (A–Z)" })}
          </option>
          <option value="name:desc">
            {t("sortNameZA", { defaultValue: "Name (Z–A)" })}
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

      {!query.isPending && genres.length === 0 ? (
        <div className={styles.emptyInline}>
          <h2 className={styles.emptyInlineTitle}>
            {t("noGenres", { defaultValue: "No genres found" })}
          </h2>
          <p className={styles.emptyInlineDetail}>
            {t("noGenresDetail", {
              defaultValue:
                "Books in your library do not have matching genres yet.",
            })}
          </p>
        </div>
      ) : (
        <div className={styles.genreGrid}>
          {genres.map((g) => (
            <Link
              key={g.name}
              to={`/books/library?genre=${encodeURIComponent(g.name)}`}
              className={styles.genreCard}
            >
              <CoverStack
                coverFileIds={g.coverFileIds}
                title={g.name}
                size="sm"
              />
              <div className={styles.genreCardFooter}>
                <span className={styles.cardTitle}>{g.name}</span>
                <Badge role="accent">
                  {t("bookCount", { count: g.bookCount })}
                </Badge>
              </div>
            </Link>
          ))}
        </div>
      )}

      {!query.isPending && genres.length > 0 && (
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
