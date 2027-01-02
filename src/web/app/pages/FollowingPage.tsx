import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { CalendarSubNav } from "../../components/calendar/CalendarSubNav";
import { CalendarCover } from "../../components/calendar/CalendarCover";
import { Button, Switch } from "../../components/primitives";
import { Badge } from "../../components/ui";
import { ErrorState, LoadingState } from "../../components/states";
import { api } from "../api";
import styles from "../../components/calendar/calendar.module.css";

interface FollowedEntry {
  id: string;
  subjectType: string;
  subjectId: string;
  title: string;
  subtitle: string | null;
  href: string;
  artworkFileId: string | null;
  showInCalendar: boolean;
  showInUpcoming: boolean;
  notifyReleases: boolean;
  notifyEvents: boolean;
  releaseTypes: string[] | null;
}

const TYPE_LABELS: Record<string, string> = {
  person: "Creator / Person",
  book_series: "Book Series",
  audiobook_series: "Audiobook Series",
  comic_series: "Comic Series",
  tv_show: "TV Show",
  music_artist: "Music Artist",
  podcast_show: "Podcast",
  work: "Work",
  universe: "Universe",
  shelf: "Shelf",
  live_tv_channel: "Live TV Channel",
  feylore_channel: "Feylore Channel",
  club: "Club",
};

export function FollowingPage() {
  const [items, setItems] = useState<FollowedEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data: FollowedEntry[] }>("/following");
      setItems(res.data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load followed subjects",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function patchItem(
    item: FollowedEntry,
    patch: Partial<
      Pick<
        FollowedEntry,
        "showInCalendar" | "showInUpcoming" | "notifyReleases" | "notifyEvents"
      >
    >,
  ) {
    setItems((prev) =>
      prev.map((row) => (row.id === item.id ? { ...row, ...patch } : row)),
    );
    await api(
      `/following/${encodeURIComponent(item.subjectType)}/${encodeURIComponent(item.subjectId)}`,
      {
        method: "PUT",
        body: JSON.stringify(patch),
      },
    );
  }

  async function unfollow(item: FollowedEntry) {
    setItems((prev) => prev.filter((row) => row.id !== item.id));
    await api(
      `/following/${encodeURIComponent(item.subjectType)}/${encodeURIComponent(item.subjectId)}`,
      { method: "DELETE" },
    );
  }

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Following</h1>
        <p className={styles.pageSubtitle}>
          Manage creators, series, shows, artists, and channels driving your
          Calendar, Upcoming releases, and notifications.
        </p>
      </div>

      <CalendarSubNav />

      {error && <ErrorState message={error} onRetry={() => void load()} />}
      {loading && items.length === 0 ? (
        <LoadingState />
      ) : items.length === 0 ? (
        <p className={styles.pageSubtitle}>
          You are not following any creators, series, or channels yet. Visit any
          creator, series, or show page to follow upcoming releases.
        </p>
      ) : (
        <ul className={styles.events}>
          {items.map((item) => (
            <li
              key={item.id}
              className={styles.eventRow}
              style={{
                justifyContent: "space-between",
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <CalendarCover
                artworkFileId={item.artworkFileId}
                title={item.title}
                size="list"
              />
              <div className={styles.eventBody}>
                <div className={styles.eventTop}>
                  <Badge variant="soft">
                    {item.subtitle ??
                      TYPE_LABELS[item.subjectType] ??
                      item.subjectType}
                  </Badge>
                </div>
                <Link to={item.href} className={styles.eventTitle}>
                  {item.title}
                </Link>
              </div>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: "1rem",
                  alignItems: "center",
                }}
              >
                <Switch
                  isSelected={item.showInCalendar}
                  onChange={(v) => void patchItem(item, { showInCalendar: v })}
                >
                  Calendar
                </Switch>
                <Switch
                  isSelected={item.showInUpcoming}
                  onChange={(v) => void patchItem(item, { showInUpcoming: v })}
                >
                  Upcoming
                </Switch>
                <Switch
                  isSelected={item.notifyReleases}
                  onChange={(v) => void patchItem(item, { notifyReleases: v })}
                >
                  Release alerts
                </Switch>
                <Switch
                  isSelected={item.notifyEvents}
                  onChange={(v) => void patchItem(item, { notifyEvents: v })}
                >
                  Events
                </Switch>
                <Button
                  type="button"
                  size="sm"
                  variant="subtle"
                  onClick={() => void unfollow(item)}
                >
                  Unfollow
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
