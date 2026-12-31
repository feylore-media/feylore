import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicSeriesListResponse } from "@shared/comics";
import { api } from "../../api";
import { Button, Input } from "../../../components/primitives";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "../../../components/states";
import { Pagination } from "../../../components/ui";
import { queryKeys } from "../../../query/query-keys";
import styles from "./comics.module.css";

export function ComicsSeriesPage() {
  const { t } = useTranslation("comics");
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const search = searchParams.get("q") ?? "";
  const following = searchParams.get("following") === "true";
  const rawPage = Number(searchParams.get("page") ?? "1");
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const query = useQuery({
    queryKey: queryKeys.comics.series(search, following, page),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ page: String(page), limit: "42" });
      if (search.trim()) params.set("q", search.trim());
      if (following) params.set("following", "true");
      return api<ComicSeriesListResponse>(`/comics/series?${params}`, {
        signal,
      });
    },
  });
  const followMutation = useMutation({
    mutationFn: ({
      seriesId,
      isFollowing,
    }: {
      seriesId: string;
      isFollowing: boolean;
    }) =>
      api<void>(`/comics/series/${seriesId}/follow`, {
        method: isFollowing ? "DELETE" : "POST",
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["account", "comics", "series"],
      }),
  });

  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />;
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>{following ? t("following") : t("series")}</h1>
          <p>{t("title")}</p>
        </div>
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
      </header>
      {followMutation.isError ? (
        <ErrorState message={t("followError")} />
      ) : null}
      {query.data.data.length === 0 ? (
        <EmptyState
          ns="comics"
          titleKey="noSeries"
          detailKey="noSeriesDetail"
        />
      ) : (
        <>
          <div className={styles.seriesList}>
            {query.data.data.map((series) => (
              <article className={styles.seriesRow} key={series.id}>
                <div className={styles.seriesInfo}>
                  <h2>
                    <Link to={`/comics/series/${series.slug}`}>
                      {series.title}
                    </Link>
                  </h2>
                  <p>
                    {[
                      series.publisher,
                      series.startYear,
                      series.status,
                      t("comicCount", { count: series.visibleComicCount }),
                    ]
                      .filter((value) => value != null && value !== "")
                      .join(" · ")}
                  </p>
                </div>
                <Button
                  variant={series.isFollowing ? "subtle" : "default"}
                  isDisabled={followMutation.isPending}
                  onPress={() =>
                    followMutation.mutate({
                      seriesId: series.id,
                      isFollowing: series.isFollowing,
                    })
                  }
                >
                  {t(series.isFollowing ? "unfollow" : "follow")}
                </Button>
              </article>
            ))}
          </div>
          <Pagination
            page={page}
            totalPages={query.data.page.totalPages}
            totalItems={query.data.page.total}
            pageSize={query.data.page.limit}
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
