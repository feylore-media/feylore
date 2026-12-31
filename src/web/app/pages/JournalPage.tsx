import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { ContentVisibility } from "@shared/consumption";
import { api, formatApiError } from "../api";
import { Button, Input, Select } from "../../components/primitives";
import { Notice, Tab, TabList, TabPanel, Tabs, Tag } from "../../components/ui";
import { EmptyState, LoadingState } from "../../components/states";
import { ActivityHeatmapSidebar } from "../../components/journal/ActivityHeatmapSidebar";
import { ConsumptionHistoryTimeline } from "../../components/journal/ConsumptionHistoryTimeline";
import { JournalComposerDialog } from "../../components/journal/JournalComposerDialog";
import {
  formatMediaLabel,
  formatSourceLabel,
  type ConsumptionSessionItem,
  type JournalProjectionItem,
  type OverlapSafeDurationSummary,
  type SessionSummaryResponse,
} from "../../components/journal/types";
import styles from "../../components/journal/journal.module.css";

type JournalPageTab =
  "history" | "entries" | "quotes" | "bookmarks" | "reviews";

const TAB_VALUES: JournalPageTab[] = [
  "history",
  "entries",
  "quotes",
  "bookmarks",
  "reviews",
];

export function JournalPage() {
  const { tab: routeTab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const activeTab: JournalPageTab = TAB_VALUES.includes(
    routeTab as JournalPageTab,
  )
    ? (routeTab as JournalPageTab)
    : "history";

  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [mediaFilter, setMediaFilter] = useState("");
  const [includeDismissed, setIncludeDismissed] = useState(false);

  const [sessions, setSessions] = useState<ConsumptionSessionItem[]>([]);
  const [sessionSummary, setSessionSummary] =
    useState<OverlapSafeDurationSummary | null>(null);
  const [heatmapSummary, setHeatmapSummary] =
    useState<SessionSummaryResponse | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(true);

  const [entries, setEntries] = useState<JournalProjectionItem[]>([]);
  const [entriesTotal, setEntriesTotal] = useState(0);
  const [entriesHasMore, setEntriesHasMore] = useState(false);
  const [entriesOffset, setEntriesOffset] = useState(0);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [entryWorkType, setEntryWorkType] = useState("");
  const [entryVisibility, setEntryVisibility] = useState("");
  const [entrySearch, setEntrySearch] = useState("");

  const [composerOpen, setComposerOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    setSessionsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (mediaFilter) params.set("mediaType", mediaFilter);
      if (includeDismissed) params.set("includeDismissed", "true");
      params.set("limit", "100");

      const sumParams = new URLSearchParams({
        year: String(year),
        month: String(month),
      });

      const [sessRes, sumRes] = await Promise.all([
        api<{
          data: ConsumptionSessionItem[];
          summary: OverlapSafeDurationSummary;
        }>(`/sessions?${params.toString()}`),
        api<{ data: SessionSummaryResponse }>(
          `/sessions/summary?${sumParams.toString()}`,
        ),
      ]);
      setSessions(sessRes.data);
      setSessionSummary(sessRes.summary);
      setHeatmapSummary(sumRes.data);
    } catch (err) {
      setError(formatApiError(err, "Could not load consumption history."));
    } finally {
      setSessionsLoading(false);
    }
  }, [mediaFilter, includeDismissed, year, month]);

  const loadEntries = useCallback(async () => {
    if (activeTab === "history") return;
    setEntriesLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (activeTab === "quotes") params.set("kind", "quote");
      else if (activeTab === "bookmarks") params.set("kind", "bookmark");
      else if (activeTab === "reviews") params.set("kind", "review");
      if (entryWorkType) params.set("workType", entryWorkType);
      if (entryVisibility) params.set("visibility", entryVisibility);
      if (entrySearch.trim()) params.set("search", entrySearch.trim());
      params.set("limit", "40");
      params.set("offset", String(entriesOffset));

      const res = await api<{
        data: JournalProjectionItem[];
        total: number;
        hasMore: boolean;
      }>(`/journal/entries?${params.toString()}`);
      setEntries(res.data);
      setEntriesTotal(res.total);
      setEntriesHasMore(res.hasMore);
    } catch (err) {
      setError(formatApiError(err, "Could not load journal entries."));
    } finally {
      setEntriesLoading(false);
    }
  }, [activeTab, entryWorkType, entryVisibility, entrySearch, entriesOffset]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries]);

  async function updateEntryVisibility(
    entryId: string,
    visibility: ContentVisibility,
  ) {
    try {
      await api(`/journal/entries/${entryId}`, {
        method: "PATCH",
        body: JSON.stringify({ visibility }),
      });
      await loadEntries();
    } catch (err) {
      setError(formatApiError(err, "Could not update entry visibility."));
    }
  }

  async function deleteEntry(entryId: string) {
    try {
      await api(`/journal/entries/${entryId}`, { method: "DELETE" });
      await loadEntries();
    } catch (err) {
      setError(formatApiError(err, "Could not delete entry."));
    }
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "var(--space-4)",
      }}
    >
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "var(--space-3)",
          flexWrap: "wrap",
        }}
      >
        <div>
          <h1 style={{ margin: 0 }}>Journal</h1>
          <p
            style={{
              margin: "4px 0 0",
              color: "var(--color-text-muted)",
              fontSize: "var(--font-size-sm)",
            }}
          >
            Your consumption history, notes, quotes, bookmarks, and reviews
            across all media.
          </p>
        </div>
        <Button variant="primary" onClick={() => setComposerOpen(true)}>
          + New entry
        </Button>
      </header>

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <Tabs
        selectedKey={activeTab}
        onSelectionChange={(key) => {
          const next = String(key) as JournalPageTab;
          setEntriesOffset(0);
          navigate(next === "history" ? "/journal" : `/journal/${next}`);
        }}
      >
        <TabList aria-label="Journal sections">
          <Tab id="history">History</Tab>
          <Tab id="entries">Entries</Tab>
          <Tab id="quotes">Quotes</Tab>
          <Tab id="bookmarks">Bookmarks</Tab>
          <Tab id="reviews">Reviews</Tab>
        </TabList>

        <TabPanel id="history">
          {sessionsLoading && sessions.length === 0 ? (
            <LoadingState />
          ) : (
            <div className={styles.journalLayout}>
              <ConsumptionHistoryTimeline
                sessions={sessions}
                summary={sessionSummary}
                timezone={heatmapSummary?.timezone ?? "UTC"}
                selectedDate={selectedDate}
                mediaFilter={mediaFilter}
                includeDismissed={includeDismissed}
                onMediaFilterChange={setMediaFilter}
                onIncludeDismissedChange={setIncludeDismissed}
                onRefresh={() => void loadHistory()}
              />
              <ActivityHeatmapSidebar
                summary={heatmapSummary}
                year={year}
                month={month}
                selectedDate={selectedDate}
                onYearChange={(y) => {
                  setYear(y);
                  setSelectedDate(null);
                }}
                onMonthSelect={setMonth}
                onDateSelect={setSelectedDate}
              />
            </div>
          )}
        </TabPanel>

        {(["entries", "quotes", "bookmarks", "reviews"] as const).map(
          (tabId) => (
            <TabPanel key={tabId} id={tabId}>
              <div
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-4)",
                }}
              >
                <div className={styles.filterRow}>
                  <Input
                    value={entrySearch}
                    onChange={(e) => {
                      setEntriesOffset(0);
                      setEntrySearch(e.target.value);
                    }}
                    placeholder="Search entries, quotes, or work titles..."
                    style={{ minWidth: "240px", flex: "1 1 240px" }}
                    aria-label="Search journal entries"
                  />
                  <Select
                    aria-label="Filter by media type"
                    value={entryWorkType}
                    onChange={(e) => {
                      setEntriesOffset(0);
                      setEntryWorkType(e.target.value);
                    }}
                  >
                    <option value="">All works &amp; standalone</option>
                    <option value="book">Books</option>
                    <option value="audiobook">Audiobooks</option>
                    <option value="comic">Comics</option>
                    <option value="movie">Movies</option>
                    <option value="tv_episode">TV</option>
                    <option value="podcast_episode">Podcasts</option>
                    <option value="album">Music</option>
                  </Select>
                  <Select
                    aria-label="Filter by privacy"
                    value={entryVisibility}
                    onChange={(e) => {
                      setEntriesOffset(0);
                      setEntryVisibility(e.target.value);
                    }}
                  >
                    <option value="">All visibility</option>
                    <option value="private">Private</option>
                    <option value="followers">Followers</option>
                    <option value="app">App</option>
                  </Select>
                </div>

                {entriesLoading ? (
                  <LoadingState />
                ) : entries.length === 0 ? (
                  <EmptyState
                    title="No matching entries"
                    detail="Create a standalone note or capture quotes, highlights, and bookmarks while reading or listening."
                  />
                ) : (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "var(--space-3)",
                    }}
                  >
                    {entries.map((item) => (
                      <article
                        key={`${item.kind}-${item.id}`}
                        className={styles.entryCard}
                      >
                        <div className={styles.entryHeader}>
                          <div className={styles.entryMeta}>
                            <Tag role="accent">{item.kind}</Tag>
                            {item.workType ? (
                              <Tag role="neutral">
                                {formatMediaLabel(item.workType)}
                              </Tag>
                            ) : (
                              <Tag role="neutral">Standalone</Tag>
                            )}
                            {item.workSnapshot?.title ? (
                              <strong>{item.workSnapshot.title}</strong>
                            ) : item.title ? (
                              <strong>{item.title}</strong>
                            ) : null}
                            <Tag role="neutral">
                              {formatSourceLabel(item.sourceType)}
                            </Tag>
                            <span>
                              {new Date(item.createdAt).toLocaleDateString()}
                            </span>
                          </div>

                          {(item.kind === "note" ||
                            item.kind === "quote" ||
                            item.kind === "highlight") && (
                            <div
                              style={{
                                display: "flex",
                                gap: "var(--space-2)",
                                alignItems: "center",
                              }}
                            >
                              <Select
                                aria-label="Entry visibility"
                                value={item.visibility}
                                onChange={(e) =>
                                  void updateEntryVisibility(
                                    item.id,
                                    e.target.value as ContentVisibility,
                                  )
                                }
                              >
                                <option value="private">Private</option>
                                <option value="followers">Followers</option>
                                <option value="app">App</option>
                              </Select>
                              <Button
                                variant="subtle"
                                size="sm"
                                onClick={() => void deleteEntry(item.id)}
                              >
                                Delete
                              </Button>
                            </div>
                          )}
                        </div>

                        {item.kind === "quote" ? (
                          <blockquote className={styles.entryQuote}>
                            {item.content}
                          </blockquote>
                        ) : item.content ? (
                          <p style={{ margin: 0 }}>{item.content}</p>
                        ) : null}

                        {item.note ? (
                          <p
                            style={{
                              margin: 0,
                              fontSize: "var(--font-size-sm)",
                              color: "var(--color-text-muted)",
                            }}
                          >
                            {item.note}
                          </p>
                        ) : null}
                      </article>
                    ))}

                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                    >
                      <span
                        style={{
                          fontSize: "var(--font-size-xs)",
                          color: "var(--color-text-muted)",
                        }}
                      >
                        Showing {entriesOffset + 1}–
                        {entriesOffset + entries.length} of {entriesTotal}
                      </span>
                      <div style={{ display: "flex", gap: "var(--space-2)" }}>
                        <Button
                          variant="subtle"
                          size="sm"
                          disabled={entriesOffset === 0}
                          onClick={() =>
                            setEntriesOffset((o) => Math.max(0, o - 40))
                          }
                        >
                          Previous
                        </Button>
                        <Button
                          variant="subtle"
                          size="sm"
                          disabled={!entriesHasMore}
                          onClick={() => setEntriesOffset((o) => o + 40)}
                        >
                          Next
                        </Button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </TabPanel>
          ),
        )}
      </Tabs>

      <JournalComposerDialog
        open={composerOpen}
        onOpenChange={setComposerOpen}
        defaultKind={activeTab === "quotes" ? "quote" : "note"}
        onSaved={() => {
          void loadEntries();
          void loadHistory();
        }}
      />
    </div>
  );
}
