import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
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
import { ComicEditions } from "./ComicEditions";
import { ComicCollectionEntries } from "./ComicCollectionEntries";
import { ComicWishlistButton } from "./ComicWishlistButton";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { ComicArchivePanel } from "./ComicArchivePanel";
import { ComicOrdersPanel } from "./ComicOrdersPanel";
import { ComicFavoriteButton } from "./ComicFavoriteButton";

import { ComicEvidence } from "./ComicDiscovery";
export function ComicDetailPage() {
  const { ref = "" } = useParams();
  const { t } = useTranslation("comics");
  const navigate = useNavigate();
  const canStream = usePermission(PERMISSIONS.FILES_STREAM);
  const canProcess = usePermission(PERMISSIONS.INGEST_WRITE);
  const canDownload = usePermission(PERMISSIONS.DOWNLOADS_MANAGE);
  const canWriteComics = usePermission(PERMISSIONS.COMICS_WRITE);
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null);
  const query = useQuery({
    queryKey: queryKeys.comics.detail(ref),
    queryFn: ({ signal }) =>
      api<{ data: ComicDetail }>(`/comics/${encodeURIComponent(ref)}`, {
        signal,
      }),
    enabled: !!ref,
  });
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />;
  const comic = query.data.data;
  const correctedCover = comic.representations.find(
    (rep) =>
      rep.manualCoverPageIndex != null &&
      rep.status === "active" &&
      rep.fileCount > 0 &&
      ["cbz", "cbr", "cb7"].includes(rep.format.toLowerCase()),
  );
  const coverUrl =
    canStream && comic.correctedCoverId
      ? `/api/v1/comics/${encodeURIComponent(comic.id)}/representations/${encodeURIComponent(comic.correctedCoverId)}/cover`
      : undefined;
  return (
    <article className={styles.page}>
      <Link className={styles.backLink} to="/comics/library">
        {t("backToLibrary")}
      </Link>
      <div className={styles.detail}>
        <div>
          <BookCover
            coverFileId={comic.coverFileId}
            coverUrl={coverUrl}
            title={comic.title}
          />
          {correctedCover ? (
            <p>
              {t("selectedCover", {
                format: correctedCover.format,
                page: (correctedCover.manualCoverPageIndex ?? 0) + 1,
              })}
            </p>
          ) : comic.coverFileId ? (
            <p>{t("libraryCover")}</p>
          ) : null}
        </div>
        <div className={styles.detailBody}>
          <h1>{comic.title}</h1>
          {comic.readingState ? (
            <p className={styles.coverageStatus}>
              {comic.readingState.direct
                ? t("readDirectly")
                : comic.readingState.derived
                  ? t("readThroughCollection")
                  : comic.readingState.partial
                    ? t("partiallyCovered")
                    : t("unread")}
              {!comic.readingState.digital
                ? ` · ${comic.readingState.physical ? t("physicalOnly") : comic.readingState.external ? t("externalOnly") : t("unavailableDigitally")}`
                : null}
              {comic.readingState.derived && comic.readingState.sourceId ? (
                <>
                  {" · "}
                  <Link
                    to={`/comics/${encodeURIComponent(comic.readingState.sourceId)}`}
                  >
                    {t("viewCollectedEdition")}
                  </Link>
                </>
              ) : null}
            </p>
          ) : null}
          {comic.representations.find(
            (rep) =>
              rep.status === "active" &&
              rep.fileCount > 0 &&
              ["cbz", "cbr", "cb7", "pdf"].includes(rep.format.toLowerCase()),
          ) ? (
            <Button
              onPress={() => {
                const representation = comic.representations.find(
                  (rep) =>
                    rep.status === "active" &&
                    rep.fileCount > 0 &&
                    ["cbz", "cbr", "cb7", "pdf"].includes(
                      rep.format.toLowerCase(),
                    ),
                );
                if (representation)
                  navigate(
                    `/read/comic/${comic.slug}?representation=${encodeURIComponent(representation.id)}`,
                  );
              }}
            >
              {t("readComic")}
            </Button>
          ) : null}
          {comic.series ? (
            <p>
              {t("series")}: {comic.series.title}
              {comic.issueNumberText ? ` #${comic.issueNumberText}` : ""}
            </p>
          ) : null}
          {comic.creators.length > 0 ? (
            <section aria-labelledby="comic-creators-heading">
              <h2 id="comic-creators-heading">{t("creators")}</h2>
              <ul className={styles.representationList}>
                {comic.creators.map((creator) => (
                  <li key={`${creator.peopleId}:${creator.role}`}>
                    <Link to={`/people/${encodeURIComponent(creator.slug)}`}>
                      {creator.name}
                    </Link>
                    <span> · {creator.role}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {comic.description ? <p>{comic.description}</p> : null}
          {comic.hasComicInfo ? (
            <a
              className={styles.backLink}
              href={`/api/v1/comics/${encodeURIComponent(comic.id)}/comicinfo.xml`}
              download={`${comic.slug}-ComicInfo.xml`}
            >
              {t("exportComicInfo")}
            </a>
          ) : null}
          {comic.externalSources.length ? (
            <>
              <h2>{t("externalSources")}</h2>
              <ul className={styles.representationList}>
                {comic.externalSources.map((source) => (
                  <li key={source.id}>
                    <a
                      href={source.url}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      {source.provider === "mangadex_chapter"
                        ? "MangaDex"
                        : source.provider}
                      {source.translationGroup
                        ? " / " + source.translationGroup
                        : ""}
                      {source.language ? ` · ${source.language}` : ""}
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
                    <span>
                      {t("pages", { count: representation.pageCount })}
                    </span>
                  ) : null}
                  {canDownload &&
                  representation.fileCount > 0 &&
                  representation.status === "active" ? (
                    <Button
                      variant="subtle"
                      onPress={() => {
                        void api(
                          `/comics/${encodeURIComponent(comic.id)}/representations/${encodeURIComponent(representation.id)}/download`,
                          { method: "POST" },
                        )
                          .then(() => setDownloadMessage(t("downloadQueued")))
                          .catch(() => setDownloadMessage(t("downloadError")));
                      }}
                    >
                      {t("downloadOriginal", {
                        format: representation.format.toUpperCase(),
                      })}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p>{t("noComicsDetail")}</p>
          )}
          {canStream &&
            comic.representations
              .filter(
                (rep) =>
                  rep.status === "active" &&
                  rep.fileCount > 0 &&
                  ["cbz", "cbr", "cb7"].includes(rep.format.toLowerCase()),
              )
              .map((rep) => (
                <ComicArchivePanel
                  key={rep.id}
                  comicId={comic.id}
                  representationId={rep.id}
                  format={rep.format}
                  canEdit={canWriteComics && canProcess}
                />
              ))}
          {downloadMessage ? <p role="status">{downloadMessage}</p> : null}
          <ComicEvidence key={comic.id} comic={comic} />
          <ComicEditions comicRef={comic.id} />
          <ComicPhysicalCopies comicRef={comic.id} />
          <ComicOrdersPanel
            comicId={comic.id}
            comicSlug={comic.slug}
            canRead={comic.representations.some(
              (representation) =>
                representation.fileCount > 0 &&
                representation.status === "active" &&
                ["cbz", "cbr", "cb7", "pdf"].includes(
                  representation.format.toLowerCase(),
                ),
            )}
          />
          <ComicFavoriteButton comicId={comic.id} canEdit={canWriteComics} />
          <ComicWishlistButton comicId={comic.id} />
          {comic.isCollectedEdition ? (
            <ComicCollectionEntries comicRef={comic.id} />
          ) : null}
        </div>
      </div>
    </article>
  );
}
