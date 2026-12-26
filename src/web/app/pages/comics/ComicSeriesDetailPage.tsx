import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicMissingIssue, ComicSeriesDetail } from "@shared/comics";
import { api } from "../../api";
import { Button, Input } from "../../../components/primitives";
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
  const [missingNumber, setMissingNumber] = useState("");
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
  const gapsQuery = useQuery({
    queryKey: ["account", "comics", "missing-issues", ref],
    queryFn: ({ signal }) => api<{ data: ComicMissingIssue[] }>(`/comics/series/${encodeURIComponent(ref)}/missing-issues`, { signal }),
    enabled: !!ref,
  });
  const gapMutation = useMutation({
    mutationFn: (issueNumberText: string) => api(`/comics/series/${encodeURIComponent(ref)}/missing-issues`, {
      method: "POST", body: JSON.stringify({ issueNumberText }),
    }),
    onSuccess: () => {
      setMissingNumber("");
      void queryClient.invalidateQueries({ queryKey: ["account", "comics", "missing-issues", ref] });
    },
  });
  const removeGapMutation = useMutation({
    mutationFn: (id: string) => api(`/comics/series/${encodeURIComponent(ref)}/missing-issues/${id}`, { method: "DELETE" }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["account", "comics", "missing-issues", ref] }),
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
      <section aria-labelledby="confirmed-gaps-heading">
        <h2 id="confirmed-gaps-heading" className={styles.sectionHeading}>{t("confirmedMissingIssues")}</h2>
        <form className={styles.gapForm} onSubmit={(event) => { event.preventDefault(); if (missingNumber.trim()) gapMutation.mutate(missingNumber.trim()); }}>
          <label htmlFor="comic-missing-number">{t("issueNumber")}</label>
          <Input id="comic-missing-number" value={missingNumber} onChange={(event) => setMissingNumber(event.currentTarget.value)} maxLength={100} />
          <Button type="submit" isDisabled={!missingNumber.trim() || gapMutation.isPending}>{t("addConfirmedMissingIssue")}</Button>
        </form>
        {gapsQuery.isError || gapMutation.isError || removeGapMutation.isError ? <ErrorState message={t("missingIssuesError")} /> : null}
        {gapsQuery.data?.data.map((gap) => (
          <div className={styles.gapRow} key={gap.id}>
            <span>#{gap.issueNumberText} · {t("confirmedPublication")}</span>
            <Button variant="subtle" isDisabled={removeGapMutation.isPending} onPress={() => removeGapMutation.mutate(gap.id)}>{t("remove")}</Button>
          </div>
        ))}
      </section>
    </section>
  );
}
