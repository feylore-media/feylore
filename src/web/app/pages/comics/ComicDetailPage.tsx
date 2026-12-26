import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import type { ComicDetail } from "@shared/comics";
import { api } from "../../api";
import { BookCover } from "../../../components/books/BookCover";
import { ErrorState, LoadingState } from "../../../components/states";
import { Button } from "../../../components/primitives";
import { queryKeys } from "../../../query/query-keys";
import styles from "./comics.module.css";
import { ComicPhysicalCopies } from "./ComicPhysicalCopies";
import { ComicCollectionEntries } from "./ComicCollectionEntries";

export function ComicDetailPage() {
  const { ref = "" } = useParams();
  const { t } = useTranslation("comics");
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: queryKeys.comics.detail(ref),
    queryFn: ({ signal }) =>
      api<{ data: ComicDetail }>(`/comics/${encodeURIComponent(ref)}`, { signal }),
    enabled: !!ref,
  });
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />;
  const comic = query.data.data;
  return (
    <article className={styles.page}>
      <Link className={styles.backLink} to="/comics/library">{t("backToLibrary")}</Link>
      <div className={styles.detail}>
        <BookCover coverFileId={comic.coverFileId} title={comic.title} />
        <div className={styles.detailBody}>
          <h1>{comic.title}</h1>
          {comic.representations.find((rep) => rep.status === "active" && rep.fileCount > 0 && ["cbz", "cbr", "cb7", "pdf"].includes(rep.format.toLowerCase())) ? (
            <Button
              onPress={() => {
                const representation = comic.representations.find((rep) => rep.status === "active" && rep.fileCount > 0 && ["cbz", "cbr", "cb7", "pdf"].includes(rep.format.toLowerCase()));
                if (representation) navigate(`/read/comic/${comic.slug}?representation=${encodeURIComponent(representation.id)}`);
              }}
            >
              {t("readComic")}
            </Button>
          ) : null}
          {comic.series ? (
            <p>{t("series")}: {comic.series.title}{comic.issueNumberText ? ` #${comic.issueNumberText}` : ""}</p>
          ) : null}
          {comic.description ? <p>{comic.description}</p> : null}
          {comic.externalSources.length ? (
            <>
              <h2>{t("externalSources")}</h2>
              <ul className={styles.representationList}>
                {comic.externalSources.map((source) => (
                  <li key={source.id}>
                    <a href={source.url} target="_blank" rel="noreferrer noopener">
                      {source.provider}{source.language ? ` · ${source.language}` : ""}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <h2>{t("representations")}</h2>
          {comic.representations.length ? (
            <ul className={styles.representationList}>
              {comic.representations.map((representation) => (
                <li key={representation.id}>
                  <span>{representation.format.toUpperCase()}</span>
                  {representation.pageCount != null ? (
                    <span>{t("pages", { count: representation.pageCount })}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : <p>{t("noComicsDetail")}</p>}
          <ComicPhysicalCopies comicRef={comic.id} />
          {comic.isCollectedEdition ? <ComicCollectionEntries comicRef={comic.id} /> : null}
        </div>
      </div>
    </article>
  );
}
