import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicListItem } from "@shared/comics";
import { api } from "../../api";
import { Input, Select } from "../../../components/primitives";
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
  return params.get("view") === "pull-list" ? (
    <ComicPullList />
  ) : (
    <ComicsCatalog home={home} />
  );
}

function ComicsCatalog({ home = false }: { home?: boolean }) {
  const canStream = usePermission(PERMISSIONS.FILES_STREAM);
  const { t } = useTranslation("comics");
  const canAddMedia = usePermission(PERMISSIONS.INGEST_WRITE);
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
      </header>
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
                ) : comic.issueNumberText ? (
                  <span className={styles.cardMeta}>
                    #{comic.issueNumberText}
                  </span>
                ) : null}
              </Link>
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
