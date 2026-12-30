import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicDetail } from "@shared/comics";
import { PERMISSIONS } from "@shared/permissions";
import { tagQuery } from "@shared/tag-query";
import type { PlannedItemPublic } from "@shared/video-domain";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { useAccountApi } from "../../useAccountApi";
import { queryKeys } from "../../../query/query-keys";
import { BookCover } from "../../../components/books/BookCover";
import { AddToShelfMenu } from "../../../components/shelves/AddToShelfMenu";
import { NavBackLink } from "../../../components/icons/NavLinks";
import { Icon } from "../../../components/icons/Icon";
import { UiBookIcon, UiDownloadIcon } from "../../../components/icons/ui-icons";
import { Button, Input } from "../../../components/primitives";
import { SubjectRatingControl } from "../../../components/ratings/SubjectRatingControl";
import { ErrorState, LoadingState } from "../../../components/states";
import {
  Badge,
  CompactMenuDivider,
  CompactMenuItem,
  OverflowMenu,
  StatusIndicator,
  Tag,
} from "../../../components/ui";
import { WorkDetailSection } from "../../../components/work-detail/WorkDetailSection";
import { RelatedMediaSection } from "../../../components/work-detail/RelatedMediaSection";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import { WorkDetailTabNav } from "../../../components/work-detail/WorkDetailTabNav";
import { WorkIdentity } from "../../../components/work-detail/WorkIdentity";
import workStyles from "../../../components/work-detail/work-detail.module.css";
import { ComicArchivePanel } from "./ComicArchivePanel";
import { ComicCollectionEntries } from "./ComicCollectionEntries";
import { ComicDiscovery, ComicEvidence } from "./ComicDiscovery";
import { ComicEditions } from "./ComicEditions";
import { ComicFavoriteButton } from "./ComicFavoriteButton";
import { ComicHistoryTab } from "./ComicHistoryTab";
import { ComicJournalTab } from "./ComicJournalTab";
import { ComicOrdersPanel } from "./ComicOrdersPanel";
import { ComicPhysicalCopies } from "./ComicPhysicalCopies";
import styles from "./comics.module.css";

function localizeLanguage(code: string, uiLang: string): string {
  try {
    const dn = new Intl.DisplayNames([uiLang || "en"], { type: "language" });
    return dn.of(code) ?? code;
  } catch {
    return code;
  }
}

export function ComicDetailPage() {
  const { ref = "" } = useParams();
  const location = useLocation();
  const { t, i18n } = useTranslation("comics");
  const navigate = useNavigate();
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const canStream = usePermission(PERMISSIONS.FILES_STREAM);
  const canProcess = usePermission(PERMISSIONS.INGEST_WRITE);
  const canDownload = usePermission(PERMISSIONS.DOWNLOADS_MANAGE);
  const canWriteComics = usePermission(PERMISSIONS.COMICS_WRITE);
  const canReadComics = usePermission(PERMISSIONS.COMICS_READ);
  const canManageShelves = usePermission(PERMISSIONS.SHELVES_WRITE);
  const canEditPersonalTags =
    usePermission(PERMISSIONS.FILES_READ) || canReadComics;
  const [downloadMessage, setDownloadMessage] = useState<string | null>(null);
  const [personalTags, setPersonalTags] = useState<string[]>([]);
  const [catalogTags, setCatalogTags] = useState<string[]>([]);
  const [editingTags, setEditingTags] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [tagSaving, setTagSaving] = useState(false);

  const query = useQuery({
    queryKey: queryKeys.comics.detail(ref),
    queryFn: ({ signal }) =>
      api<{ data: ComicDetail }>(`/comics/${encodeURIComponent(ref)}`, {
        signal,
      }),
    enabled: !!ref,
  });

  const comicId = query.data?.data?.id;

  useEffect(() => {
    if (!comicId) return;
    const controller = new AbortController();
    void accountApi<{
      data: { personalTags?: string[]; catalogTags?: string[] } | null;
    }>(`/search/tags?${new URLSearchParams({ type: "comic", id: comicId })}`, {
      signal: controller.signal,
    })
      .then(({ data }) => {
        if (!controller.signal.aborted && data) {
          setPersonalTags(data.personalTags ?? []);
          setCatalogTags(data.catalogTags ?? []);
        }
      })
      .catch(() => {
        // Ignore non-critical tag lookup failures
      });
    return () => controller.abort();
  }, [accountApi, comicId]);

  const wishlistKey = ["account", "planned", "comic"];
  const wishlistQuery = useQuery({
    queryKey: wishlistKey,
    queryFn: ({ signal }) =>
      api<{ data: PlannedItemPublic[] }>("/planned?subjectType=comic", {
        signal,
      }),
    enabled: canReadComics,
  });
  const onWishlist =
    wishlistQuery.data?.data.some(
      (item) =>
        item.subjectId === comicId && item.intent === "acquisition_wishlist",
    ) ?? false;
  const wishlistMutation = useMutation({
    mutationFn: () =>
      onWishlist
        ? api(`/planned/comic/${comicId}?intent=acquisition_wishlist`, {
            method: "DELETE",
          })
        : api(`/planned/comic/${comicId}`, {
            method: "PUT",
            body: JSON.stringify({ intent: "acquisition_wishlist" }),
          }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: wishlistKey }),
  });

  const facts = useMemo(() => {
    const c = query.data?.data;
    if (!c) return [];
    const out: Array<{ label: string; value: string }> = [];
    if (c.publisher) {
      out.push({ label: t("publisher"), value: c.publisher });
    }
    if (c.imprint) {
      out.push({
        label: t("edit_imprint", { defaultValue: "Imprint" }),
        value: c.imprint,
      });
    }
    if (c.language) {
      out.push({
        label: t("edit_language", { defaultValue: "Language" }),
        value: localizeLanguage(c.language, i18n.language),
      });
    }
    const pages = c.representations.find((r) => r.pageCount != null)?.pageCount;
    if (pages != null) {
      out.push({
        label: t("pagesLabel", { defaultValue: "Pages" }),
        value: String(pages),
      });
    }
    out.push({
      label: t("readingDirection", { defaultValue: "Direction" }),
      value:
        c.effectiveReadingDirection === "rtl"
          ? t("directionRtl")
          : t("directionLtr"),
    });
    const statusText = c.readingState?.direct
      ? t("readDirectly")
      : c.readingState?.derived
        ? t("readThroughCollection")
        : c.readingState?.partial
          ? t("partiallyCovered")
          : t("unread");
    out.push({
      label: t("readingStatusLabel", { defaultValue: "Reading status" }),
      value: statusText,
    });
    return out;
  }, [query.data?.data, i18n.language, t]);

  async function savePersonalTags(e: React.FormEvent) {
    e.preventDefault();
    if (!comicId) return;
    setTagSaving(true);
    try {
      const next = tagDraft
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
      const res = await accountApi<{ data: { tags: string[] } }>(
        "/search/tags",
        {
          method: "PUT",
          body: JSON.stringify({ type: "comic", id: comicId, tags: next }),
        },
      );
      setPersonalTags(res.data.tags);
      setEditingTags(false);
    } finally {
      setTagSaving(false);
    }
  }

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
            className={workStyles.heroSeriesEyebrow}
            to={`/comics/series/${encodeURIComponent(comic.series.slug)}`}
          >
            {comic.series.title}
            {comic.issueNumberText &&
            !comic.title.includes(`#${comic.issueNumberText}`)
              ? ` · #${comic.issueNumberText}`
              : ""}
          </Link>
        )}

        <h1 className={workStyles.identityTitle}>{comic.title}</h1>

        {comic.creators.length > 0 && (
          <p className={workStyles.identityLinks}>
            {comic.creators.map((creator, idx) => (
              <span key={`${creator.peopleId}:${creator.role}`}>
                {idx > 0 ? ", " : ""}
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
          compact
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

          <OverflowMenu label={t("moreActions", { defaultValue: "More" })}>
            <CompactMenuItem onClick={() => navigate(`${basePath}/editions`)}>
              {t("tabFilesEditions", { defaultValue: "Files & Editions" })}
            </CompactMenuItem>
            <CompactMenuItem onClick={() => navigate(`${basePath}/metadata`)}>
              {t("tabMetadata", { defaultValue: "Metadata" })}
            </CompactMenuItem>
            {canEditPersonalTags && (
              <CompactMenuItem
                onClick={() => {
                  setTagDraft(personalTags.join(", "));
                  setEditingTags(true);
                }}
              >
                {personalTags.length > 0
                  ? t("editTags", { defaultValue: "Edit personal tags" })
                  : t("addTags", { defaultValue: "Add personal tags" })}
              </CompactMenuItem>
            )}
            {canReadComics && (
              <CompactMenuItem
                disabled={wishlistMutation.isPending}
                onClick={() => wishlistMutation.mutate()}
              >
                {t(onWishlist ? "removeFromWishlist" : "addToWishlist")}
              </CompactMenuItem>
            )}
            {comic.hasComicInfo && (
              <>
                <CompactMenuDivider />
                <CompactMenuItem
                  onClick={() => {
                    window.location.assign(
                      `/api/v1/comics/${encodeURIComponent(comic.id)}/comicinfo.xml`,
                    );
                  }}
                >
                  <Icon icon={UiDownloadIcon} size="sm" />{" "}
                  {t("exportComicInfo")}
                </CompactMenuItem>
              </>
            )}
          </OverflowMenu>
        </div>

        {comic.genres.length > 0 && (
          <div className={workStyles.heroClassificationRow}>
            <span className={workStyles.heroClassLabel}>
              {t("genresLabel", { defaultValue: "Genres" })}:
            </span>
            {comic.genres.map((genre) => (
              <Link
                key={genre}
                to={`/search?q=${encodeURIComponent(genre)}`}
                style={{ textDecoration: "none" }}
              >
                <Tag role="info" variant="soft">
                  {genre}
                </Tag>
              </Link>
            ))}
          </div>
        )}

        {(catalogTags.length > 0 || personalTags.length > 0 || editingTags) && (
          <div className={workStyles.heroClassificationRow}>
            <span className={workStyles.heroClassLabel}>
              {t("tagsLabel", { defaultValue: "Tags" })}:
            </span>
            {Array.from(new Set([...catalogTags, ...personalTags])).map(
              (tag) => (
                <Link
                  key={tag}
                  to={{
                    pathname: "/search",
                    search: new URLSearchParams({
                      q: tagQuery([tag]),
                    }).toString(),
                  }}
                  style={{ textDecoration: "none" }}
                >
                  <Tag role="neutral" variant="outline">
                    #{tag}
                  </Tag>
                </Link>
              ),
            )}
          </div>
        )}

        {editingTags && (
          <form
            className={workStyles.heroTagEditor}
            onSubmit={(e) => void savePersonalTags(e)}
          >
            <Input
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              placeholder={t("tagsPlaceholder", {
                defaultValue: "comma-separated personal tags…",
              })}
              aria-label={t("personalTags", {
                defaultValue: "Personal tags",
              })}
              disabled={tagSaving}
            />
            <Button type="submit" variant="primary" disabled={tagSaving}>
              {t("save", { defaultValue: "Save" })}
            </Button>
            <Button
              type="button"
              onClick={() => setEditingTags(false)}
              disabled={tagSaving}
            >
              {t("cancel", { defaultValue: "Cancel" })}
            </Button>
          </form>
        )}

        {facts.length > 0 && (
          <dl className={workStyles.heroFactsGrid}>
            {facts.map((fact) => (
              <div key={fact.label} className={workStyles.heroFactItem}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        )}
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

          <WorkShelfDiscovery subjectType="comic" subjectId={comic.id} />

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

          <RelatedMediaSection
            entityType="comic"
            entityId={comic.id}
            entitySlug={comic.slug}
            canManage={canWriteComics}
          />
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

      {activeTab === "history" && <ComicHistoryTab comic={comic} />}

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
