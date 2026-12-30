import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SeriesFeeds } from "./SeriesFeeds";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  ComicInferredGap,
  ComicMissingIssue,
  ComicSeriesDetail,
} from "@shared/comics";
import { api } from "../../api";
import { Button, Input } from "../../../components/primitives";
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

export function ComicSeriesDetailPage() {
  const canStream = usePermission(PERMISSIONS.FILES_STREAM);
  const { ref = "" } = useParams();
  const { t } = useTranslation("comics");
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [missingNumber, setMissingNumber] = useState("");
  const canWrite = usePermission(PERMISSIONS.COMICS_WRITE);
  const requestedPage = Number(searchParams.get("page") ?? "1");
  const page =
    Number.isSafeInteger(requestedPage) && requestedPage > 0
      ? requestedPage
      : 1;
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
      void queryClient.invalidateQueries({
        queryKey: ["account", "comics", "series"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["account", "comics", "series-detail"],
      });
    },
  });
  const gapsQuery = useQuery({
    queryKey: ["account", "comics", "missing-issues", ref],
    queryFn: ({ signal }) =>
      api<{ data: ComicMissingIssue[] }>(
        `/comics/series/${encodeURIComponent(ref)}/missing-issues`,
        { signal },
      ),
    enabled: !!ref,
  });
  const inferredGapsQuery = useQuery({
    queryKey: ["account", "comics", "inferred-gaps", ref],
    queryFn: ({ signal }) =>
      api<{ data: ComicInferredGap[] }>(
        `/comics/series/${encodeURIComponent(ref)}/inferred-gaps`,
        { signal },
      ),
    enabled: !!ref,
  });
  const gapMutation = useMutation({
    mutationFn: (issueNumberText: string) =>
      api(`/comics/series/${encodeURIComponent(ref)}/missing-issues`, {
        method: "POST",
        body: JSON.stringify({ issueNumberText }),
      }),
    onSuccess: () => {
      setMissingNumber("");
      void queryClient.invalidateQueries({
        queryKey: ["account", "comics", "missing-issues", ref],
      });
    },
  });
  const removeGapMutation = useMutation({
    mutationFn: (id: string) =>
      api(`/comics/series/${encodeURIComponent(ref)}/missing-issues/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () =>
      void queryClient.invalidateQueries({
        queryKey: ["account", "comics", "missing-issues", ref],
      }),
  });

  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />;
  const { series, comics, page: pageInfo, readingSummary } = query.data.data;
  return (
    <section className={styles.page}>
      <Link className={styles.backLink} to="/comics/series">
        {t("backToLibrary")}
      </Link>
      <header className={styles.seriesHeader}>
        <div>
          <h1>{series.title}</h1>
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
          <p>
            {t("seriesReadingSummary", {
              completed: readingSummary.completedPublications,
              total: readingSummary.totalPublications,
              status: readingSummary.complete
                ? t("seriesComplete")
                : t("seriesInProgress"),
            })}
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
      <h2 className={styles.sectionHeading}>{t("issuesAndChapters")}</h2>
      {followMutation.isError ? (
        <ErrorState message={t("followError")} />
      ) : null}
      {comics.length ? (
        <>
          {(() => {
            const isCollection = (c: (typeof comics)[number]) =>
              ["trade_paperback", "hardcover", "omnibus"].includes(
                c.publicationKind,
              );
            const issues = comics.filter((c) => !isCollection(c));
            const collections = comics.filter(isCollection);
            return (
              <>
                <div className={styles.grid}>
                  {(issues.length ? issues : comics).map((comic) => (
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
                {collections.length > 0 && issues.length > 0 && (
                  <>
                    <h2 className={styles.sectionHeading}>
                      {t("collectedEditions")}
                    </h2>
                    <div className={styles.grid}>
                      {collections.map((comic) => (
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
                          <span className={styles.cardTitle}>
                            {comic.title}
                          </span>
                          {comic.issueNumberText ? (
                            <span className={styles.cardMeta}>
                              Vol. {comic.issueNumberText}
                            </span>
                          ) : null}
                        </Link>
                      ))}
                    </div>
                  </>
                )}
              </>
            );
          })()}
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
      ) : (
        <EmptyState
          ns="comics"
          titleKey="noIssues"
          detailKey="noIssuesDetail"
        />
      )}
      <section aria-labelledby="confirmed-gaps-heading">
        <h2 id="confirmed-gaps-heading" className={styles.sectionHeading}>
          {t("confirmedMissingIssues")}
        </h2>
        {canWrite ? (
          <form
            className={styles.gapForm}
            onSubmit={(event) => {
              event.preventDefault();
              if (missingNumber.trim())
                gapMutation.mutate(missingNumber.trim());
            }}
          >
            <label htmlFor="comic-missing-number">{t("issueNumber")}</label>
            <Input
              id="comic-missing-number"
              value={missingNumber}
              onChange={(event) => setMissingNumber(event.currentTarget.value)}
              maxLength={100}
            />
            <Button
              type="submit"
              isDisabled={!missingNumber.trim() || gapMutation.isPending}
            >
              {t("addConfirmedMissingIssue")}
            </Button>
          </form>
        ) : null}
        {gapsQuery.isError ||
        gapMutation.isError ||
        removeGapMutation.isError ? (
          <ErrorState message={t("missingIssuesError")} />
        ) : null}
        {gapsQuery.data?.data.map((gap) => (
          <div className={styles.gapRow} key={gap.id}>
            <span>
              #{gap.issueNumberText} · {t("confirmedPublication")}
              {gap.comic ? ` · ${gap.comic.title}` : ""}
              {gap.ownershipGap === true
                ? ` · ${t("personalOwnershipGap")}`
                : gap.ownershipGap === false
                  ? ` · ${t("ownedPublication")}`
                  : ""}
            </span>
            {canWrite ? (
              <Button
                variant="subtle"
                isDisabled={removeGapMutation.isPending}
                onPress={() => removeGapMutation.mutate(gap.id)}
              >
                {t("remove")}
              </Button>
            ) : null}
          </div>
        ))}
      </section>
      <section
        className={styles.physicalSection}
        aria-labelledby="inferred-gaps-heading"
      >
        <h2 id="inferred-gaps-heading" className={styles.sectionHeading}>
          {t("inferredNumberingGaps")}
        </h2>
        <p>{t("inferredGapDisclaimer")}</p>
        {inferredGapsQuery.isError ? (
          <ErrorState message={t("inferredGapsError")} />
        ) : null}
        {inferredGapsQuery.data?.data.length ? (
          <p>
            {inferredGapsQuery.data.data
              .map((gap) => `#${gap.issueNumber}`)
              .join(", ")}
          </p>
        ) : (
          <p>{t("noInferredGaps")}</p>
        )}
      </section>
      <details className={styles.physicalSection}>
        <summary>{t("manageReleaseFeeds")}</summary>
        <SeriesFeeds key={series.id} seriesId={series.id} />
      </details>
    </section>
  );
}
