import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  ComicListItem,
  ComicStoryArcDetail,
  ComicStoryArcListItem,
} from "@shared/comics";
import { api } from "../../api";
import { BookCover } from "../../../components/books/BookCover";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "../../../components/states";
import { Pagination } from "../../../components/ui";
import styles from "./comics.module.css";

export function ComicsStoryArcsPage() {
  const canStream = usePermission(PERMISSIONS.FILES_STREAM);
  const { ref } = useParams();
  const { t } = useTranslation("comics");
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedPage = Number(searchParams.get("page") ?? "1");
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
  type StoryArcPageData =
    | { data: ComicStoryArcDetail }
    | {
        data: ComicStoryArcListItem[];
        page: { total: number; totalPages: number; limit: number };
      };
  const query = useQuery<StoryArcPageData>({
    queryKey: ["account", "comics", "story-arcs", ref ?? null, page],
    queryFn: ({ signal }) =>
      ref
        ? api<{ data: ComicStoryArcDetail }>(
            `/comics/story-arcs/${encodeURIComponent(ref)}?page=${page}&limit=42`,
            { signal },
          )
        : api<{
            data: ComicStoryArcListItem[];
            page: { total: number; totalPages: number; limit: number };
          }>(`/comics/story-arcs?page=${page}&limit=42`, { signal }),
  });
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />;
  if (!ref) {
    const result = query.data as {
      data: ComicStoryArcListItem[];
      page: { total: number; totalPages: number; limit: number };
    };
    return (
      <section className={styles.page}>
        <header className={styles.header}>
          <div>
            <h1>{t("storyArcs")}</h1>
            <p>{t("storyArcsHint")}</p>
          </div>
        </header>
        {result.data.length ? (
          <div className={styles.seriesList}>
            {result.data.map((arc) => (
              <article key={arc.id} className={styles.seriesRow}>
                <div className={styles.seriesInfo}>
                  <h2>
                    <Link to={`/comics/story-arcs/${arc.slug}`}>
                      {arc.title}
                    </Link>
                  </h2>
                  <p>{t("comicCount", { count: arc.memberCount })}</p>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            ns="comics"
            titleKey="noStoryArcs"
            detailKey="noStoryArcsDetail"
          />
        )}
        <Pagination
          page={page}
          totalPages={result.page.totalPages}
          totalItems={result.page.total}
          pageSize={result.page.limit}
          onPageChange={(next) => {
            const params = new URLSearchParams(searchParams);
            params.set("page", String(next));
            setSearchParams(params);
          }}
        />
      </section>
    );
  }
  const detail = (query.data as { data: ComicStoryArcDetail }).data;
  const comics: ComicListItem[] = detail.comics;
  return (
    <section className={styles.page}>
      <Link className={styles.backLink} to="/comics/story-arcs">
        {t("backToStoryArcs")}
      </Link>
      <header className={styles.header}>
        <div>
          <h1>{detail.title}</h1>
          <p>
            {detail.description ||
              t("comicCount", { count: detail.memberCount })}
          </p>
        </div>
      </header>
      {comics.length ? (
        <>
          <div className={styles.grid}>
            {comics.map((comic) => (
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
                {comic.issueNumberText ? (
                  <span className={styles.cardMeta}>
                    #{comic.issueNumberText}
                  </span>
                ) : null}
              </Link>
            ))}
          </div>
          <Pagination
            page={detail.page.page}
            totalPages={detail.page.totalPages}
            totalItems={detail.page.total}
            pageSize={detail.page.limit}
            onPageChange={(next) => {
              const params = new URLSearchParams(searchParams);
              params.set("page", String(next));
              setSearchParams(params);
            }}
          />
        </>
      ) : (
        <EmptyState
          ns="comics"
          titleKey="noStoryArcIssues"
          detailKey="noStoryArcIssuesDetail"
        />
      )}
    </section>
  );
}
