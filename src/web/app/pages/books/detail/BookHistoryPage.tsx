import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../../auth-context";
import { useBookDetailContext } from "./BookDetailContext";
import { useBookHistory } from "../../../../hooks/books/useBookHistory";
import { useBookReadingHistory } from "../../../../hooks/books/useBookReadingHistory";
import { WorkDetailSection } from "../../../../components/work-detail/WorkDetailSection";
import { LoadingState } from "../../../../components/states";
import { Button, Input, Select } from "../../../../components/primitives";
import { Badge, FormField, Notice, Tag } from "../../../../components/ui";
import { ManualProgressControl } from "../../../../components/journal/ManualProgressControl";
import { Icon } from "../../../../components/icons/Icon";
import { UiStarFilledIcon } from "../../../../components/icons/ui-icons";
import type { ReadingStatus } from "@shared/reading-history";
import type { ReadingPositionAnchor } from "@shared/reading-position";
import styles from "../../../../components/work-detail/work-detail.module.css";

type ManualPositionKind = "page" | "chapter" | "percentage";

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))}s`;
  const mins = Math.floor(seconds / 60);
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs > 0) return `${hrs}h ${remMins}m`;
  return `${mins}m`;
}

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
  const canWrite = usePermission(PERMISSIONS.BOOKS_READ);
  const { book, rating, slug, reload } = useBookDetailContext();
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
      : status === "reading"
        ? t("readingInProgress")
        : status === "paused"
          ? t("readingPaused")
          : status === "abandoned"
            ? t("readingAbandoned")
            : t("readingUnread");
  const currentOccurrence = history?.record?.currentOccurrence ?? null;
  const analytics = book.readingAnalytics;

  async function saveStatus() {
    setSaving(true);
    setActionError(null);
    try {
      await setStatus(selectedStatus);
      reload();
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
      reload();
    } catch (error) {
      setActionError(
        error instanceof Error ? error.message : t("historySaveError"),
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={styles.section}>
      {actionError && <Notice tone="danger">{actionError}</Notice>}
      {historyError && <Notice tone="danger">{t("historyLoadError")}</Notice>}

      {book ? (
        <ManualProgressControl
          workType="book"
          workId={book.id}
          mediaType="books"
          representationId={book.representations?.[0]?.id ?? null}
          initialPercent={
            pct ??
            (book.readingState.status === "finished" ? 100 : 0)
          }
          initialStatus={
            book.readingState.status === "finished"
              ? "completed"
              : book.readingState.status === "reading"
                ? "in_progress"
                : null
          }
          repeatCount={history?.occurrences.length ?? 0}
          onUpdated={() => {
            void reload();
          }}
        />
      ) : null}

      {/* KOInsight / KOReader-inspired Reading Analytics (strictly over real recorded data) */}
      <WorkDetailSection
        title={t("readingAnalyticsTitle", {
          defaultValue: "Reading sessions & analytics",
        })}
        rule
      >
        {analytics && analytics.totalSessionsCount > 0 ? (
          <>
            <div className={styles.analyticsGrid}>
              <div className={styles.analyticsStatCard}>
                <span className={styles.analyticsStatLabel}>
                  {t("analyticsTotalTime", {
                    defaultValue: "Active reading time",
                  })}
                </span>
                <span className={styles.analyticsStatValue}>
                  {formatDuration(analytics.totalActiveSeconds)}
                </span>
                <span className={styles.analyticsStatSub}>
                  {t("analyticsActiveDays", {
                    defaultValue: "Across {{count}} active day(s)",
                    count: analytics.activeDaysCount,
                  })}
                </span>
              </div>

              <div className={styles.analyticsStatCard}>
                <span className={styles.analyticsStatLabel}>
                  {t("analyticsSessions", { defaultValue: "Reading sessions" })}
                </span>
                <span className={styles.analyticsStatValue}>
                  {analytics.qualifiedSessionsCount}
                </span>
                <span className={styles.analyticsStatSub}>
                  {t("analyticsTotalRecorded", {
                    defaultValue: "{{count}} total recorded",
                    count: analytics.totalSessionsCount,
                  })}
                </span>
              </div>

              <div className={styles.analyticsStatCard}>
                <span className={styles.analyticsStatLabel}>
                  {t("analyticsAvgSession", {
                    defaultValue: "Average session",
                  })}
                </span>
                <span className={styles.analyticsStatValue}>
                  {analytics.averageSessionSeconds != null
                    ? formatDuration(analytics.averageSessionSeconds)
                    : "—"}
                </span>
                {analytics.longestSessionSeconds != null && (
                  <span className={styles.analyticsStatSub}>
                    {t("analyticsLongest", {
                      defaultValue: "Longest: {{duration}}",
                      duration: formatDuration(analytics.longestSessionSeconds),
                    })}
                  </span>
                )}
              </div>

              <div className={styles.analyticsStatCard}>
                <span className={styles.analyticsStatLabel}>
                  {t("analyticsCurrentState", {
                    defaultValue: "Current progress",
                  })}
                </span>
                <span className={styles.analyticsStatValue}>
                  {pct != null ? `${pct}%` : statusLabel}
                </span>
                <span className={styles.analyticsStatSub}>
                  {book.readingState.activeRepresentationLabel ?? statusLabel}
                </span>
              </div>
            </div>

            <ul className={styles.sessionList}>
              {analytics.sessions.map((session) => {
                const startPct =
                  session.startProgression != null
                    ? Math.round(session.startProgression * 100)
                    : null;
                const endPct =
                  session.endProgression != null
                    ? Math.round(session.endProgression * 100)
                    : null;
                const deltaPct =
                  startPct != null && endPct != null ? endPct - startPct : null;
                const isHistorical =
                  session.representationStatus != null &&
                  session.representationStatus !== "active";

                return (
                  <li key={session.id} className={styles.sessionCard}>
                    <div className={styles.sessionCardHeader}>
                      <strong>
                        {new Date(session.startedAt).toLocaleString()}
                      </strong>
                      <div className={styles.repCardTitleGroup}>
                        {session.representationFormat && (
                          <Badge role="accent" variant="soft">
                            {session.representationFormat.toUpperCase()}
                          </Badge>
                        )}
                        {isHistorical && (
                          <Tag role="warning" variant="soft">
                            {session.representationStatus}
                          </Tag>
                        )}
                        <Tag role="neutral" variant="outline">
                          {formatDuration(session.activeDuration)}
                        </Tag>
                      </div>
                    </div>
                    <div className={styles.sessionCardMeta}>
                      <span>{session.status}</span>
                      {startPct != null && endPct != null && (
                        <span>
                          {startPct}% → {endPct}%
                          {deltaPct != null && deltaPct > 0
                            ? ` (+${deltaPct}%)`
                            : ""}
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <Notice
            tone="info"
            title={t("analyticsNoSessionsTitle", {
              defaultValue: "No reading sessions recorded yet",
            })}
          >
            {t("analyticsNoSessionsBody", {
              defaultValue:
                "Reading time, session duration, and progression pace appear here once you read this book in the reader or log reading occurrences.",
            })}
          </Notice>
        )}
      </WorkDetailSection>

      <WorkDetailSection label={t("tabHistory")} rule>
        <dl className={styles.metadataPrimary}>
          <dt>{t("rate")}</dt>
          <dd>
            {rating != null ? (
              <span
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.25rem",
                }}
              >
                <Icon icon={UiStarFilledIcon} size="sm" /> {rating} / 5
              </span>
            ) : (
              "—"
            )}
          </dd>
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
        {canWrite && (
          <form
            className={styles.readingState}
            onSubmit={(event) => {
              event.preventDefault();
              void saveStatus();
            }}
          >
            <FormField
              label={t("filterReadingState")}
              htmlFor="history-reading-status"
            >
              <Select
                id="history-reading-status"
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
              </Select>
            </FormField>
            <div>
              <Button type="submit" variant="primary" disabled={saving}>
                {t("save")}
              </Button>
            </div>
          </form>
        )}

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

        {canWrite && (
          <form
            className={styles.readingState}
            onSubmit={(e) => void savePosition(e)}
          >
            <h3 className={styles.sectionTitle}>{t("manualProgress")}</h3>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(12rem, 1fr))",
                gap: "var(--space-3)",
              }}
            >
              <FormField
                label={t("manualPositionKind")}
                htmlFor="manual-pos-kind"
              >
                <Select
                  id="manual-pos-kind"
                  value={positionKind}
                  onChange={(event) =>
                    setPositionKind(event.target.value as ManualPositionKind)
                  }
                >
                  <option value="page">{t("manualPage")}</option>
                  <option value="chapter">{t("manualChapter")}</option>
                  <option value="percentage">{t("manualPercentage")}</option>
                </Select>
              </FormField>

              {positionKind === "page" && (
                <>
                  <FormField
                    label={t("manualPage")}
                    htmlFor="manual-pos-page"
                    required
                  >
                    <Input
                      id="manual-pos-page"
                      type="number"
                      min={1}
                      value={positionValue}
                      onChange={(event) => setPositionValue(event.target.value)}
                      required
                    />
                  </FormField>
                  <FormField
                    label={t("manualTotalPages")}
                    htmlFor="manual-pos-total-pages"
                  >
                    <Input
                      id="manual-pos-total-pages"
                      type="number"
                      min={1}
                      value={totalPages}
                      onChange={(event) => setTotalPages(event.target.value)}
                    />
                  </FormField>
                </>
              )}

              {positionKind === "chapter" && (
                <FormField
                  label={t("manualChapter")}
                  htmlFor="manual-pos-chapter"
                  required
                >
                  <Input
                    id="manual-pos-chapter"
                    value={positionValue}
                    onChange={(event) => setPositionValue(event.target.value)}
                    required
                  />
                </FormField>
              )}

              {positionKind === "percentage" && (
                <FormField
                  label={t("manualPercentage")}
                  htmlFor="manual-pos-pct"
                  required
                >
                  <Input
                    id="manual-pos-pct"
                    type="number"
                    min={0}
                    max={100}
                    step="any"
                    value={positionValue}
                    onChange={(event) => setPositionValue(event.target.value)}
                    required
                  />
                </FormField>
              )}

              {book.manifestations.length > 0 && (
                <FormField
                  label={t("physicalManifestation")}
                  htmlFor="manual-pos-edition"
                >
                  <Select
                    id="manual-pos-edition"
                    value={manifestationId}
                    onChange={(event) => setManifestationId(event.target.value)}
                  >
                    <option value="">{t("editionUnknown")}</option>
                    {book.manifestations.map((manifestation) => (
                      <option key={manifestation.id} value={manifestation.id}>
                        {manifestation.label || t("editionUnknown")}
                      </option>
                    ))}
                  </Select>
                </FormField>
              )}

              <FormField
                label={t("manualSourceKey")}
                htmlFor="manual-pos-source"
              >
                <Input
                  id="manual-pos-source"
                  value={positionSourceKey}
                  onChange={(event) => setPositionSourceKey(event.target.value)}
                  maxLength={256}
                />
              </FormField>
            </div>
            <div>
              <Button type="submit" variant="primary" disabled={saving}>
                {t("savePosition")}
              </Button>
            </div>
          </form>
        )}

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
    </div>
  );
}
