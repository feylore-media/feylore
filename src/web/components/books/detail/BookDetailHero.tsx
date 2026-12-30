import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import { tagQuery } from "@shared/tag-query";
import type {
  BookDeletionPreview,
  BookDetail,
  BookReadingStateDetail,
} from "@shared/books";
import { PERMISSIONS } from "@shared/permissions";
import { BookCover } from "../BookCover";
import { AddToShelfMenu } from "../AddToShelfMenu";
import { Button, ButtonLink, Input } from "../../primitives";
import { PhysicalRegistrationDialog } from "../PhysicalRegistrationDialog";
import { api, formatApiError } from "../../../app/api";
import {
  bookEditPath,
  bookEditionsPath,
  bookReaderPath,
  bookSeriesPath,
} from "../../../routes/paths";
import { usePermission } from "../../../app/auth-context";
import { useAccountApi } from "../../../app/useAccountApi";
import styles from "../../work-detail/work-detail.module.css";
import { WorkIdentity } from "../../work-detail/WorkIdentity";
import { MediaProgress } from "../../ui/MediaProgress";
import {
  Badge,
  CompactMenuDivider,
  CompactMenuItem,
  ConfirmDialog,
  Notice,
  OverflowMenu,
  StatusIndicator,
  Tag,
} from "../../ui";
import { Icon } from "../../icons/Icon";
import {
  UiBookIcon,
  UiDownloadIcon,
  UiHeadphonesIcon,
  UiHeartFilledIcon,
  UiHeartIcon,
  UiPenIcon,
  UiStarFilledIcon,
  UiStarIcon,
  UiTrashIcon,
} from "../../icons/ui-icons";

type ReadingPhase =
  "unread" | "in_progress" | "finished" | "paused" | "abandoned";

function getReadingPhase(readingState: BookReadingStateDetail): ReadingPhase {
  if (readingState.status === "finished" || readingState.finished)
    return "finished";
  if (readingState.status === "paused") return "paused";
  if (readingState.status === "abandoned") return "abandoned";
  if (readingState.status === "reading" || readingState.started)
    return "in_progress";
  return "unread";
}

function progressPercent(readingState: BookReadingStateDetail): number | null {
  const pct =
    readingState.progress?.totalProgression ??
    readingState.progress?.progression ??
    null;
  return pct != null ? Math.round(pct * 100) : null;
}

interface BookDetailHeroProps {
  book: BookDetail;
  rating: number | null;
  onRatingChange: (rating: number | null) => void;
  onFavoriteToggle: () => void;
  onShelfChange?: () => void;
  onPhysicalChange?: () => void;
}

export function BookDetailHero({
  book,
  rating,
  onRatingChange,
  onFavoriteToggle,
  onShelfChange,
  onPhysicalChange,
}: BookDetailHeroProps) {
  const { t } = useTranslation("books");
  const navigate = useNavigate();
  const accountApi = useAccountApi();
  const canEdit = usePermission(PERMISSIONS.BOOKS_WRITE);
  const canDelete = canEdit;
  const canPersonalize = usePermission(PERMISSIONS.BOOKS_READ);
  const canManageShelves = usePermission(PERMISSIONS.SHELVES_WRITE);
  const canEditPersonalTags =
    usePermission(PERMISSIONS.FILES_READ) || canPersonalize;
  const canManagePhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);

  const [physicalManagementEnabled, setPhysicalManagementEnabled] =
    useState(false);
  const [physicalSettingsError, setPhysicalSettingsError] = useState<
    string | null
  >(null);
  const [registerOpen, setRegisterOpen] = useState(false);

  // Alternate edition cover switcher
  const coverChoices = useMemo(() => {
    const ids: Array<{ fileId: string; label: string }> = [];
    const seen = new Set<string>();
    if (book.coverFileId) {
      seen.add(book.coverFileId);
      ids.push({
        fileId: book.coverFileId,
        label: t("workCover", { defaultValue: "Work cover" }),
      });
    }
    for (const m of book.manifestations) {
      if (m.coverFileId && !seen.has(m.coverFileId)) {
        seen.add(m.coverFileId);
        ids.push({
          fileId: m.coverFileId,
          label:
            m.label ?? t("editionCover", { defaultValue: "Edition cover" }),
        });
      }
    }
    return ids;
  }, [book.coverFileId, book.manifestations, t]);

  const [activeCoverId, setActiveCoverId] = useState<string | null>(
    book.coverFileId,
  );
  useEffect(() => {
    setActiveCoverId(book.coverFileId);
  }, [book.coverFileId, book.slug]);

  // Personal + catalog tags consolidated into Hero (replaces isolated Add Tags button)
  const [personalTags, setPersonalTags] = useState<string[]>([]);
  const [catalogTags, setCatalogTags] = useState<string[]>(book.tags ?? []);
  const [editingTags, setEditingTags] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [tagSaving, setTagSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void accountApi<{
      data: { personalTags?: string[]; catalogTags?: string[] } | null;
    }>(`/search/tags?${new URLSearchParams({ type: "book", id: book.id })}`, {
      signal: controller.signal,
    })
      .then(({ data }) => {
        if (!controller.signal.aborted && data) {
          setPersonalTags(data.personalTags ?? []);
          setCatalogTags(data.catalogTags ?? book.tags ?? []);
        }
      })
      .catch(() => {
        // Ignore non-critical tag lookup failures
      });
    return () => controller.abort();
  }, [accountApi, book.id, book.tags]);

  // Work deletion dialog
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePreview, setDeletePreview] =
    useState<BookDeletionPreview | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (!deleteOpen) return;
    setDeleteError(null);
    void api<{ data: BookDeletionPreview }>(
      `/books/${encodeURIComponent(book.slug)}/deletion-preview`,
    )
      .then((res) => setDeletePreview(res.data))
      .catch((err) =>
        setDeleteError(formatApiError(err, "Failed to load deletion preview")),
      );
  }, [deleteOpen, book.slug]);

  const registrationCandidate = useMemo(
    () => ({
      workId: book.id,
      title: book.title,
      authors: book.authors.map((a) => a.name),
      source: "local",
      manifestations: book.manifestations,
    }),
    [book],
  );

  const phase = getReadingPhase(book.readingState);
  const pct = progressPercent(book.readingState);
  const { readingState } = book;

  useEffect(() => {
    if (!canManagePhysical) return;
    let active = true;
    void api<{
      data: { physicalMediaManagementEnabled: boolean };
    }>("/settings/library")
      .then(({ data }) => {
        if (active) {
          setPhysicalManagementEnabled(data.physicalMediaManagementEnabled);
        }
      })
      .catch((cause: Error) => {
        if (active) setPhysicalSettingsError(cause.message);
      });
    return () => {
      active = false;
    };
  }, [canManagePhysical]);

  async function setRating(value: number) {
    await api(`/books/${book.slug}/rating`, {
      method: "PUT",
      body: JSON.stringify({ rating: value }),
    });
    onRatingChange(value);
  }

  async function clearRating() {
    await api(`/books/${book.slug}/rating`, {
      method: "PUT",
      body: JSON.stringify({ rating: null }),
    });
    onRatingChange(null);
  }

  async function savePersonalTags(e: React.FormEvent) {
    e.preventDefault();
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
          body: JSON.stringify({ type: "book", id: book.id, tags: next }),
        },
      );
      setPersonalTags(res.data.tags);
      setEditingTags(false);
    } finally {
      setTagSaving(false);
    }
  }

  async function confirmDeleteWork() {
    setDeleting(true);
    setDeleteError(null);
    try {
      await api(`/books/${encodeURIComponent(book.slug)}`, {
        method: "DELETE",
      });
      setDeleteOpen(false);
      navigate("/books/library", { replace: true });
    } catch (err) {
      setDeleteError(formatApiError(err, t("saveError")));
    } finally {
      setDeleting(false);
    }
  }

  const primaryLabel =
    phase === "unread"
      ? t("startReading")
      : phase === "finished"
        ? t("readAgain")
        : t("continueReading");

  const readableRep = book.representations.find(
    (r) =>
      ["epub", "pdf"].includes(r.format.toLowerCase()) && !r.unavailableAt,
  );
  const canOpenReader =
    readingState.canContinueInReader || Boolean(readableRep);

  const downloadableRep = book.representations.find(
    (r) => !r.unavailableAt && r.files.length > 0,
  );
  const downloadableFile =
    downloadableRep?.files.find((f) => f.role === "content") ??
    downloadableRep?.files[0];

  const linkedAudiobook = book.relationships.find(
    (r) => r.targetType === "audiobook" && r.targetHref,
  );

  // Key bibliographic facts for 4-col Work hero grid (no sensitive storage paths!)
  const facts = useMemo(() => {
    const out: Array<{ label: string; value: string }> = [];
    const metaMap = new Map(book.metadataFields.map((f) => [f.id, f.value]));
    const firstBib = book.manifestations[0]?.bibliographic;

    const publisher = metaMap.get("publisher") ?? firstBib?.publisher.value;
    if (publisher)
      out.push({
        label: t("publisher", { defaultValue: "Publisher" }),
        value: String(publisher),
      });

    const published =
      metaMap.get("publishedDate") ??
      metaMap.get("publicationDate") ??
      firstBib?.publicationDate.value;
    if (published)
      out.push({
        label: t("published", { defaultValue: "Published" }),
        value: String(published),
      });

    const language = metaMap.get("language") ?? firstBib?.language.value;
    if (language)
      out.push({
        label: t("language", { defaultValue: "Language" }),
        value: String(language),
      });

    const isbn =
      metaMap.get("isbn") ??
      book.manifestations
        .flatMap((m) => m.identifiers ?? [])
        .find((i) => i.type.toLowerCase().includes("isbn"))?.value;
    if (isbn) out.push({ label: "ISBN", value: isbn });

    const pageCount =
      firstBib?.pageCount.value ??
      book.representations.find((r) => r.technical?.pageCount)?.technical
        ?.pageCount;
    if (pageCount != null)
      out.push({
        label: t("pageCount", { defaultValue: "Pages" }),
        value: String(pageCount),
      });

    const statusText =
      phase === "finished"
        ? t("readingFinished")
        : phase === "in_progress"
          ? pct != null
            ? `${t("readingInProgress")} (${pct}%)`
            : t("readingInProgress")
          : phase === "paused"
            ? t("statusPaused", { defaultValue: "Paused" })
            : phase === "abandoned"
              ? t("statusAbandoned", { defaultValue: "Abandoned" })
              : t("readingUnread", { defaultValue: "To Read" });
    out.push({
      label: t("readingStatusLabel", { defaultValue: "Reading status" }),
      value: statusText,
    });

    if (book.manifestations.length > 0) {
      out.push({
        label: t("editionsLabel", { defaultValue: "Editions" }),
        value: String(book.manifestations.length),
      });
    }

    return out;
  }, [book, phase, pct, t]);

  const distinctFormats = Array.from(
    new Set(
      book.representations
        .filter((r) => !r.unavailableAt)
        .map((r) => r.format.toUpperCase()),
    ),
  );
  const hasUnavailableRep = book.representations.some((r) =>
    Boolean(r.unavailableAt),
  );
  const allTags = Array.from(new Set([...catalogTags, ...personalTags]));

  return (
    <WorkIdentity
      artwork={
        <div className={styles.heroCoverColumn}>
          <div className={styles.heroCoverFrame}>
            <BookCover coverFileId={activeCoverId} title={book.title} />
            {book.series?.position != null && (
              <span className={styles.heroSeriesBadge}>
                #{book.series.position}
              </span>
            )}
          </div>
          {pct != null && pct > 0 && (
            <div className={styles.heroCoverProgress}>
              <MediaProgress
                fraction={pct / 100}
                label={t("continueReadingProgress", { percent: pct })}
                className={styles.progressBar}
                fillClassName={styles.progressFill}
              />
            </div>
          )}
          {coverChoices.length > 1 && (
            <div
              className={styles.heroCoverSwitcher}
              role="group"
              aria-label={t("alternateCovers", {
                defaultValue: "Alternate covers",
              })}
            >
              {coverChoices.map((choice) => (
                <button
                  key={choice.fileId}
                  type="button"
                  className={`${styles.heroCoverThumb} ${
                    activeCoverId === choice.fileId
                      ? styles.heroCoverThumbActive
                      : ""
                  }`}
                  onClick={() => setActiveCoverId(choice.fileId)}
                  title={choice.label}
                  aria-label={choice.label}
                  aria-pressed={activeCoverId === choice.fileId}
                >
                  <img
                    src={`/api/v1/files/${choice.fileId}/content`}
                    alt=""
                    loading="lazy"
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      }
    >
      {book.series && (
        <Link
          to={bookSeriesPath(book.series.id)}
          className={styles.heroSeriesEyebrow}
        >
          {book.series.name}
          {book.series.position != null && ` #${book.series.position}`}
        </Link>
      )}

      <h1 className={styles.identityTitle}>{book.title}</h1>
      {book.subtitle && (
        <p className={styles.identitySubtitle}>{book.subtitle}</p>
      )}

      {book.authors.length > 0 && (
        <p className={styles.identityLinks}>
          {book.authors.map((a, i) => (
            <span key={a.id}>
              {i > 0 && ", "}
              {a.peopleSlug ? (
                <Link to={`/people/${a.peopleSlug}`}>{a.name}</Link>
              ) : (
                <Link
                  to={`/books/library?author=${encodeURIComponent(a.name)}`}
                >
                  {a.name}
                </Link>
              )}
            </span>
          ))}
        </p>
      )}

      <div className={styles.heroBadgesRow}>
        {distinctFormats.map((fmt) => (
          <Badge key={fmt} role="accent" variant="soft">
            {fmt}
          </Badge>
        ))}
        {book.physicalHolding && (
          <Tag role="success" variant="soft">
            {t("physicalCopyOwned", { defaultValue: "Physical Copy" })}
          </Tag>
        )}
        {hasUnavailableRep && (
          <StatusIndicator
            label={t("unavailableRepPresent", {
              defaultValue: "Unavailable file",
            })}
            role="warning"
            variant="dot"
          />
        )}
        {phase === "finished" && (
          <Tag role="success" variant="solid">
            {t("readingFinished")}
          </Tag>
        )}
        {phase === "in_progress" && (
          <StatusIndicator
            label={
              pct != null
                ? t("continueReadingProgress", { percent: pct })
                : t("readingInProgress")
            }
            role="active"
            variant="dot"
          />
        )}
        {phase === "paused" && (
          <StatusIndicator
            label={t("statusPaused", { defaultValue: "Paused" })}
            role="warning"
            variant="dot"
          />
        )}
      </div>

      {(canPersonalize || rating != null) && (
        <div className={styles.starRating} role="group" aria-label={t("rate")}>
          {[1, 2, 3, 4, 5].map((n) => {
            const filled = rating != null && n <= rating;
            return canPersonalize ? (
              <Button
                key={n}
                type="button"
                className={`${styles.starButton} ${filled ? styles.starFilled : ""}`}
                onClick={() => void setRating(n)}
                aria-pressed={rating === n}
                aria-label={`${n} stars`}
              >
                <Icon icon={filled ? UiStarFilledIcon : UiStarIcon} size="sm" />
              </Button>
            ) : (
              <span
                key={n}
                className={`${styles.starButton} ${filled ? styles.starFilled : ""}`}
                aria-hidden="true"
              >
                <Icon icon={filled ? UiStarFilledIcon : UiStarIcon} size="sm" />
              </span>
            );
          })}
          {canPersonalize && rating != null && (
            <Button
              type="button"
              className={styles.starClear}
              onClick={() => void clearRating()}
            >
              {t("clearRating")}
            </Button>
          )}
        </div>
      )}

      <div className={styles.heroActionBar}>
        {canOpenReader ? (
          <Button
            variant="primary"
            type="button"
            onClick={() => {
              const targetRepId =
                readingState.readerTargetRepresentationId ?? readableRep?.id;
              navigate(
                targetRepId
                  ? `${bookReaderPath(book.slug)}?rep=${encodeURIComponent(targetRepId)}`
                  : bookReaderPath(book.slug),
              );
            }}
          >
            <Icon icon={UiBookIcon} size="sm" />
            <span>{primaryLabel}</span>
          </Button>
        ) : downloadableFile && downloadableRep ? (
          <a
            href={`/api/v1/files/${encodeURIComponent(downloadableFile.id)}/content`}
            download={downloadableFile.displayName ?? undefined}
            className={styles.chip}
          >
            <Icon icon={UiDownloadIcon} size="sm" />{" "}
            {t("downloadFormat", {
              defaultValue: "Download {{format}}",
              format: downloadableRep.format.toUpperCase(),
            })}
          </a>
        ) : null}

        {linkedAudiobook?.targetHref && (
          <ButtonLink to={linkedAudiobook.targetHref}>
            <Icon icon={UiHeadphonesIcon} size="sm" />
            <span>{t("listenAudiobook", { defaultValue: "Audiobook" })}</span>
          </ButtonLink>
        )}

        {canPersonalize && (
          <Button
            type="button"
            onClick={onFavoriteToggle}
            aria-pressed={book.userState.favorite}
          >
            <Icon
              icon={book.userState.favorite ? UiHeartFilledIcon : UiHeartIcon}
              size="sm"
            />
            <span>
              {book.userState.favorite ? t("unfavorite") : t("favorite")}
            </span>
          </Button>
        )}

        {canManageShelves && (
          <AddToShelfMenu bookId={book.id} onAdded={onShelfChange} />
        )}

        <OverflowMenu label={t("moreActions", { defaultValue: "More" })}>
          {canEdit && (
            <CompactMenuItem onClick={() => navigate(bookEditPath(book.slug))}>
              <Icon icon={UiPenIcon} size="sm" /> {t("editMetadata")}
            </CompactMenuItem>
          )}
          <CompactMenuItem
            onClick={() => navigate(bookEditionsPath(book.slug))}
          >
            {canEdit
              ? t("manageFilesEditions", {
                  defaultValue: "Manage Files & Editions",
                })
              : t("viewFilesEditions", {
                  defaultValue: "View Files & Editions",
                })}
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
          {canManagePhysical && physicalManagementEnabled && (
            <CompactMenuItem onClick={() => setRegisterOpen(true)}>
              {t("registerPhysicalCopy", {
                defaultValue: "Register physical copy",
              })}
            </CompactMenuItem>
          )}
          {canDelete && (
            <>
              <CompactMenuDivider />
              <CompactMenuItem onClick={() => setDeleteOpen(true)}>
                <Icon icon={UiTrashIcon} size="sm" />{" "}
                {t("deleteBook", { defaultValue: "Delete book" })}
              </CompactMenuItem>
            </>
          )}
        </OverflowMenu>

        {canManagePhysical && physicalManagementEnabled && (
          <PhysicalRegistrationDialog
            open={registerOpen}
            onOpenChange={setRegisterOpen}
            initial={registrationCandidate}
            onRegistered={onPhysicalChange}
            hideTrigger
          />
        )}
      </div>

      {book.genres.length > 0 && (
        <div className={styles.heroClassificationRow}>
          <span className={styles.heroClassLabel}>
            {t("genresLabel", { defaultValue: "Genres" })}:
          </span>
          {book.genres.map((genre) => (
            <Link
              key={genre}
              to={`/books/library?genre=${encodeURIComponent(genre)}`}
              style={{ textDecoration: "none" }}
            >
              <Tag role="info" variant="soft">
                {genre}
              </Tag>
            </Link>
          ))}
        </div>
      )}

      {(allTags.length > 0 || editingTags) && (
        <div className={styles.heroClassificationRow}>
          <span className={styles.heroClassLabel}>
            {t("tagsLabel", { defaultValue: "Tags" })}:
          </span>
          {allTags.map((tag) => (
            <Link
              key={tag}
              to={{
                pathname: "/search",
                search: new URLSearchParams({ q: tagQuery([tag]) }).toString(),
              }}
              style={{ textDecoration: "none" }}
            >
              <Tag role="neutral" variant="outline">
                #{tag}
              </Tag>
            </Link>
          ))}
        </div>
      )}

      {editingTags && (
        <form
          className={styles.heroTagEditor}
          onSubmit={(e) => void savePersonalTags(e)}
        >
          <Input
            value={tagDraft}
            onChange={(e) => setTagDraft(e.target.value)}
            placeholder={t("tagsPlaceholder", {
              defaultValue: "comma-separated personal tags…",
            })}
            aria-label={t("personalTags", { defaultValue: "Personal tags" })}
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
        <dl className={styles.heroFactsGrid}>
          {facts.map((fact) => (
            <div key={fact.label} className={styles.heroFactItem}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {physicalSettingsError && (
        <Notice tone="danger">{physicalSettingsError}</Notice>
      )}

      {canDelete && (
        <ConfirmDialog
          open={deleteOpen}
          onOpenChange={setDeleteOpen}
          title={t("deleteBookTitle", {
            defaultValue: "Delete “{{title}}”?",
            title: book.title,
          })}
          description={
            deleteError
              ? deleteError
              : deletePreview
                ? t("deleteBookPreviewSummary", {
                    defaultValue:
                      "This removes the Book Work along with {{reps}} representation(s), {{editions}} edition(s), {{bookmarks}} bookmark(s), {{annotations}} annotation(s), and {{reviews}} review(s).",
                    reps: deletePreview.representations,
                    editions: deletePreview.manifestations,
                    bookmarks: deletePreview.journal.bookmarks,
                    annotations: deletePreview.journal.annotations,
                    reviews: deletePreview.reviews,
                  })
                : t("loading", { defaultValue: "Loading deletion impact…" })
          }
          confirmLabel={
            deleting
              ? t("deleting", { defaultValue: "Deleting…" })
              : t("deleteBook", { defaultValue: "Delete book" })
          }
          tone="danger"
          onConfirm={() => void confirmDeleteWork()}
        />
      )}
    </WorkIdentity>
  );
}
