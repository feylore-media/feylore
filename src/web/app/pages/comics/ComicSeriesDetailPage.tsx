import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicSeriesDetail } from "@shared/comics";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { BookCover } from "../../../components/books/BookCover";
import { EmptyState, ErrorState, LoadingState } from "../../../components/states";
import { Pagination } from "../../../components/ui";
import { queryKeys } from "../../../query/query-keys";
import styles from "./comics.module.css";

export function ComicSeriesDetailPage() {
  const { ref = "" } = useParams();
  const { t } = useTranslation("comics");
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const requestedPage = Number(searchParams.get("page") ?? "1");
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const query = useQuery({
    queryKey: queryKeys.comics.seriesDetail(ref, page),
    queryFn: ({ signal }) =>
      api<{ data: ComicSeriesDetail }>(
        `/comics/series/${encodeURIComponent(ref)}?page=${page}&limit=42`,
        { signal },
      ),
    enabled: !!ref,
  });
  const followMutation = useMutation({
    mutationFn: (isFollowing: boolean) =>
      api<void>(`/comics/series/${query.data?.data.series.id}/follow`, {
        method: isFollowing ? "DELETE" : "POST",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["account", "comics", "series"] });
      void queryClient.invalidateQueries({ queryKey: ["account", "comics", "series-detail"] });
    },
  });

  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />;
  const { series, comics, page: pageInfo } = query.data.data;
  return (
    <section className={styles.page}>
      <Link className={styles.backLink} to="/comics/series">{t("backToLibrary")}</Link>
      <header className={styles.seriesHeader}>
        <div>
          <h1>{series.title}</h1>
          <p>
            {[series.publisher, series.startYear, series.status, t("comicCount", { count: series.visibleComicCount })]
              .filter((value) => value != null && value !== "")
              .join(" · ")}
          </p>
        </div>
        <Button
          variant={series.isFollowing ? "subtle" : "default"}
          isDisabled={followMutation.isPending}
          onPress={() => followMutation.mutate(series.isFollowing)}
        >
          {t(series.isFollowing ? "unfollow" : "follow")}
        </Button>
      </header>
      <h2 className={styles.sectionHeading}>{t("issues")}</h2>
      {followMutation.isError ? <ErrorState message={t("followError")} /> : null}
      {comics.length ? (
        <>
          <div className={styles.grid}>
            {comics.map((comic) => (
              <Link className={styles.card} key={comic.id} to={`/comics/${comic.slug}`}>
                <BookCover coverFileId={comic.coverFileId} title={comic.title} />
                <span className={styles.cardTitle}>{comic.title}</span>
                {comic.issueNumberText ? <span className={styles.cardMeta}>#{comic.issueNumberText}</span> : null}
              </Link>
            ))}
          </div>
          <Pagination
            page={pageInfo.page}
            totalPages={pageInfo.totalPages}
            totalItems={pageInfo.total}
            pageSize={pageInfo.limit}
            onPageChange={(nextPage) => {
              const next = new URLSearchParams(searchParams);
              next.set("page", String(nextPage));
              setSearchParams(next);
            }}
          />
        </>
      ) : <EmptyState ns="comics" titleKey="noIssues" detailKey="noIssuesDetail" />}
    </section>
  );
}
