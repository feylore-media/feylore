import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicCollectionEntry } from "@shared/comics";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { Button, Input } from "../../../components/primitives";
import { ErrorState } from "../../../components/states";
import styles from "./comics.module.css";

export function ComicCollectionEntries({ comicRef }: { comicRef: string }) {
  const { t } = useTranslation("comics");
  const canWrite = usePermission(PERMISSIONS.COMICS_WRITE);
  const client = useQueryClient();
  const [seriesTitle, setSeriesTitle] = useState("");
  const [issueNumberText, setIssueNumberText] = useState("");
  const queryKey = ["account", "comics", "collection-entries", comicRef];
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) =>
      api<{ data: ComicCollectionEntry[] }>(
        `/comics/${encodeURIComponent(comicRef)}/collection-entries`,
        { signal },
      ),
  });
  const add = useMutation({
    mutationFn: () =>
      api(`/comics/${encodeURIComponent(comicRef)}/collection-entries`, {
        method: "POST",
        body: JSON.stringify({ seriesTitle, issueNumberText }),
      }),
    onSuccess: () => {
      setSeriesTitle("");
      setIssueNumberText("");
      void client.invalidateQueries({ queryKey });
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`/comics/${encodeURIComponent(comicRef)}/collection-entries/${id}`, {
        method: "DELETE",
      }),
    onSuccess: () => void client.invalidateQueries({ queryKey }),
  });
  return (
    <section
      className={styles.physicalSection}
      aria-labelledby="comic-collection-contents"
    >
      <h2 id="comic-collection-contents">{t("collects")}</h2>
      {query.isError || add.isError || remove.isError ? (
        <ErrorState message={t("collectionEntriesError")} />
      ) : null}
      {canWrite ? (
        <form
          className={styles.gapForm}
          onSubmit={(event) => {
            event.preventDefault();
            add.mutate();
          }}
        >
          <label htmlFor="collected-series-title">{t("seriesTitle")}</label>
          <Input
            id="collected-series-title"
            value={seriesTitle}
            onChange={(event) => setSeriesTitle(event.currentTarget.value)}
            maxLength={500}
            required
          />
          <label htmlFor="collected-issue-number">{t("issueNumber")}</label>
          <Input
            id="collected-issue-number"
            value={issueNumberText}
            onChange={(event) => setIssueNumberText(event.currentTarget.value)}
            maxLength={100}
            required
          />
          <Button type="submit" isDisabled={add.isPending}>
            {t("addCollectedReference")}
          </Button>
        </form>
      ) : null}
      {query.data?.data.map((entry) => (
        <div className={styles.gapRow} key={entry.id}>
          {entry.comic ? (
            <Link to={`/comics/${entry.comic.slug}`}>{entry.comic.title}</Link>
          ) : (
            <span>
              {entry.collectedComicId
                ? t("collectedPublicationUnavailable")
                : `${entry.seriesTitle} #${entry.issueNumberText}`}
            </span>
          )}
          <span>
            {t(`coverage.${entry.readingCoverage}`)}
            {entry.coverageSource === "collected-edition"
              ? t("coverage.collectedSource")
              : ""}
          </span>
          {canWrite ? (
            <Button
              variant="subtle"
              isDisabled={remove.isPending}
              onPress={() => remove.mutate(entry.id)}
            >
              {t("remove")}
            </Button>
          ) : null}
        </div>
      ))}
      {query.data?.data.length === 0 ? <p>{t("noCollectedContents")}</p> : null}
    </section>
  );
}
