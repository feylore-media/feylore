import { useMemo, useState } from "react";
import { api, formatApiError } from "../../app/api";
import { Button, Input, Select, TextArea } from "../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Notice,
  Tag,
} from "../ui";
import { EmptyState } from "../states";
import {
  formatClockTime,
  formatDurationShort,
  formatMediaLabel,
  formatPercentRange,
  formatSourceLabel,
  type ConsumptionSessionItem,
  type OverlapSafeDurationSummary,
} from "./types";
import styles from "./journal.module.css";

export interface ConsumptionHistoryTimelineProps {
  sessions: ConsumptionSessionItem[];
  summary?: OverlapSafeDurationSummary | null;
  timezone?: string;
  selectedDate?: string | null;
  mediaFilter: string;
  includeDismissed: boolean;
  onMediaFilterChange: (value: string) => void;
  onIncludeDismissedChange: (value: boolean) => void;
  onRefresh: () => void;
}

function dayKeyInTz(iso: string, timezone: string): string {
  try {
    const d = new Date(iso);
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return iso.slice(0, 10);
  }
}

function formatDayHeading(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  if (!y || !m || !d) return dayKey;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function ConsumptionHistoryTimeline({
  sessions,
  summary = null,
  timezone = "UTC",
  selectedDate = null,
  mediaFilter,
  includeDismissed,
  onMediaFilterChange,
  onIncludeDismissedChange,
  onRefresh,
}: ConsumptionHistoryTimelineProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Manual session dialog
  const [manualOpen, setManualOpen] = useState(false);
  const [manualMediaType, setManualMediaType] = useState("books");
  const [manualWorkType, setManualWorkType] = useState("book");
  const [manualWorkId, setManualWorkId] = useState("");
  const [manualWorkTitle, setManualWorkTitle] = useState("");
  const [manualMinutes, setManualMinutes] = useState("30");
  const [manualNotes, setManualNotes] = useState("");
  const [manualCompleted, setManualCompleted] = useState(false);

  // Edit session dialog
  const [editing, setEditing] = useState<ConsumptionSessionItem | null>(null);
  const [editMinutes, setEditMinutes] = useState("");
  const [editNotes, setEditNotes] = useState("");

  const visibleSessions = useMemo(() => {
    if (!selectedDate) return sessions;
    return sessions.filter(
      (item) => dayKeyInTz(item.session.startedAt, timezone) === selectedDate,
    );
  }, [sessions, selectedDate, timezone]);

  const dayGroups = useMemo(() => {
    const groups = new Map<
      string,
      { dayKey: string; items: ConsumptionSessionItem[]; totalSeconds: number }
    >();
    for (const item of visibleSessions) {
      const key = dayKeyInTz(item.session.startedAt, timezone);
      const group = groups.get(key) ?? {
        dayKey: key,
        items: [],
        totalSeconds: 0,
      };
      group.items.push(item);
      if (!item.session.dismissedAt) {
        group.totalSeconds += item.session.activeDurationSeconds ?? 0;
      }
      groups.set(key, group);
    }
    return [...groups.values()].sort((a, b) =>
      b.dayKey.localeCompare(a.dayKey),
    );
  }, [visibleSessions, timezone]);

  function toggleSelect(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function runSessionAction(
    id: string,
    url: string,
    method: "POST" | "PATCH" | "DELETE",
    body?: unknown,
  ) {
    setBusyId(id);
    setActionError(null);
    try {
      await api(url, {
        method,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      setSelectedIds((prev) => prev.filter((x) => x !== id));
      onRefresh();
    } catch (err) {
      setActionError(formatApiError(err, "Session action failed."));
    } finally {
      setBusyId(null);
    }
  }

  async function handleMergeSelected() {
    if (selectedIds.length < 2) return;
    setBusyId("merge");
    setActionError(null);
    try {
      await api("/sessions/merge", {
        method: "POST",
        body: JSON.stringify({ sessionIds: selectedIds }),
      });
      setSelectedIds([]);
      onRefresh();
    } catch (err) {
      setActionError(formatApiError(err, "Could not merge selected sessions."));
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveManual() {
    if (!manualWorkId.trim()) {
      setActionError("Work ID is required to log a session.");
      return;
    }
    setBusyId("manual");
    setActionError(null);
    try {
      const activeSeconds = Math.max(60, (Number(manualMinutes) || 30) * 60);
      const endedAt = new Date();
      const startedAt = new Date(endedAt.getTime() - activeSeconds * 1000);
      await api("/sessions/manual", {
        method: "POST",
        body: JSON.stringify({
          mediaType: manualMediaType,
          workType: manualWorkType,
          workId: manualWorkId.trim(),
          startedAt: startedAt.toISOString(),
          endedAt: endedAt.toISOString(),
          activeDurationSeconds: activeSeconds,
          completedDuringSession: manualCompleted,
          notes: manualNotes.trim() || null,
          workSnapshot: manualWorkTitle.trim()
            ? { title: manualWorkTitle.trim() }
            : null,
        }),
      });
      setManualOpen(false);
      setManualWorkId("");
      setManualWorkTitle("");
      setManualNotes("");
      onRefresh();
    } catch (err) {
      setActionError(formatApiError(err, "Could not log manual session."));
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveEdit() {
    if (!editing) return;
    setBusyId(editing.session.id);
    setActionError(null);
    try {
      const mins = Number(editMinutes);
      await api(`/sessions/${editing.session.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          activeDurationSeconds: Number.isFinite(mins)
            ? Math.max(0, Math.round(mins * 60))
            : undefined,
          notes: editNotes.trim() || null,
        }),
      });
      setEditing(null);
      onRefresh();
    } catch (err) {
      setActionError(formatApiError(err, "Could not update session."));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={styles.timelineColumn}>
      <div className={styles.filterRow}>
        <Select
          aria-label="Filter by media domain"
          value={mediaFilter}
          onChange={(e) => onMediaFilterChange(e.target.value)}
        >
          <option value="">All media</option>
          <option value="books">Books</option>
          <option value="audiobooks">Audiobooks</option>
          <option value="comics">Comics</option>
          <option value="movies">Movies</option>
          <option value="tv">TV</option>
          <option value="music">Music</option>
          <option value="podcasts">Podcasts</option>
          <option value="live_tv">Live TV</option>
        </Select>

        <Button
          variant={includeDismissed ? "default" : "subtle"}
          size="sm"
          onClick={() => onIncludeDismissedChange(!includeDismissed)}
        >
          {includeDismissed ? "Showing dismissed" : "Show dismissed"}
        </Button>

        {selectedIds.length >= 2 ? (
          <Button
            variant="default"
            size="sm"
            disabled={busyId === "merge"}
            onClick={() => void handleMergeSelected()}
          >
            Merge {selectedIds.length} sessions
          </Button>
        ) : null}

        <Button variant="primary" size="sm" onClick={() => setManualOpen(true)}>
          + Log session
        </Button>
      </div>

      {summary?.hasUncertainOverlap ? (
        <Notice tone="info">
          Some overlapping sessions have aggregate-only timing. Total active
          time is shown as an honest range (
          {formatDurationShort(summary.minTotalActiveSeconds)} to{" "}
          {formatDurationShort(summary.maxTotalActiveSeconds)}).
        </Notice>
      ) : null}

      {actionError ? <Notice tone="danger">{actionError}</Notice> : null}

      {dayGroups.length === 0 ? (
        <EmptyState
          title="No consumption sessions yet"
          detail="Reading, listening, watching, or manually logged sessions will appear in this timeline."
        />
      ) : (
        dayGroups.map((group) => (
          <section key={group.dayKey} className={styles.dayGroup}>
            <header className={styles.dayHeader}>
              <h2 className={styles.dayTitle}>
                {formatDayHeading(group.dayKey)}
              </h2>
              <span className={styles.dayTotal}>
                {formatDurationShort(group.totalSeconds)}
              </span>
            </header>
            <div className={styles.sessionList}>
              {group.items.map((item) => {
                const s = item.session;
                const isExpanded = expandedId === s.id;
                const title =
                  s.workSnapshotJson?.title ??
                  `${formatMediaLabel(s.mediaType)} (${s.workId})`;
                const creator = s.workSnapshotJson?.creators
                  ?.map((c) => c.name)
                  .filter(Boolean)
                  .join(", ");
                const isBusy = busyId === s.id;

                return (
                  <article key={s.id} className={styles.sessionRow}>
                    <div
                      className={styles.sessionMain}
                      role="button"
                      tabIndex={0}
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedId(isExpanded ? null : s.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setExpandedId(isExpanded ? null : s.id);
                        }
                      }}
                    >
                      <span className={styles.sessionTime}>
                        {formatClockTime(s.startedAt)}
                      </span>

                      <div className={styles.sessionArtwork} aria-hidden>
                        {formatMediaLabel(s.mediaType)
                          .slice(0, 2)
                          .toUpperCase()}
                      </div>

                      <div className={styles.sessionWork}>
                        <span className={styles.sessionWorkTitle}>{title}</span>
                        <span className={styles.sessionWorkMeta}>
                          {creator ? <span>{creator}</span> : null}
                          <Tag role="neutral">
                            {formatMediaLabel(s.mediaType)}
                          </Tag>
                          {s.completedDuringSession ? (
                            <Tag role="accent">Finished</Tag>
                          ) : null}
                          {s.provenance === "corrected" ||
                          s.provenance === "manual" ? (
                            <Tag role="neutral">{s.provenance}</Tag>
                          ) : null}
                          {s.dismissedAt ? (
                            <Tag role="warning">Dismissed</Tag>
                          ) : null}
                        </span>
                      </div>

                      <span className={styles.sessionProgress}>
                        {formatPercentRange(
                          s.startingProgress,
                          s.endingProgress,
                        )}
                      </span>

                      <span className={styles.sessionSource}>
                        <span className={styles.sourceDot} aria-hidden />
                        <span>
                          {formatSourceLabel(s.sourceType, s.sourceApp)}
                        </span>
                      </span>

                      <span className={styles.sessionDuration}>
                        {s.activeDurationSeconds != null
                          ? formatDurationShort(s.activeDurationSeconds)
                          : "Unknown"}
                        <span
                          aria-hidden
                          style={{ marginLeft: 6, opacity: 0.6 }}
                        >
                          {isExpanded ? "▴" : "▾"}
                        </span>
                      </span>
                    </div>

                    {isExpanded ? (
                      <div className={styles.sessionExpanded}>
                        <div
                          style={{
                            display: "flex",
                            flexWrap: "wrap",
                            gap: "var(--space-3)",
                            fontSize: "var(--font-size-xs)",
                            color: "var(--color-text-muted)",
                          }}
                        >
                          <span>
                            Precision: <strong>{s.intervalPrecision}</strong>
                          </span>
                          {s.elapsedSeconds != null ? (
                            <span>
                              Elapsed: {formatDurationShort(s.elapsedSeconds)}
                            </span>
                          ) : null}
                          {s.contentDurationConsumedSeconds != null ? (
                            <span>
                              Content consumed:{" "}
                              {formatDurationShort(
                                s.contentDurationConsumedSeconds,
                              )}
                            </span>
                          ) : null}
                          {item.intervals.length > 0 ? (
                            <span>
                              Intervals: {item.intervals.length} (speeds:{" "}
                              {[
                                ...new Set(
                                  item.intervals.map(
                                    (iv) => `${iv.playbackSpeed}x`,
                                  ),
                                ),
                              ].join(", ")}
                              )
                            </span>
                          ) : null}
                        </div>

                        {s.notes ? (
                          <p
                            style={{
                              margin: 0,
                              fontSize: "var(--font-size-sm)",
                            }}
                          >
                            {s.notes}
                          </p>
                        ) : null}

                        <div className={styles.sessionActions}>
                          <Button
                            variant="subtle"
                            size="sm"
                            onClick={() => toggleSelect(s.id)}
                          >
                            {selectedIds.includes(s.id)
                              ? "Unselect for merge"
                              : "Select to merge"}
                          </Button>
                          <Button
                            variant="default"
                            size="sm"
                            disabled={isBusy}
                            onClick={() => {
                              setEditing(item);
                              setEditMinutes(
                                s.activeDurationSeconds != null
                                  ? String(
                                      Math.round(s.activeDurationSeconds / 60),
                                    )
                                  : "",
                              );
                              setEditNotes(s.notes ?? "");
                            }}
                          >
                            Edit
                          </Button>
                          {s.dismissedAt ? (
                            <Button
                              variant="default"
                              size="sm"
                              disabled={isBusy}
                              onClick={() =>
                                void runSessionAction(
                                  s.id,
                                  `/sessions/${s.id}/restore`,
                                  "POST",
                                )
                              }
                            >
                              Restore
                            </Button>
                          ) : (
                            <Button
                              variant="subtle"
                              size="sm"
                              disabled={isBusy}
                              onClick={() =>
                                void runSessionAction(
                                  s.id,
                                  `/sessions/${s.id}/dismiss`,
                                  "POST",
                                  { reason: "User dismissed from timeline" },
                                )
                              }
                            >
                              Dismiss
                            </Button>
                          )}
                          {item.intervals.length >= 2 ? (
                            <Button
                              variant="subtle"
                              size="sm"
                              disabled={isBusy}
                              onClick={() =>
                                void runSessionAction(
                                  s.id,
                                  `/sessions/${s.id}/split`,
                                  "POST",
                                  {
                                    splitAt:
                                      item.intervals[
                                        Math.floor(item.intervals.length / 2)
                                      ]!.startedAt,
                                  },
                                )
                              }
                            >
                              Split
                            </Button>
                          ) : null}
                          <Button
                            variant="subtle"
                            size="sm"
                            disabled={isBusy}
                            onClick={() =>
                              void runSessionAction(
                                s.id,
                                `/sessions/${s.id}`,
                                "DELETE",
                              )
                            }
                          >
                            Delete permanently
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          </section>
        ))
      )}

      {/* Manual session creation dialog */}
      <Dialog open={manualOpen} onOpenChange={setManualOpen}>
        <DialogContent size="default">
          <DialogHeader>
            <DialogTitle>Log Manual Consumption Session</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              <FormField label="Media domain">
                <Select
                  value={manualMediaType}
                  onChange={(e) => {
                    const m = e.target.value;
                    setManualMediaType(m);
                    setManualWorkType(
                      m === "books"
                        ? "book"
                        : m === "audiobooks"
                          ? "audiobook"
                          : m === "comics"
                            ? "comic"
                            : m === "movies"
                              ? "movie"
                              : m === "tv"
                                ? "tv_episode"
                                : m === "podcasts"
                                  ? "podcast_episode"
                                  : "album",
                    );
                  }}
                >
                  <option value="books">Books</option>
                  <option value="audiobooks">Audiobooks</option>
                  <option value="comics">Comics</option>
                  <option value="movies">Movies</option>
                  <option value="tv">TV</option>
                  <option value="podcasts">Podcasts</option>
                  <option value="music">Music</option>
                </Select>
              </FormField>
              <FormField label="Work ID" required>
                <Input
                  value={manualWorkId}
                  onChange={(e) => setManualWorkId(e.target.value)}
                  placeholder="Enter work ID..."
                />
              </FormField>
              <FormField label="Work title (snapshot)">
                <Input
                  value={manualWorkTitle}
                  onChange={(e) => setManualWorkTitle(e.target.value)}
                  placeholder="Optional display title..."
                />
              </FormField>
              <FormField label="Active duration (minutes)">
                <Input
                  type="number"
                  min={1}
                  value={manualMinutes}
                  onChange={(e) => setManualMinutes(e.target.value)}
                />
              </FormField>
              <FormField label="Notes">
                <TextArea
                  rows={2}
                  value={manualNotes}
                  onChange={(e) => setManualNotes(e.target.value)}
                />
              </FormField>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "var(--space-2)",
                }}
              >
                <input
                  type="checkbox"
                  checked={manualCompleted}
                  onChange={(e) => setManualCompleted(e.target.checked)}
                />
                <span>Completed during this session</span>
              </label>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="subtle" onClick={() => setManualOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={busyId === "manual"}
              onClick={() => void handleSaveManual()}
            >
              Save session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit session dialog */}
      <Dialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
      >
        <DialogContent size="default">
          <DialogHeader>
            <DialogTitle>Edit Session</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              <FormField label="Active duration (minutes)">
                <Input
                  type="number"
                  min={0}
                  value={editMinutes}
                  onChange={(e) => setEditMinutes(e.target.value)}
                />
              </FormField>
              <FormField label="Notes">
                <TextArea
                  rows={3}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                />
              </FormField>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="subtle" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              disabled={busyId !== null}
              onClick={() => void handleSaveEdit()}
            >
              Save changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
