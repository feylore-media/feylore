import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { BookSeriesDetail } from "@shared/books";
import type { CustomFieldDefinitionDto } from "@shared/custom-metadata-fields";
import { PERMISSIONS } from "@shared/permissions";
import { useAccountApi } from "../../useAccountApi";
import { useAuth, usePermission } from "../../auth-context";
import { accountQueryScope } from "../../../query/query-keys";
import {
  Button,
  ButtonLink,
  Input,
  TextArea,
} from "../../../components/primitives";
import {
  Badge,
  CoverStack,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Pagination,
} from "../../../components/ui";
import { LibraryLayoutControl } from "../../../components/ui/LibraryToolbar";
import { BookCover } from "../../../components/books/BookCover";
import { BookCard } from "../../../components/books/BookCard";
import { BookListRow } from "../../../components/books/BookListRow";
import { BookGrid } from "../../../components/books/BookGrid";
import { CustomMetadataFieldsEditor } from "../../../components/books/metadata-edit/CustomMetadataFieldsEditor";
import { Icon } from "../../../components/icons/Icon";
import {
  UiBackIcon,
  UiBellFilledIcon,
  UiBellIcon,
  UiBookIcon,
  UiPenIcon,
  UiStarFilledIcon,
  UiStarIcon,
} from "../../../components/icons/ui-icons";
import {
  bookPath,
  bookReaderPath,
  peopleEntityPath,
} from "../../../routes/paths";
import styles from "../../../components/books/books.module.css";

export function BookSeriesDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { t } = useTranslation("books");
  const { user, loading: authLoading } = useAuth();
  const canWrite = usePermission(PERMISSIONS.BOOKS_WRITE);
  const accountApi = useAccountApi();
  const queryClient = useQueryClient();
  const scope = user ? accountQueryScope(user) : "signed-out";
  const [searchParams, setSearchParams] = useSearchParams();

  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);
  const layout: "grid" | "list" =
    searchParams.get("layout") === "list" ? "list" : "grid";
  const limit = 24;

  const [synopsisExpanded, setSynopsisExpanded] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [customValues, setCustomValues] = useState<Record<string, unknown>>({});
  const [saveError, setSaveError] = useState<string | null>(null);

  const queryKey = [
    "account",
    scope,
    "books",
    "series-detail",
    id,
    { page, limit },
  ];

  const query = useQuery({
    queryKey,
    enabled: !authLoading && !!user && !!id,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) =>
      accountApi<{ data: BookSeriesDetail }>(
        `/books/series/${id}?page=${page}&limit=${limit}`,
        { signal },
      ),
  });

  const customFieldDefsQuery = useQuery({
    queryKey: ["account", scope, "custom-field-defs", "books", "series"],
    enabled: editOpen && canWrite,
    queryFn: ({ signal }) =>
      accountApi<{ data: CustomFieldDefinitionDto[] }>(
        "/metadata/formatting/custom-fields?mediaModule=books&entityType=series",
        { signal },
      ),
  });

  const favoriteMutation = useMutation({
    mutationFn: (favorite: boolean) =>
      accountApi(`/books/series/${id}/favorite`, {
        method: "PUT",
        body: JSON.stringify({ favorite }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["account", scope, "books", "series-detail", id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["account", scope, "books", "series"],
      });
    },
  });

  const trackMutation = useMutation({
    mutationFn: (tracked: boolean) =>
      accountApi(`/books/series/${id}/track`, {
        method: "PUT",
        body: JSON.stringify({ tracked }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["account", scope, "books", "series-detail", id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["account", scope, "books", "series"],
      });
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      await accountApi(`/books/series/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: editName.trim(),
          description: editDesc.trim() || null,
        }),
      });
      if (Object.keys(customValues).length > 0) {
        await accountApi(`/books/series/${id}/custom-fields`, {
          method: "PATCH",
          body: JSON.stringify({ values: customValues }),
        });
      }
    },
    onSuccess: () => {
      setEditOpen(false);
      setSaveError(null);
      void queryClient.invalidateQueries({
        queryKey: ["account", scope, "books", "series-detail", id],
      });
      void queryClient.invalidateQueries({
        queryKey: ["account", scope, "books", "series"],
      });
    },
    onError: (err) => {
      setSaveError(
        err instanceof Error
          ? err.message
          : t("saveFailed", { defaultValue: "Failed to save series" }),
      );
    },
  });

  const series = query.data?.data;

  function openEditDialog() {
    if (!series) return;
    setEditName(series.name);
    setEditDesc(series.description ?? "");
    const vals: Record<string, unknown> = {};
    for (const cf of series.customFields) vals[cf.key] = cf.value;
    setCustomValues(vals);
    setSaveError(null);
    setEditOpen(true);
  }

  function updateParam(key: string, val: string | null) {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (!val) next.delete(key);
      else next.set(key, val);
      return next;
    });
  }

  if (query.isPending && !series) {
    return (
      <div className={styles.seriesDetailPage}>
        <p className={styles.updatingHint}>
          {t("loading", { defaultValue: "Loading…" })}
        </p>
      </div>
    );
  }

  if (query.isError || !series) {
    return (
      <div className={styles.emptyInline}>
        <h1 className={styles.emptyInlineTitle}>
          {t("seriesNotFound", { defaultValue: "Series not found" })}
        </h1>
        <ButtonLink to="/books/series" variant="primary">
          {t("backToSeries", { defaultValue: "Back to Series" })}
        </ButtonLink>
      </div>
    );
  }

  const actionBook = series.continueBook ?? series.nextBook;
  const actionHref = actionBook
    ? actionBook.canReadInApp && series.continueBook
      ? bookReaderPath(actionBook.slug)
      : bookPath(actionBook.slug)
    : null;

  const spanText =
    series.publicationSpan.startYear && series.publicationSpan.endYear
      ? series.publicationSpan.startYear === series.publicationSpan.endYear
        ? String(series.publicationSpan.startYear)
        : `${series.publicationSpan.startYear}–${series.publicationSpan.endYear}`
      : null;

  const readPct =
    series.accessibleBooksCount > 0
      ? Math.round(
          (series.completedBooksCount / series.accessibleBooksCount) * 100,
        )
      : 0;
  const readingPct =
    series.accessibleBooksCount > 0
      ? Math.round(
          (series.readingBooksCount / series.accessibleBooksCount) * 100,
        )
      : 0;

  return (
    <div className={styles.seriesDetailPage}>
      <nav
        className={styles.breadcrumbBar}
        aria-label={t("breadcrumb", { defaultValue: "Breadcrumb" })}
      >
        <Link to="/books/series" className={styles.breadcrumbLink}>
          <Icon icon={UiBackIcon} size="sm" />
          <span>{t("series")}</span>
        </Link>
      </nav>

      {/* Series Hero */}
      <section className={styles.seriesHero}>
        <div className={styles.seriesHeroCover}>
          <CoverStack
            coverFileIds={series.coverFileIds}
            title={series.name}
            size="lg"
          />
        </div>

        <div className={styles.seriesHeroMain}>
          <div className={styles.seriesHeroTitleRow}>
            <div>
              <h1 className={styles.seriesHeroTitle}>{series.name}</h1>
              {series.authors.length > 0 && (
                <div className={styles.seriesHeroAuthors}>
                  {series.authors.map((a, idx) => (
                    <span key={a.name}>
                      {idx > 0 ? ", " : ""}
                      {a.peopleSlug ? (
                        <Link
                          to={peopleEntityPath(a.peopleSlug)}
                          className={styles.authorInlineLink}
                        >
                          {a.name}
                        </Link>
                      ) : (
                        a.name
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className={styles.seriesHeroControls}>
              <Button
                type="button"
                variant={series.favorite ? "primary" : "default"}
                aria-pressed={series.favorite}
                onPress={() => favoriteMutation.mutate(!series.favorite)}
              >
                <Icon
                  icon={series.favorite ? UiStarFilledIcon : UiStarIcon}
                  size="sm"
                />
                <span>
                  {series.favorite
                    ? t("favorited", { defaultValue: "Favorited" })
                    : t("favorite", { defaultValue: "Favorite" })}
                </span>
              </Button>
              <Button
                type="button"
                variant={series.tracked ? "primary" : "default"}
                aria-pressed={series.tracked}
                onPress={() => trackMutation.mutate(!series.tracked)}
              >
                <Icon
                  icon={series.tracked ? UiBellFilledIcon : UiBellIcon}
                  size="sm"
                />
                <span>
                  {series.tracked
                    ? t("trackingReleases", { defaultValue: "Tracking" })
                    : t("trackReleases", { defaultValue: "Track Releases" })}
                </span>
              </Button>
              {canWrite && (
                <Button type="button" onPress={openEditDialog}>
                  <Icon icon={UiPenIcon} size="sm" />
                  <span>{t("edit", { defaultValue: "Edit" })}</span>
                </Button>
              )}
            </div>
          </div>

          {series.genres.length > 0 && (
            <div className={styles.chipCluster}>
              {series.genres.slice(0, 6).map((g) => (
                <Link
                  key={g}
                  to={`/books/library?genre=${encodeURIComponent(g)}`}
                  className={styles.chipLink}
                >
                  <Badge role="accent">{g}</Badge>
                </Link>
              ))}
            </div>
          )}

          {/* Authoritative aggregate facts summary */}
          <div className={styles.seriesFactsRow}>
            <p className={styles.seriesFactsMeta}>
              {[
                series.publishers.length > 0
                  ? series.publishers.join(", ")
                  : null,
                series.knownBooksCount > series.accessibleBooksCount
                  ? t("seriesBooksKnownVsAccessible", {
                      defaultValue: "{{accessible}} of {{known}} Known Books",
                      accessible: series.accessibleBooksCount,
                      known: series.knownBooksCount,
                    })
                  : t("bookCount", { count: series.accessibleBooksCount }),
                spanText,
                series.totalPages != null
                  ? t("totalPagesCount", {
                      defaultValue: "{{count}} Total Pages",
                      count: series.totalPages.toLocaleString(),
                    })
                  : null,
                series.formats.length > 0
                  ? series.formats.map((f) => f.toUpperCase()).join(", ")
                  : null,
                series.languages.length > 0
                  ? series.languages.map((l) => l.toUpperCase()).join(", ")
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
            <Badge role="success">
              {t("seriesOwnedRatio", {
                defaultValue: "{{owned}}/{{total}} Owned",
                owned: series.ownedBooksCount,
                total: series.accessibleBooksCount,
              })}
            </Badge>
            {series.averagePersonalRating != null && (
              <Badge role="warning">
                <Icon icon={UiStarFilledIcon} size={12} />{" "}
                {series.averagePersonalRating}/5{" "}
                {t("avgPersonalRating", { defaultValue: "Avg. Personal" })}
              </Badge>
            )}
          </div>

          {/* Action card + Segmented reading progress summary */}
          <div className={styles.seriesProgressCluster}>
            {actionBook && actionHref && (
              <Link to={actionHref} className={styles.seriesActionCard}>
                <BookCover
                  coverFileId={actionBook.coverFileId}
                  title={actionBook.title}
                  size="small"
                />
                <div className={styles.seriesActionCardBody}>
                  <span className={styles.seriesActionEyebrow}>
                    <Icon icon={UiBookIcon} size={13} />
                    {series.continueBook
                      ? t("continueReading", {
                          defaultValue: "Continue Reading",
                        })
                      : t("readNext", { defaultValue: "Read Next" })}
                  </span>
                  <span className={styles.seriesActionTitle}>
                    {actionBook.title}
                  </span>
                  {actionBook.progressPercent != null && (
                    <div className={styles.seriesMiniProgressRow}>
                      <div className={styles.seriesProgressTrack}>
                        <div
                          className={styles.seriesProgressFill}
                          style={{ width: `${actionBook.progressPercent}%` }}
                        />
                      </div>
                      <span className={styles.seriesProgressFraction}>
                        {actionBook.progressPercent}%
                      </span>
                    </div>
                  )}
                </div>
              </Link>
            )}

            <div className={styles.seriesSegmentedCard}>
              <div className={styles.seriesSegmentedBar} aria-hidden="true">
                {readPct > 0 && (
                  <div
                    className={styles.seriesSegmentDone}
                    style={{ width: `${readPct}%` }}
                  />
                )}
                {readingPct > 0 && (
                  <div
                    className={styles.seriesSegmentActive}
                    style={{ width: `${readingPct}%` }}
                  />
                )}
              </div>
              <div className={styles.seriesSegmentedMeta}>
                <div className={styles.seriesLegend}>
                  <Badge role="success">
                    {t("seriesReadCount", {
                      defaultValue: "Read ({{count}})",
                      count: series.completedBooksCount,
                    })}
                  </Badge>
                  {series.readingBooksCount > 0 && (
                    <Badge role="info">
                      {t("seriesReadingCount", {
                        defaultValue: "Reading ({{count}})",
                        count: series.readingBooksCount,
                      })}
                    </Badge>
                  )}
                </div>
                <span className={styles.seriesProgressFraction}>
                  {series.completedBooksCount}/{series.accessibleBooksCount}{" "}
                  {t("readLower", { defaultValue: "read" })}
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Expandable Synopsis + Custom Fields */}
      {(series.description || series.customFields.length > 0) && (
        <section className={styles.seriesSynopsisCard}>
          {series.description && (
            <>
              <h2 className={styles.seriesPanelHeading}>
                {t("synopsis", { defaultValue: "Synopsis" })}
              </h2>
              <p
                className={
                  synopsisExpanded
                    ? styles.seriesSynopsisFull
                    : styles.seriesSynopsisClamped
                }
              >
                {series.description}
              </p>
              {series.description.length > 220 && (
                <Button
                  type="button"
                  variant="default"
                  onPress={() => setSynopsisExpanded((e) => !e)}
                >
                  {synopsisExpanded
                    ? t("showLess", { defaultValue: "Show less" })
                    : t("showMore", { defaultValue: "Show more" })}
                </Button>
              )}
            </>
          )}
          {series.customFields.length > 0 && (
            <dl className={styles.seriesCustomFields}>
              {series.customFields.map((cf) => (
                <div key={cf.key} className={styles.seriesCustomFieldItem}>
                  <dt>{cf.displayName}</dt>
                  <dd>{cf.displayValue ?? String(cf.value ?? "—")}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      {/* Ordered Books in Series */}
      <section className={styles.seriesBooksSection}>
        <div className={styles.seriesBooksHeader}>
          <h2 className={styles.shelfRowTitle}>
            {t("booksInSeries", { defaultValue: "Books in Series" })}
          </h2>
          <LibraryLayoutControl
            value={layout}
            onChange={(next) => updateParam("layout", next)}
            gridLabel={t("gridView")}
            listLabel={t("listView")}
          />
        </div>

        {layout === "grid" ? (
          <BookGrid>
            {series.members.map((m) => (
              <BookCard key={m.work.id} book={m.work} showSeriesBadge />
            ))}
          </BookGrid>
        ) : (
          <ul className={styles.list}>
            {series.members.map((m) => (
              <li key={m.work.id}>
                <BookListRow book={m.work} />
              </li>
            ))}
          </ul>
        )}

        {series.membersPage && series.membersPage.totalPages > 1 && (
          <Pagination
            page={series.membersPage.page}
            totalPages={series.membersPage.totalPages}
            totalItems={series.membersPage.total}
            pageSize={series.membersPage.limit}
            onPageChange={(nextPage) =>
              updateParam("page", nextPage === 1 ? null : String(nextPage))
            }
          />
        )}
      </section>

      {/* Authorized Series Edit Dialog */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("editSeriesTitle", { defaultValue: "Edit Series" })}
            </DialogTitle>
            <DialogClose />
          </DialogHeader>
          <DialogBody>
            {saveError && (
              <div className={styles.errorBanner} role="alert">
                {saveError}
              </div>
            )}
            <FormField
              label={t("seriesName", { defaultValue: "Series name" })}
              htmlFor="series-edit-name"
            >
              <Input
                id="series-edit-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
              />
            </FormField>
            <FormField
              label={t("synopsis", { defaultValue: "Synopsis" })}
              htmlFor="series-edit-description"
            >
              <TextArea
                id="series-edit-description"
                rows={4}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
              />
            </FormField>
            {(customFieldDefsQuery.data?.data?.length ?? 0) > 0 && (
              <CustomMetadataFieldsEditor
                fields={(customFieldDefsQuery.data?.data ?? []).map((def) => ({
                  key: def.key,
                  displayName: def.displayName,
                  type: def.type,
                  value: customValues[def.key] ?? null,
                  displayValue: null,
                  options: def.options,
                }))}
                getFieldValue={(key) => customValues[key] ?? null}
                onFieldChange={(key, val) =>
                  setCustomValues((prev) => ({ ...prev, [key]: val }))
                }
              />
            )}
          </DialogBody>
          <DialogFooter>
            <Button type="button" onPress={() => setEditOpen(false)}>
              {t("cancel")}
            </Button>
            <Button
              type="button"
              variant="primary"
              isDisabled={!editName.trim() || saveMutation.isPending}
              onPress={() => saveMutation.mutate()}
            >
              {saveMutation.isPending
                ? t("saving", { defaultValue: "Saving…" })
                : t("save", { defaultValue: "Save" })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
