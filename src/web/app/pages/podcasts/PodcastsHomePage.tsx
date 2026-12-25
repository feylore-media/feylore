import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type {
  PodcastContinueListeningItem,
  PodcastEpisodeListItem,
  PodcastShowListItem,
} from "@shared/podcasts";
import type { PlaybackManifest } from "@shared/playback";
import { api } from "../../api";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { AlbumCover } from "../../../components/music/AlbumCover";
import { Button, ButtonLink } from "../../../components/primitives";
import { EmptyState, LoadingState } from "../../../components/states";
import { Icon } from "../../../components/icons/Icon";
import {
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
  UiTrashIcon,
} from "../../../components/icons/ui-icons";
import { podcastEpisodePath, podcastShowPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";

function formatDuration(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m} min`;
  return `${s}s`;
}

export function PodcastsHomePage() {
  const { playManifest, state: playbackState, pause, resume } = usePlayback();
  const [shows, setShows] = useState<PodcastShowListItem[]>([]);
  const [continueItems, setContinueItems] = useState<
    PodcastContinueListeningItem[]
  >([]);
  const [inboxItems, setInboxItems] = useState<PodcastEpisodeListItem[]>([]);
  const [queueItems, setQueueItems] = useState<PodcastEpisodeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [showsRes, contRes, inboxRes, queueRes] = await Promise.all([
        api<{ data: PodcastShowListItem[] }>("/podcasts?limit=24").catch(() => ({
          data: [],
        })),
        api<{ data: PodcastContinueListeningItem[] }>(
          "/podcasts/continue-listening",
        ).catch(() => ({ data: [] })),
        api<{ data: PodcastEpisodeListItem[] }>(
          "/podcasts/inbox?status=inbox&limit=8",
        ).catch(() => ({ data: [] })),
        api<{ data: PodcastEpisodeListItem[] }>("/podcasts/queue").catch(() => ({
          data: [],
        })),
      ]);
      setShows(showsRes.data ?? []);
      setContinueItems(contRes.data ?? []);
      setInboxItems(inboxRes.data ?? []);
      setQueueItems(queueRes.data ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function playEpisode(ep: {
    id: string;
    showSlug?: string;
    slug: string;
    prepareStatus: string;
    representationId?: string;
  }) {
    if (
      isActivePlaybackSubject(playbackState, "podcast_episode", ep.id) &&
      playbackState.status === "playing"
    ) {
      pause();
      return;
    }
    if (
      isActivePlaybackSubject(playbackState, "podcast_episode", ep.id) &&
      playbackState.status === "paused"
    ) {
      resume();
      return;
    }
    setBusyId(ep.id);
    setStatusMsg(null);
    try {
      let repId = ep.representationId;
      if (!repId && ep.showSlug) {
        const prep = await api<{
          data: { prepareStatus: string; representationId?: string; prepareError?: string };
        }>(`/podcasts/${ep.showSlug}/episodes/${ep.slug}/prepare`, {
          method: "POST",
        });
        repId = prep.data.representationId;
        if (!repId) {
          setStatusMsg(prep.data.prepareError ?? "Could not prepare episode.");
          return;
        }
      }
      if (!repId) return;
      const mf = await api<{ data: PlaybackManifest }>(
        `/representations/${repId}/playback`,
      );
      await playManifest({ ...mf.data, sessionMode: "persistent" });
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Playback failed");
    } finally {
      setBusyId(null);
    }
  }

  async function enqueueEpisode(epId: string) {
    await api("/podcasts/queue", {
      method: "POST",
      body: JSON.stringify({ episodeId: epId, placement: "end" }),
    });
    setStatusMsg("Added episode to Up Next queue.");
    await loadAll();
  }

  async function removeQueueItem(epId: string) {
    await api(`/podcasts/queue/${epId}`, { method: "DELETE" });
    await loadAll();
  }

  if (loading) return <LoadingState />;

  const liveEpisodes = inboxItems.filter((ep) => ep.liveStatus === "live");
  const hasAny =
    shows.length > 0 || continueItems.length > 0 || inboxItems.length > 0;

  if (!hasAny) {
    return (
      <EmptyState
        title="No podcasts yet"
        detail="Discover shows from Apple Podcasts or Podcast Index, subscribe to a public or private RSS feed, import an OPML file, or create a local show."
        action={
          <ButtonLink to="/podcasts/discover" variant="primary">
            Discover Podcasts
          </ButtonLink>
        }
      />
    );
  }

  return (
    <div className={mx.page}>
      {statusMsg && (
        <div className={mx.statusToast} role="status">
          {statusMsg}
        </div>
      )}

      {liveEpisodes.length > 0 && (
        <section className={mx.section} aria-label="Live broadcasts">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>Live Now</h2>
          </div>
          <div className={mx.cardList}>
            {liveEpisodes.map((ep) => (
              <div key={ep.id} className={mx.itemCard}>
                <div className={mx.itemCardMain}>
                  <div className={mx.badgeRow}>
                    <span className={`${mx.pill} ${mx.pillAccent}`}>LIVE</span>
                    <span className={mx.itemCardTitle}>{ep.title}</span>
                  </div>
                  <span className={mx.itemCardSub}>{ep.showTitle}</span>
                </div>
                {ep.showSlug && (
                  <ButtonLink
                    to={podcastEpisodePath(ep.showSlug, ep.slug)}
                    variant="primary"
                    size="sm"
                  >
                    Open Live Item
                  </ButtonLink>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {continueItems.length > 0 && (
        <section className={mx.section} aria-label="Continue listening">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>Continue Listening</h2>
          </div>
          <ol className={mx.trackList}>
            {continueItems.map((ep, idx) => {
              const isPlaying =
                isActivePlaybackSubject(
                  playbackState,
                  "podcast_episode",
                  ep.id,
                ) && playbackState.status === "playing";
              return (
                <li
                  key={ep.id}
                  className={`${mx.trackRow} ${isPlaying ? mx.trackRowActive : ""}`}
                >
                  <span className={mx.trackNum}>{idx + 1}</span>
                  <div className={mx.trackMain}>
                    <Link
                      to={podcastEpisodePath(ep.showSlug, ep.slug)}
                      className={mx.trackTitle}
                      style={{ textDecoration: "none" }}
                    >
                      {ep.title}
                    </Link>
                    <span className={mx.trackSub}>
                      {ep.showTitle}
                      {ep.positionSeconds
                        ? ` · ${Math.floor(ep.positionSeconds / 60)}m listened`
                        : ""}
                    </span>
                  </div>
                  <span className={mx.trackDuration}>
                    {formatDuration(ep.durationSeconds)}
                  </span>
                  <div className={mx.trackActions}>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      iconOnly
                      disabled={busyId === ep.id}
                      aria-label={isPlaying ? `Pause ${ep.title}` : `Resume ${ep.title}`}
                      onClick={() => void playEpisode(ep)}
                    >
                      <Icon icon={isPlaying ? UiPauseIcon : UiPlayIcon} size="sm" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {queueItems.length > 0 && (
        <section className={mx.section} aria-label="Up Next queue">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>Up Next ({queueItems.length})</h2>
          </div>
          <ol className={mx.trackList}>
            {queueItems.slice(0, 6).map((ep, idx) => (
              <li key={ep.id} className={mx.trackRow}>
                <span className={mx.trackNum}>{idx + 1}</span>
                <div className={mx.trackMain}>
                  <Link
                    to={
                      ep.showSlug
                        ? podcastEpisodePath(ep.showSlug, ep.slug)
                        : "/podcasts/inbox"
                    }
                    className={mx.trackTitle}
                    style={{ textDecoration: "none" }}
                  >
                    {ep.title}
                  </Link>
                  <span className={mx.trackSub}>{ep.showTitle}</span>
                </div>
                <span className={mx.trackDuration}>
                  {formatDuration(ep.durationSeconds)}
                </span>
                <div className={mx.trackActions}>
                  <Button
                    type="button"
                    size="sm"
                    iconOnly
                    disabled={busyId === ep.id}
                    aria-label={`Play ${ep.title}`}
                    onClick={() => void playEpisode(ep)}
                  >
                    <Icon icon={UiPlayIcon} size="sm" />
                  </Button>
                  <Button
                    type="button"
                    variant="subtle"
                    size="sm"
                    iconOnly
                    aria-label={`Remove ${ep.title} from Up Next`}
                    onClick={() => void removeQueueItem(ep.id)}
                  >
                    <Icon icon={UiTrashIcon} size="sm" />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {inboxItems.length > 0 && (
        <section className={mx.section} aria-label="Latest in inbox">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>New Episodes</h2>
            <Link to="/podcasts/inbox" className={mx.breadcrumbLink}>
              Open Inbox
            </Link>
          </div>
          <ol className={mx.trackList}>
            {inboxItems.slice(0, 6).map((ep, idx) => (
              <li key={ep.id} className={mx.trackRow}>
                <span className={mx.trackNum}>{idx + 1}</span>
                <div className={mx.trackMain}>
                  <Link
                    to={
                      ep.showSlug
                        ? podcastEpisodePath(ep.showSlug, ep.slug)
                        : "/podcasts/inbox"
                    }
                    className={mx.trackTitle}
                    style={{ textDecoration: "none" }}
                  >
                    {ep.title}
                  </Link>
                  <span className={mx.trackSub}>
                    {ep.showTitle}
                    {ep.publishedAt
                      ? ` · ${ep.publishedAt.slice(0, 10)}`
                      : ""}
                    {ep.hasTranscript ? " · Transcript" : ""}
                    {ep.hasChapters ? " · Chapters" : ""}
                  </span>
                </div>
                <span className={mx.trackDuration}>
                  {formatDuration(ep.durationSeconds)}
                </span>
                <div className={mx.trackActions}>
                  <Button
                    type="button"
                    size="sm"
                    iconOnly
                    disabled={busyId === ep.id}
                    aria-label={`Play ${ep.title}`}
                    onClick={() => void playEpisode(ep)}
                  >
                    <Icon icon={UiPlayIcon} size="sm" />
                  </Button>
                  <Button
                    type="button"
                    variant="subtle"
                    size="sm"
                    iconOnly
                    aria-label={`Add ${ep.title} to Up Next`}
                    onClick={() => void enqueueEpisode(ep.id)}
                  >
                    <Icon icon={UiQueueIcon} size="sm" />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      {shows.length > 0 && (
        <section className={mx.section} aria-label="Subscribed shows">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>Your Shows ({shows.length})</h2>
            <Link to="/podcasts/shows" className={mx.breadcrumbLink}>
              Manage shows
            </Link>
          </div>
          <div className={mx.albumRow}>
            {shows.slice(0, 12).map((show) => (
              <Link
                key={show.id}
                to={podcastShowPath(show.slug)}
                style={{
                  textDecoration: "none",
                  color: "inherit",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                }}
              >
                <AlbumCover coverFileId={show.coverFileId ?? null} title={show.title} />
                <div style={{ fontWeight: 600, fontSize: "0.875rem" }}>
                  {show.title}
                </div>
                <div style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}>
                  {[
                    show.author,
                    show.showType === "serial" ? "Serial" : null,
                    show.isPrivate ? "Private" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
