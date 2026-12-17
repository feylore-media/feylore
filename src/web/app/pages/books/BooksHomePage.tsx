import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type {
  BookGenreSummary,
  BookListItem,
  BookSeriesSummary,
} from "@shared/books";
import type { PaginatedResponse } from "@shared/api";
import type { ShelfDetail, ShelfPublic } from "@shared/shelves";
import { useAccountApi } from "../../useAccountApi";
import { useAuth, usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { accountQueryScope } from "../../../query/query-keys";
import { BookCard } from "../../../components/books/BookCard";
import { BookShelfRow } from "../../../components/books/BookShelfRow";
import { ShelfPreviewCard } from "../../../components/books/ShelfPreviewCard";
import { BookGridSkeleton } from "../../../components/books/BookGrid";
import { Button, ButtonLink } from "../../../components/primitives";
import { Badge, CoverStack } from "../../../components/ui";
import { bookSeriesPath } from "../../../routes/paths";
import styles from "../../../components/books/books.module.css";

interface ShelfPreviewData {
  shelf: ShelfPublic;
  covers: (string | null)[];
  itemCount: number;
}

export function BooksHomePage() {
  const { t } = useTranslation("books");
  const { user, loading: authLoading } = useAuth();
  const canWrite = usePermission(PERMISSIONS.BOOKS_WRITE);
  const accountApi = useAccountApi();
  const scope = user ? accountQueryScope(user) : "signed-out";
  const enabled = !authLoading && !!user;

  const continueQuery = useQuery({
    queryKey: ["account", scope, "books", "home", "continue"],
    enabled,
    queryFn: ({ signal }) =>
      accountApi<PaginatedResponse<BookListItem>>(
        "/books?view=continue&limit=12&page=1",
        { signal },
      ),
  });

  const recentQuery = useQuery({
    queryKey: ["account", scope, "books", "home", "recent"],
    enabled,
    queryFn: ({ signal }) =>
      accountApi<PaginatedResponse<BookListItem>>(
        "/books?view=recent&limit=12&page=1",
        { signal },
      ),
  });

  const seriesQuery = useQuery({
    queryKey: ["account", scope, "books", "home", "series"],
    enabled,
    queryFn: ({ signal }) =>
      accountApi<PaginatedResponse<BookSeriesSummary>>(
        "/books/series?limit=8&page=1&sort=name&order=asc",
        { signal },
      ),
  });

  const genresQuery = useQuery({
    queryKey: ["account", scope, "books", "home", "genres"],
    enabled,
    queryFn: ({ signal }) =>
      accountApi<PaginatedResponse<BookGenreSummary>>(
        "/books/genres?limit=12&page=1&sort=count&order=desc",
        { signal },
      ),
  });

  const shelvesQuery = useQuery({
    queryKey: ["account", scope, "books", "home", "shelves"],
    enabled,
    queryFn: async ({ signal }): Promise<ShelfPreviewData[]> => {
      const r = await accountApi<{ data: ShelfPublic[] }>(
        "/shelves?scope=books",
        { signal },
      );
      const top = r.data.slice(0, 6);
      return Promise.all(
        top.map(async (shelf) => {
          try {
            const detail = await accountApi<{ data: ShelfDetail }>(
              `/shelves/${shelf.id}`,
              { signal },
            );
            const books = detail.data.items
              .map((i) => i.book)
              .filter((b): b is BookListItem => b != null);
            return {
              shelf,
              covers: books.slice(0, 4).map((b) => b.coverFileId),
              itemCount: detail.data.items.length,
            };
          } catch {
            return { shelf, covers: [], itemCount: 0 };
          }
        }),
      );
    },
  });

  const continueBooks = continueQuery.data?.data ?? [];
  const recentBooks = recentQuery.data?.data ?? [];
  const seriesList = seriesQuery.data?.data ?? [];
  const genresList = genresQuery.data?.data ?? [];
  const shelfPreviews = shelvesQuery.data ?? [];

  const isEmptyLibrary =
    !recentQuery.isPending &&
    !recentQuery.isError &&
    recentBooks.length === 0 &&
    !continueQuery.isPending &&
    continueBooks.length === 0;

  if (isEmptyLibrary) {
    return (
      <div className={styles.homePage}>
        <section className={styles.emptyInline}>
          <h1 className={styles.emptyInlineTitle}>{t("noBooks")}</h1>
          <p className={styles.emptyInlineDetail}>{t("noBooksDetail")}</p>
          <div className={styles.emptyInlineActions}>
            {canWrite && (
              <ButtonLink to="/add" variant="primary">
                {t("import")}
              </ButtonLink>
            )}
            {canWrite && (
              <ButtonLink to="/books/new">{t("newBook")}</ButtonLink>
            )}
            <ButtonLink to="/books/library">{t("browseLibrary")}</ButtonLink>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className={styles.homePage}>
      {continueQuery.isPending ? (
        <BookGridSkeleton count={6} />
      ) : continueQuery.isError ? (
        <div className={styles.errorBanner} role="alert">
          <span>{t("loadError")}</span>
          <Button type="button" onClick={() => void continueQuery.refetch()}>
            {t("retry")}
          </Button>
        </div>
      ) : continueBooks.length > 0 ? (
        <BookShelfRow
          title={t("homeContinue")}
          seeAllHref="/books/continue"
          seeAllLabel={t("seeAll")}
        >
          {continueBooks.map((book) => (
            <BookCard key={book.id} book={book} />
          ))}
        </BookShelfRow>
      ) : null}

      {shelvesQuery.isPending ? (
        <div className={styles.shelfRow}>
          <h2 className={styles.shelfRowTitle}>{t("homeShelves")}</h2>
          <BookGridSkeleton count={4} />
        </div>
      ) : shelvesQuery.isError ? (
        <div className={styles.errorBanner} role="alert">
          <span>{t("loadError")}</span>
          <Button type="button" onClick={() => void shelvesQuery.refetch()}>
            {t("retry")}
          </Button>
        </div>
      ) : shelfPreviews.length > 0 ? (
        <section className={styles.shelfRow} aria-label={t("homeShelves")}>
          <div className={styles.shelfRowHeader}>
            <h2 className={styles.shelfRowTitle}>{t("homeShelves")}</h2>
            <Link to="/shelves" className={styles.shelfRowSeeAll}>
              {t("allShelves")}
            </Link>
          </div>
          <div className={styles.shelvesPreviewRow}>
            {shelfPreviews.map((p) => (
              <ShelfPreviewCard
                key={p.shelf.id}
                shelf={p.shelf}
                coverFileIds={p.covers}
                itemCount={p.itemCount}
              />
            ))}
          </div>
        </section>
      ) : (
        <section className={styles.shelfRow}>
          <h2 className={styles.shelfRowTitle}>{t("homeShelves")}</h2>
          <p className={styles.shelfRowEmpty}>
            {t("homeShelvesEmpty")}{" "}
            <Link to="/shelves">{t("createShelf")}</Link>
          </p>
        </section>
      )}

      {recentQuery.isPending ? (
        <BookGridSkeleton count={6} />
      ) : recentQuery.isError ? (
        <div className={styles.errorBanner} role="alert">
          <span>{t("loadError")}</span>
          <Button type="button" onClick={() => void recentQuery.refetch()}>
            {t("retry")}
          </Button>
        </div>
      ) : recentBooks.length > 0 ? (
        <BookShelfRow
          title={t("homeRecent")}
          seeAllHref="/books/recent"
          seeAllLabel={t("seeAll")}
        >
          {recentBooks.map((book) => (
            <BookCard key={book.id} book={book} />
          ))}
        </BookShelfRow>
      ) : null}

      {!seriesQuery.isPending && seriesList.length > 0 && (
        <section className={styles.shelfRow} aria-label={t("homeSeries")}>
          <div className={styles.shelfRowHeader}>
            <h2 className={styles.shelfRowTitle}>{t("homeSeries")}</h2>
            <Link to="/books/series" className={styles.shelfRowSeeAll}>
              {t("seeAll")}
            </Link>
          </div>
          <div className={styles.seriesPreviewTrack}>
            {seriesList.map((s) => (
              <Link
                key={s.id}
                to={bookSeriesPath(s.id)}
                className={styles.seriesPreviewCard}
              >
                <CoverStack
                  coverFileIds={s.coverFileIds}
                  title={s.name}
                  size="sm"
                />
                <div className={styles.seriesPreviewInfo}>
                  <div className={styles.cardTitle}>{s.name}</div>
                  {s.authors.length > 0 && (
                    <div className={styles.cardMeta}>
                      {s.authors.map((a) => a.name).join(", ")}
                    </div>
                  )}
                  <div className={styles.seriesMiniProgressRow}>
                    <div className={styles.seriesProgressTrack}>
                      <div
                        className={
                          s.completionPercent >= 100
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
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {!genresQuery.isPending && genresList.length > 0 && (
        <section
          className={styles.shelfRow}
          aria-label={t("genres", { defaultValue: "Genres" })}
        >
          <div className={styles.shelfRowHeader}>
            <h2 className={styles.shelfRowTitle}>
              {t("genres", { defaultValue: "Genres" })}
            </h2>
            <Link to="/books/genres" className={styles.shelfRowSeeAll}>
              {t("seeAll")}
            </Link>
          </div>
          <div className={styles.genrePillRow}>
            {genresList.map((g) => (
              <Link
                key={g.name}
                to={`/books/library?genre=${encodeURIComponent(g.name)}`}
                className={styles.genreChipLink}
              >
                <span>{g.name}</span>
                <Badge role="neutral">{g.bookCount}</Badge>
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className={styles.homeOverview}>
        <p className={styles.homeOverviewText}>{t("homeOverview")}</p>
        <div className={styles.emptyInlineActions}>
          <ButtonLink to="/books/library" variant="primary">
            {t("browseLibrary")}
          </ButtonLink>
          {canWrite && <ButtonLink to="/add">{t("import")}</ButtonLink>}
        </div>
      </section>
    </div>
  );
}
