import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useBookDetailContext } from "./BookDetailContext";
import { useBookHistory } from "../../../../hooks/books/useBookHistory";
import { useBookReadingHistory } from "../../../../hooks/books/useBookReadingHistory";
import { WorkDetailSection } from "../../../../components/work-detail/WorkDetailSection";
import { LoadingState } from "../../../../components/states";
import { Button } from "../../../../components/primitives";
import type { ReadingStatus } from "@shared/reading-history";
import type { ReadingPositionAnchor } from "@shared/reading-position";
import styles from "../../../../components/work-detail/work-detail.module.css";

type ManualPositionKind = "page" | "chapter" | "percentage";

function formatPosition(position: ReadingPositionAnchor, t: TFunction): string {
  switch (position.kind) {
    case "resource":
      return position.resourceId;
    case "page":
      return position.totalPages
        ? t("manualPageValue", {
            page: position.page,
            total: position.totalPages,
          })
        : t("manualPageOnly", { page: position.page });
    case "chapter":
      return position.label;
    case "percentage":
      return `${Math.round(position.value)}%`;
    case "temporal":
      return t("manualTimeValue", { seconds: Math.floor(position.seconds) });
  }
}

function formatEventLabel(
  eventType: string,
  t: (key: string) => string,
): string {
  switch (eventType) {
    case "progress_updated":
      return t("historyProgressUpdated");
    case "reading_started":
      return t("historyReadingStarted");
    case "reading_finished":
      return t("historyReadingFinished");
    case "rating_set":
      return t("historyRatingSet");
    case "favorite_set":
      return t("historyFavoriteSet");
    default:
      return eventType.replace(/_/g, " ");
  }
}

function progressPercent(
  progress: { totalProgression?: number; progression?: number } | null,
): number | null {
  if (!progress) return null;
  const pct = progress.totalProgression ?? progress.progression ?? null;
  return pct != null ? Math.round(pct * 100) : null;
}

export function BookHistoryPage() {
  const { t } = useTranslation("books");
  const { book, rating, slug } = useBookDetailContext();
  const { events, loading } = useBookHistory(book?.slug);
  const {
    history,
    loading: historyLoading,
    error: historyError,
    setStatus,
    addManualPosition,
  } = useBookReadingHistory(slug);
  const [selectedStatus, setSelectedStatus] =
    useState<ReadingStatus>("to_read");
  const [positionKind, setPositionKind] = useState<ManualPositionKind>("page");
  const [positionValue, setPositionValue] = useState("");
  const [totalPages, setTotalPages] = useState("");
  const [positionSourceKey, setPositionSourceKey] = useState("");
  const [manifestationId, setManifestationId] = useState("");
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedStatus(
      history?.record?.status ?? book?.readingState.status ?? "to_read",
    );
  }, [book?.readingState.status, history?.record?.status]);

  if (!book) return null;
  if (loading || historyLoading) return <LoadingState />;

  const pct = progressPercent(book.readingState.progress);
  const status =
    history?.record?.status ?? book.readingState.status ?? "to_read";
  const statusLabel =
    status === "finished"
      ? t("readingFinished")
      : status === "reading" || status === "paused"
        ? t("readingInProgress")
        : status === "abandoned"
          ? t("readingAbandoned")
          : t("readingUnread");
  const currentOccurrence = history?.record?.currentOccurrence ?? null;

  async function saveStatus() {
    setSaving(true);
    setActionError(null);
    try {
      await setStatus(selectedStatus);
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t("historySaveError"),
      );
    } finally {
      setSaving(false);
    }
  }

  async function savePosition(event: React.FormEvent) {
    event.preventDefault();
    const value = Number(positionValue);
    const position: ReadingPositionAnchor | null =
      positionKind === "page" && Number.isInteger(value) && value > 0
        ? {
            kind: "page",
            page: value,
            ...(Number(totalPages) > 0
              ? { totalPages: Number(totalPages) }
              : {}),
          }
        : positionKind === "chapter" && positionValue.trim()
          ? { kind: "chapter", label: positionValue.trim() }
          : positionKind === "percentage" &&
              Number.isFinite(value) &&
              value >= 0 &&
              value <= 100
            ? { kind: "percentage", value }
            : null;
    if (!position) {
      setActionError(t("manualPositionInvalid"));
      return;
    }
    setSaving(true);
    setActionError(null);
    try {
      await addManualPosition({
        position,
        ...(positionSourceKey.trim()
          ? { sourceKey: positionSourceKey.trim() }
          : {}),
        manifestationId: manifestationId || null,
        mappingQuality: "independent",
      });
      setPositionValue("");
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t("historySaveError"),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {actionError && (
        <p className={styles.journalCounts} role="alert">
          {actionError}
        </p>
      )}
      {historyError && (
        <p className={styles.journalCounts} role="alert">
          {t("historyLoadError")}
        </p>
      )}
      <WorkDetailSection label={t("tabHistory")} rule>
        <dl className={styles.metadataPrimary}>
          <dt>{t("rate")}</dt>
          <dd>{rating != null ? "★".repeat(rating) : "—"}</dd>
          <dt>{t("filterReadingState")}</dt>
          <dd>{statusLabel}</dd>
          <dt>{t("progress")}</dt>
          <dd>{pct != null ? t("progressPercent", { percent: pct }) : "—"}</dd>
          <dt>{t("activeFormat")}</dt>
          <dd>{book.readingState.activeRepresentationLabel ?? "—"}</dd>
          <dt>{t("readingJournal")}</dt>
          <dd>
            {[
              t("journalBookmarks", {
                count: book.journalSummary.bookmarkCount,
              }),
              t("journalAnnotations", {
                count: book.journalSummary.annotationCount,
              }),
            ].join(" · ")}
          </dd>
        </dl>
      </WorkDetailSection>

      <WorkDetailSection label={t("readingHistory")} rule>
        <form
          className={styles.readingState}
          onSubmit={(event) => {
            event.preventDefault();
            void saveStatus();
          }}
        >
          <label>
            {t("filterReadingState")}
            <select
              value={selectedStatus}
              onChange={(event) =>
                setSelectedStatus(event.target.value as ReadingStatus)
              }
            >
              <option value="to_read">{t("readingUnread")}</option>
              <option value="reading">{t("readingInProgress")}</option>
              <option value="paused">{t("readingPaused")}</option>
              <option value="finished">{t("readingFinished")}</option>
              <option value="abandoned">{t("readingAbandoned")}</option>
            </select>
          </label>
          <Button type="submit" variant="primary" disabled={saving}>
            {t("save")}
          </Button>
        </form>

        <h3 className={styles.sectionTitle}>{t("currentReadingOccurrence")}</h3>
        {currentOccurrence ? (
          <p className={styles.readingStateMeta}>
            {t(`occurrenceStatus_${currentOccurrence.status}`)}
            {currentOccurrence.startedAt
              ? ` · ${new Date(currentOccurrence.startedAt).toLocaleDateString()}`
              : ""}
            {currentOccurrence.completedAt
              ? ` – ${new Date(currentOccurrence.completedAt).toLocaleDateString()}`
              : ""}
          </p>
        ) : (
          <p className={styles.journalCounts}>{t("noCurrentOccurrence")}</p>
        )}

        <form className={styles.readingState} onSubmit={savePosition}>
          <h3 className={styles.sectionTitle}>{t("manualProgress")}</h3>
          <label>
            {t("manualPositionKind")}
            <select
              value={positionKind}
              onChange={(event) =>
                setPositionKind(event.target.value as ManualPositionKind)
              }
            >
              <option value="page">{t("manualPage")}</option>
              <option value="chapter">{t("manualChapter")}</option>
              <option value="percentage">{t("manualPercentage")}</option>
            </select>
          </label>
          {positionKind === "page" && (
            <label>
              {t("manualPage")}
              <input
                type="number"
                min="1"
                value={positionValue}
                onChange={(event) => setPositionValue(event.target.value)}
                required
              />
            </label>
          )}
          {positionKind === "page" && (
            <label>
              {t("manualTotalPages")}
              <input
                type="number"
                min="1"
                value={totalPages}
                onChange={(event) => setTotalPages(event.target.value)}
              />
            </label>
          )}
          {positionKind === "chapter" && (
            <label>
              {t("manualChapter")}
              <input
                value={positionValue}
                onChange={(event) => setPositionValue(event.target.value)}
                required
              />
            </label>
          )}
          {positionKind === "percentage" && (
            <label>
              {t("manualPercentage")}
              <input
                type="number"
                min="0"
                max="100"
                step="any"
                value={positionValue}
                onChange={(event) => setPositionValue(event.target.value)}
                required
              />
            </label>
          )}
          {book.manifestations.length > 0 && (
            <label>
              {t("physicalManifestation")}
              <select
                value={manifestationId}
                onChange={(event) => setManifestationId(event.target.value)}
              >
                <option value="">{t("editionUnknown")}</option>
                {book.manifestations.map((manifestation) => (
                  <option key={manifestation.id} value={manifestation.id}>
                    {manifestation.label || t("editionUnknown")}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t("manualSourceKey")}
            <input
              value={positionSourceKey}
              onChange={(event) => setPositionSourceKey(event.target.value)}
              maxLength={256}
            />
          </label>
          <Button type="submit" variant="primary" disabled={saving}>
            {t("savePosition")}
          </Button>
        </form>

        {history?.occurrences.length ? (
          <ul className={styles.journalList}>
            {history.occurrences.map((occurrence) => (
              <li key={occurrence.id} className={styles.journalItem}>
                <div className={styles.journalItemLocation}>
                  {t(`occurrenceStatus_${occurrence.status}`)}
                  {occurrence.completedAt
                    ? ` · ${new Date(occurrence.completedAt).toLocaleDateString()}`
                    : ""}
                </div>
                {occurrence.positions.map((sourcePosition) => (
                  <p
                    key={sourcePosition.id}
                    className={styles.readingStateMeta}
                  >
                    {sourcePosition.sourceType}:{" "}
                    {formatPosition(sourcePosition.position, t)} (
                    {t(`mappingQuality_${sourcePosition.mappingQuality}`)})
                  </p>
                ))}
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.journalCounts}>{t("historyEmpty")}</p>
        )}
      </WorkDetailSection>

      {events.length > 0 && (
        <WorkDetailSection label={t("yourActivity")} rule>
          <ul className={styles.journalList}>
            {[...events]
              .sort(
                (a, b) =>
                  new Date(b.occurredAt).getTime() -
                  new Date(a.occurredAt).getTime(),
              )
              .map((event) => (
                <li key={event.id} className={styles.journalItem}>
                  <div className={styles.journalItemLocation}>
                    {formatEventLabel(event.eventType, t)}
                  </div>
                  <p className={styles.readingStateMeta}>
                    {new Date(event.occurredAt).toLocaleString()}
                  </p>
                </li>
              ))}
          </ul>
        </WorkDetailSection>
      )}

      {events.length === 0 && (
        <p className={styles.journalCounts}>{t("historyEmpty")}</p>
      )}
    </>
  );
}
