import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicDetail } from "@shared/comics";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { queryKeys } from "../../../query/query-keys";
import { BookCover } from "../../../components/books/BookCover";
import { AddToShelfMenu } from "../../../components/books/AddToShelfMenu";
import { NavBackLink } from "../../../components/icons/NavLinks";
import { Icon } from "../../../components/icons/Icon";
import { UiBookIcon, UiDownloadIcon } from "../../../components/icons/ui-icons";
import { Button } from "../../../components/primitives";
import { SubjectRatingControl } from "../../../components/ratings/SubjectRatingControl";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "../../../components/states";
import {
  Badge,
  CompactMenuItem,
  OverflowMenu,
  StatusIndicator,
  Tag,
} from "../../../components/ui";
import { WorkDetailSection } from "../../../components/work-detail/WorkDetailSection";
import { WorkDetailTabNav } from "../../../components/work-detail/WorkDetailTabNav";
import { WorkIdentity } from "../../../components/work-detail/WorkIdentity";
import workStyles from "../../../components/work-detail/work-detail.module.css";
import { ComicArchivePanel } from "./ComicArchivePanel";
import { ComicCollectionEntries } from "./ComicCollectionEntries";
import { ComicDiscovery, ComicEvidence } from "./ComicDiscovery";
import { ComicEditions } from "./ComicEditions";
import { ComicFavoriteButton } from "./ComicFavoriteButton";
import { ComicOrdersPanel } from "./ComicOrdersPanel";
import { ComicPhysicalCopies } from "./ComicPhysicalCopies";
import { ComicWishlistButton } from "./ComicWishlistButton";
import styles from "./comics.module.css";

interface ComicBookmarkRow {
  id: string;
  label: string | null;
  createdAt: string;
  locator: { pageIndex?: number; position?: number };
}

interface ComicAnnotationRow {
  id: string;
  note: string | null;
  highlightText: string | null;
  createdAt: string;
  locator: { pageIndex?: number; position?: number };
}

function ComicJournalTab({ comic }: { comic: ComicDetail }) {
  const { t } = useTranslation("comics");
  const bookmarksQuery = useQuery({
    queryKey: ["account", "comics", comic.id, "bookmarks"],
    queryFn: ({ signal }) =>
      api<{ data: ComicBookmarkRow[] }>(
        `/comics/${encodeURIComponent(comic.id)}/bookmarks`,
        { signal },
      ),
  });
  const annotationsQuery = useQuery({
    queryKey: ["account", "comics", comic.id, "annotations"],
    queryFn: ({ signal }) =>
      api<{ data: ComicAnnotationRow[] }>(
        `/comics/${encodeURIComponent(comic.id)}/annotations`,
        { signal },
      ),
  });

  if (bookmarksQuery.isPending || annotationsQuery.isPending) {
    return <LoadingState />;
  }
  const bookmarks = bookmarksQuery.data?.data ?? [];
  const annotations = annotationsQuery.data?.data ?? [];

  if (bookmarks.length === 0 && annotations.length === 0) {
    return (
      <WorkDetailSection label={t("tabJournal", { defaultValue: "Journal" })}>
        <EmptyState
          ns="comics"
          titleKey="noJournalTitle"
          detailKey="noJournalDetail"
        />
      </WorkDetailSection>
    );
  }

  return (
    <>
      {bookmarks.length > 0 && (
        <WorkDetailSection
          label={t("bookmarksHeading", { defaultValue: "Bookmarks" })}
        >
          <ul className={styles.representationList}>
            {bookmarks.map((bm) => (
              <li key={bm.id}>
                <Link
                  to={`/read/comic/${encodeURIComponent(comic.slug)}?locator=${encodeURIComponent(JSON.stringify(bm.locator))}`}
                >
                  {bm.label ||
                    t("pagePosition", {
                      page:
                        bm.locator.position ?? (bm.locator.pageIndex ?? 0) + 1,
                      total: "—",
                    })}
                </Link>
              </li>
            ))}
          </ul>
        </WorkDetailSection>
      )}
      {annotations.length > 0 && (
        <WorkDetailSection
          label={t("notesHeading", { defaultValue: "Notes" })}
          rule={bookmarks.length > 0}
        >
          <ul className={styles.representationList}>
            {annotations.map((ann) => (
              <li key={ann.id}>
                <Link
                  to={`/read/comic/${encodeURIComponent(comic.slug)}?locator=${encodeURIComponent(JSON.stringify(ann.locator))}`}
                >
                  {ann.note || ann.highlightText || "Note"}
                </Link>
              </li>
            ))}
          </ul>
        </WorkDetailSection>
      )}
    </>
  );
}

export function ComicDetailPage() {
  const { ref = "" } = useParams();
  const location = useLocation();
  const { t } = useTranslation("comics");
  const navigate = useNavigate();
  const canStream = usePermission(PERMISSIONS.FILES_STREAM);
  const canProcess = usePermission(PERMISSIONS.INGEST_WRITE);
  const canDownload = usePermission(PERMISSIONS.DOWNLOADS_MANAGE);
  const canWriteComics = usePermission(PERMISSIONS.COMICS_WRITE);
  const canManageShelves = usePermission(PERMISSIONS.SHELVES_WRITE);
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

  const basePath = `/comics/${encodeURIComponent(ref)}`;
  const suffix = location.pathname.slice(basePath.length).replace(/^\/+/, "");
  const activeTab =
    suffix === "editions" ||
    suffix === "metadata" ||
    suffix === "journal" ||
    suffix === "history" ||
    suffix === "review"
      ? suffix
      : "overview";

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

  const readableRep = comic.representations.find(
    (rep) =>
      rep.status === "active" &&
      rep.fileCount > 0 &&
      ["cbz", "cbr", "cb7", "pdf"].includes(rep.format.toLowerCase()),
  );
  const distinctFormats = Array.from(
    new Set(comic.representations.map((r) => r.format.toUpperCase())),
  );

  const tabs = [
    {
      to: basePath,
      label: t("tabOverview", { defaultValue: "Overview" }),
      end: true,
    },
    {
      to: `${basePath}/editions`,
      label: t("tabFilesEditions", { defaultValue: "Files & Editions" }),
    },
    {
      to: `${basePath}/metadata`,
      label: t("tabMetadata", { defaultValue: "Metadata" }),
    },
    {
      to: `${basePath}/journal`,
      label: t("tabJournal", { defaultValue: "Journal" }),
    },
    {
      to: `${basePath}/history`,
      label: t("tabHistory", { defaultValue: "History" }),
    },
    {
      to: `${basePath}/review`,
      label: t("tabReview", { defaultValue: "Rate & Review" }),
    },
  ];

  const firstExternal = comic.externalSources[0];

  return (
    <article className={workStyles.detailWorkspace}>
      <NavBackLink to="/comics/library">{t("backToLibrary")}</NavBackLink>

      <WorkIdentity
        artwork={
          <div className={workStyles.heroCoverColumn}>
            <div className={workStyles.heroCoverFrame}>
              <BookCover
                coverFileId={comic.coverFileId}
                coverUrl={coverUrl}
                title={comic.title}
              />
              {comic.issueNumberText && (
                <span className={workStyles.heroSeriesBadge}>
                  #{comic.issueNumberText}
                </span>
              )}
            </div>
            {correctedCover ? (
              <span className={styles.cardMeta}>
                {t("selectedCover", {
                  format: correctedCover.format,
                  page: (correctedCover.manualCoverPageIndex ?? 0) + 1,
                })}
              </span>
            ) : null}
          </div>
        }
      >
        {comic.series && (
          <Link
            className={workStyles.heroSeriesLink}
            to={`/comics/series/${encodeURIComponent(comic.series.slug)}`}
          >
            {comic.series.title}
            {comic.issueNumberText ? ` · #${comic.issueNumberText}` : ""}
          </Link>
        )}

        <h1 className={workStyles.heroTitle}>{comic.title}</h1>

        {comic.creators.length > 0 && (
          <p className={workStyles.heroByline}>
            {comic.creators.map((creator, idx) => (
              <span key={`${creator.peopleId}:${creator.role}`}>
                {idx > 0 ? " · " : ""}
                <Link to={`/people/${encodeURIComponent(creator.slug)}`}>
                  {creator.name}
                </Link>{" "}
                <span className={styles.cardMeta}>({creator.role})</span>
              </span>
            ))}
          </p>
        )}

        <div className={workStyles.heroBadgesRow}>
          {distinctFormats.map((fmt) => (
            <Badge key={fmt} role="accent" variant="soft">
              {fmt}
            </Badge>
          ))}
          {comic.readingState?.physical && (
            <Tag role="success" variant="soft">
              {distinctFormats.length > 0 || firstExternal
                ? t("physicalOwned")
                : t("physicalOnly")}
            </Tag>
          )}
          {comic.readingState?.direct ? (
            <Tag role="success" variant="solid">
              {t("readDirectly")}
            </Tag>
          ) : comic.readingState?.derived ? (
            <Tag role="accent" variant="soft">
              {t("readThroughCollection")}
            </Tag>
          ) : comic.readingState?.partial ? (
            <StatusIndicator
              label={t("partiallyCovered")}
              role="warning"
              variant="dot"
            />
          ) : (
            <StatusIndicator label={t("unread")} role="neutral" variant="dot" />
          )}
        </div>

        <SubjectRatingControl
          subjectType="comic"
          subjectId={comic.id}
          moduleId="comics"
        />

        <div className={workStyles.heroActionBar}>
          {readableRep ? (
            <Button
              variant="primary"
              type="button"
              onPress={() =>
                navigate(
                  `/read/comic/${comic.slug}?representation=${encodeURIComponent(readableRep.id)}`,
                )
              }
            >
              <Icon icon={UiBookIcon} size="sm" />
              <span>{t("readComic")}</span>
            </Button>
          ) : firstExternal ? (
            <a
              href={firstExternal.url}
              target="_blank"
              rel="noreferrer noopener"
              className={workStyles.primaryActionLink ?? undefined}
            >
              <Button variant="primary" type="button">
                <span>
                  {t("readExternally", { defaultValue: "Read at source" })}
                </span>
              </Button>
            </a>
          ) : null}

          <ComicFavoriteButton comicId={comic.id} canEdit={canWriteComics} />

          {canManageShelves && (
            <AddToShelfMenu
              bookId={comic.id}
              subjectType="comic"
              scope="comics"
              onAdded={() => void query.refetch()}
            />
          )}

          <ComicWishlistButton comicId={comic.id} />

          <OverflowMenu label={t("moreActions", { defaultValue: "More" })}>
            <CompactMenuItem onClick={() => navigate(`${basePath}/editions`)}>
              {t("tabFilesEditions", { defaultValue: "Files & Editions" })}
            </CompactMenuItem>
            <CompactMenuItem onClick={() => navigate(`${basePath}/metadata`)}>
              {t("tabMetadata", { defaultValue: "Metadata" })}
            </CompactMenuItem>
            {comic.hasComicInfo && (
              <CompactMenuItem
                onClick={() => {
                  window.location.assign(
                    `/api/v1/comics/${encodeURIComponent(comic.id)}/comicinfo.xml`,
                  );
                }}
              >
                <Icon icon={UiDownloadIcon} size="sm" /> {t("exportComicInfo")}
              </CompactMenuItem>
            )}
          </OverflowMenu>
        </div>
      </WorkIdentity>

      <WorkDetailTabNav
        tabs={tabs}
        aria-label={t("comicDetailTabs", { defaultValue: "Comic sections" })}
      />

      {activeTab === "overview" && (
        <>
          {comic.description && (
            <WorkDetailSection
              label={t("aboutHeading", { defaultValue: "About" })}
            >
              <p className={workStyles.prose}>{comic.description}</p>
            </WorkDetailSection>
          )}

          <WorkDetailSection
            label={t("detailsHeading", { defaultValue: "Publication details" })}
            rule={Boolean(comic.description)}
          >
            <dl className={workStyles.metadataPrimary}>
              {comic.series && (
                <>
                  <dt>{t("series")}</dt>
                  <dd>
                    <Link
                      to={`/comics/series/${encodeURIComponent(comic.series.slug)}`}
                    >
                      {comic.series.title}
                    </Link>
                  </dd>
                </>
              )}
              {comic.issueNumberText && (
                <>
                  <dt>{t("publicationNumber")}</dt>
                  <dd>#{comic.issueNumberText}</dd>
                </>
              )}
              {comic.publisher && (
                <>
                  <dt>{t("publisher")}</dt>
                  <dd>{comic.publisher}</dd>
                </>
              )}
              {comic.imprint && (
                <>
                  <dt>{t("edit_imprint", { defaultValue: "Imprint" })}</dt>
                  <dd>{comic.imprint}</dd>
                </>
              )}
              {comic.language && (
                <>
                  <dt>{t("edit_language", { defaultValue: "Language" })}</dt>
                  <dd>{comic.language}</dd>
                </>
              )}
              <dt>{t("readingDirection", { defaultValue: "Direction" })}</dt>
              <dd>
                {comic.readingDirection === "rtl"
                  ? t("directionRtl")
                  : comic.readingDirection === "ltr"
                    ? t("directionLtr")
                    : t("directionInherit")}
              </dd>
            </dl>
          </WorkDetailSection>

          {comic.isCollectedEdition && (
            <WorkDetailSection
              label={t("collectedEditions", {
                defaultValue: "Collected editions",
              })}
              rule
            >
              <ComicCollectionEntries comicRef={comic.id} />
            </WorkDetailSection>
          )}

          <WorkDetailSection
            label={t("ordersHeading", { defaultValue: "Reading orders" })}
            rule
          >
            <ComicOrdersPanel
              comicId={comic.id}
              comicSlug={comic.slug}
              canRead={Boolean(readableRep)}
            />
          </WorkDetailSection>

          {comic.externalSources.length > 0 && (
            <WorkDetailSection label={t("externalSources")} rule>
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
                        ? ` / ${source.translationGroup}`
                        : ""}
                      {source.language ? ` · ${source.language}` : ""}
                    </a>
                  </li>
                ))}
              </ul>
            </WorkDetailSection>
          )}
        </>
      )}

      {activeTab === "editions" && (
        <>
          <WorkDetailSection label={t("representations")}>
            {comic.representations.length > 0 ? (
              comic.representations.map((representation) => (
                <div key={representation.id} className={workStyles.repCard}>
                  <div className={workStyles.repCardHeader}>
                    <span className={workStyles.repCardTitle}>
                      {representation.format.toUpperCase()}
                      {representation.pageCount != null
                        ? ` · ${t("pages", { count: representation.pageCount })}`
                        : ""}
                    </span>
                    <div className={workStyles.repCardActions}>
                      {representation.status === "active" &&
                        representation.fileCount > 0 &&
                        ["cbz", "cbr", "cb7", "pdf"].includes(
                          representation.format.toLowerCase(),
                        ) && (
                          <Button
                            size="sm"
                            variant="primary"
                            onPress={() =>
                              navigate(
                                `/read/comic/${comic.slug}?representation=${encodeURIComponent(representation.id)}`,
                              )
                            }
                          >
                            {t("readComic")}
                          </Button>
                        )}
                      {canDownload &&
                        representation.fileCount > 0 &&
                        representation.status === "active" && (
                          <Button
                            size="sm"
                            variant="subtle"
                            onPress={() => {
                              void api(
                                `/comics/${encodeURIComponent(comic.id)}/representations/${encodeURIComponent(representation.id)}/download`,
                                { method: "POST" },
                              )
                                .then(() =>
                                  setDownloadMessage(t("downloadQueued")),
                                )
                                .catch(() =>
                                  setDownloadMessage(t("downloadError")),
                                );
                            }}
                          >
                            {t("downloadOriginal", {
                              format: representation.format.toUpperCase(),
                            })}
                          </Button>
                        )}
                    </div>
                  </div>
                  {canStream &&
                    representation.status === "active" &&
                    representation.fileCount > 0 &&
                    ["cbz", "cbr", "cb7"].includes(
                      representation.format.toLowerCase(),
                    ) && (
                      <ComicArchivePanel
                        comicId={comic.id}
                        representationId={representation.id}
                        format={representation.format}
                        canEdit={canWriteComics && canProcess}
                      />
                    )}
                </div>
              ))
            ) : (
              <p className={styles.cardMeta}>{t("noComicsDetail")}</p>
            )}
            {downloadMessage && <p role="status">{downloadMessage}</p>}
          </WorkDetailSection>

          <WorkDetailSection rule>
            <ComicEditions comicRef={comic.id} />
          </WorkDetailSection>

          <WorkDetailSection rule>
            <ComicPhysicalCopies comicRef={comic.id} />
          </WorkDetailSection>
        </>
      )}

      {activeTab === "metadata" && (
        <>
          <WorkDetailSection
            label={t("metadataFrom", { defaultValue: "Metadata & providers" })}
          >
            <ComicEvidence key={comic.id} comic={comic} />
          </WorkDetailSection>
          <WorkDetailSection
            label={t("identify", { defaultValue: "Identify with a provider" })}
            rule
          >
            <ComicDiscovery comic={comic} />
          </WorkDetailSection>
        </>
      )}

      {activeTab === "journal" && <ComicJournalTab comic={comic} />}

      {activeTab === "history" && (
        <WorkDetailSection
          label={t("tabHistory", { defaultValue: "Reading history" })}
        >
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
          ) : (
            <EmptyState
              ns="comics"
              titleKey="unread"
              detailKey="noJournalDetail"
            />
          )}
        </WorkDetailSection>
      )}

      {activeTab === "review" && (
        <WorkDetailSection
          label={t("tabReview", { defaultValue: "Rate & Review" })}
        >
          <SubjectRatingControl
            subjectType="comic"
            subjectId={comic.id}
            moduleId="comics"
          />
        </WorkDetailSection>
      )}
    </article>
  );
}
