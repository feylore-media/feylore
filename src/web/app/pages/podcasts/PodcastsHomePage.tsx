import { useCallback, useEffect, useMemo, useState } from "react";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/Dialog";
import { EmptyState, LoadingState } from "../../../components/states";
import { Icon } from "../../../components/icons/Icon";
import {
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
  UiTrashIcon,
} from "../../../components/icons/ui-icons";
import {
  formatPodcastDuration,
  formatPodcastRemaining,
  progressPercent,
} from "../../../components/podcasts/podcast-format";
import { podcastEpisodePath, podcastShowPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";
import px from "../../../components/podcasts/podcasts-experience.module.css";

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
  const [queueDialogOpen, setQueueDialogOpen] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [showsRes, contRes, inboxRes, queueRes] = await Promise.all([
        api<{ data: PodcastShowListItem[] }>("/podcasts?limit=24").catch(
          () => ({
            data: [],
          }),
        ),
        api<{ data: PodcastContinueListeningItem[] }>(
          "/podcasts/continue-listening",
        ).catch(() => ({ data: [] })),
        api<{ data: PodcastEpisodeListItem[] }>(
          "/podcasts/inbox?status=inbox&limit=16",
        ).catch(() => ({ data: [] })),
        api<{ data: PodcastEpisodeListItem[] }>("/podcasts/queue").catch(
          () => ({
            data: [],
          }),
        ),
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
          data: {
            prepareStatus: string;
            representationId?: string;
            prepareError?: string;
          };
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

  async function playUpNextQueue() {
    if (queueItems.length === 0) return;
    setBusyId("queue-all");
    setStatusMsg(null);
    try {
      let first = true;
      for (const ep of queueItems) {
        let repId = ep.representationId;
        if (!repId && ep.showSlug) {
          const prep = await api<{
            data: { representationId?: string };
          }>(`/podcasts/${ep.showSlug}/episodes/${ep.slug}/prepare`, {
            method: "POST",
          });
          repId = prep.data.representationId;
        }
        if (!repId) continue;
        const mf = await api<{ data: PlaybackManifest }>(
          `/representations/${repId}/playback`,
        );
        await playManifest(
          { ...mf.data, sessionMode: "persistent" },
          { append: !first },
        );
        first = false;
      }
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

  async function moveQueueItem(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= queueItems.length) return;
    const ids = queueItems.map((e) => e.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(target, 0, moved!);
    await api("/podcasts/queue/reorder", {
      method: "PATCH",
      body: JSON.stringify({ episodeIds: ids }),
    });
    await loadAll();
  }

  async function clearQueue() {
    await api("/podcasts/queue/reorder", {
      method: "PATCH",
      body: JSON.stringify({ episodeIds: [] }),
    });
    await loadAll();
  }

  // Deduplicate Live & Continue Listening episodes out of New Episodes
  const liveEpisodes = useMemo(
    () => inboxItems.filter((ep) => ep.liveStatus === "live"),
    [inboxItems],
  );
  const newEpisodes = useMemo(() => {
    const seen = new Set<string>([
      ...liveEpisodes.map((e) => e.id),
      ...continueItems.map((e) => e.id),
    ]);
    return inboxItems.filter((ep) => !seen.has(ep.id));
  }, [inboxItems, liveEpisodes, continueItems]);

  if (loading) return <LoadingState />;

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
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "12px",
                    minWidth: 0,
                  }}
                >
                  <div className={px.epThumb}>
                    <AlbumCover
                      coverFileId={ep.coverFileId ?? null}
                      title={ep.showTitle ?? ep.title}
                    />
                  </div>
                  <div className={mx.itemCardMain}>
                    <div className={mx.badgeRow}>
                      <span className={`${mx.pill} ${mx.pillAccent}`}>
                        LIVE
                      </span>
                      <span className={mx.itemCardTitle}>{ep.title}</span>
                    </div>
                    <span className={mx.itemCardSub}>{ep.showTitle}</span>
                  </div>
                </div>
                {ep.showSlug && (
                  <ButtonLink
                    to={podcastEpisodePath(ep.showSlug, ep.slug)}
                    variant="primary"
                    size="sm"
                  >
                    Listen Live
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
          <div className={px.continueGrid}>
            {continueItems.map((ep) => {
              const isPlaying =
                isActivePlaybackSubject(
                  playbackState,
                  "podcast_episode",
                  ep.id,
                ) && playbackState.status === "playing";
              const pct = progressPercent(
                ep.positionSeconds,
                ep.durationSeconds,
              );
              const remaining = formatPodcastRemaining(
                ep.durationSeconds,
                ep.positionSeconds,
              );
              return (
                <div key={ep.id} className={px.continueCard}>
                  <div className={px.continueThumb}>
                    <AlbumCover
                      coverFileId={ep.coverFileId ?? null}
                      title={ep.showTitle}
                    />
                  </div>
                  <div className={px.continueBody}>
                    <Link
                      to={podcastEpisodePath(ep.showSlug, ep.slug)}
                      className={px.continueTitle}
                    >
                      {ep.title}
                    </Link>
                    <span className={px.continueMeta}>
                      {ep.showTitle}
                      {remaining ? ` · ${remaining}` : ""}
                    </span>
                    <div className={px.progressBarTrack} aria-hidden>
                      <div
                        className={px.progressBarFill}
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    iconOnly
                    disabled={busyId === ep.id}
                    aria-label={
                      isPlaying ? `Pause ${ep.title}` : `Resume ${ep.title}`
                    }
                    onClick={() => void playEpisode(ep)}
                  >
                    <Icon
                      icon={isPlaying ? UiPauseIcon : UiPlayIcon}
                      size="sm"
                    />
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {queueItems.length > 0 && (
        <section className={mx.section} aria-label="Up Next queue">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>Up Next ({queueItems.length})</h2>
            <div className={mx.trackActions}>
              <Button
                type="button"
                size="sm"
                variant="subtle"
                disabled={busyId === "queue-all"}
                onClick={() => void playUpNextQueue()}
              >
                <Icon icon={UiPlayIcon} size="sm" />
                Play Queue
              </Button>
              <Button
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => setQueueDialogOpen(true)}
              >
                Manage Queue
              </Button>
            </div>
          </div>
          <ul className={px.epList}>
            {queueItems.slice(0, 5).map((ep) => (
              <li key={ep.id} className={px.epRow}>
                <div className={px.epThumb}>
                  <AlbumCover
                    coverFileId={ep.coverFileId ?? null}
                    title={ep.showTitle ?? ep.title}
                  />
                </div>
                <div className={px.epMain}>
                  <Link
                    to={
                      ep.showSlug
                        ? podcastEpisodePath(ep.showSlug, ep.slug)
                        : "/podcasts/inbox"
                    }
                    className={px.epTitle}
                  >
                    {ep.title}
                  </Link>
                  <span className={px.epSub}>
                    <span>{ep.showTitle}</span>
                    {ep.durationSeconds ? (
                      <span>· {formatPodcastDuration(ep.durationSeconds)}</span>
                    ) : null}
                  </span>
                </div>
                <div className={px.epActions}>
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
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
          </ul>
        </section>
      )}

      {newEpisodes.length > 0 && (
        <section className={mx.section} aria-label="Latest in inbox">
          <div className={mx.sectionHeader}>
            <h2 className={mx.sectionTitle}>New Episodes</h2>
            <Link to="/podcasts/inbox" className={mx.breadcrumbLink}>
              Open Inbox
            </Link>
          </div>
          <ul className={px.epList}>
            {newEpisodes.slice(0, 6).map((ep) => (
              <li key={ep.id} className={px.epRow}>
                <div className={px.epThumb}>
                  <AlbumCover
                    coverFileId={ep.coverFileId ?? null}
                    title={ep.showTitle ?? ep.title}
                  />
                </div>
                <div className={px.epMain}>
                  <Link
                    to={
                      ep.showSlug
                        ? podcastEpisodePath(ep.showSlug, ep.slug)
                        : "/podcasts/inbox"
                    }
                    className={px.epTitle}
                  >
                    {ep.title}
                  </Link>
                  <span className={px.epSub}>
                    <span>{ep.showTitle}</span>
                    {ep.publishedAt && (
                      <span>· {ep.publishedAt.slice(0, 10)}</span>
                    )}
                    {ep.durationSeconds ? (
                      <span>· {formatPodcastDuration(ep.durationSeconds)}</span>
                    ) : null}
                    {ep.hasTranscript && <span>· Transcript</span>}
                    {ep.hasChapters && <span>· Chapters</span>}
                  </span>
                </div>
                <div className={px.epActions}>
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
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
          </ul>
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
                <AlbumCover
                  coverFileId={show.coverFileId ?? null}
                  title={show.title}
                />
                <div style={{ fontWeight: 600, fontSize: "0.875rem" }}>
                  {show.title}
                </div>
                <div
                  style={{
                    fontSize: "0.75rem",
                    color: "var(--color-text-muted)",
                  }}
                >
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

      <Dialog open={queueDialogOpen} onOpenChange={setQueueDialogOpen}>
        <DialogContent size="wide" aria-label="Manage Podcast Up Next Queue">
          <DialogHeader>
            <DialogTitle>Up Next Queue ({queueItems.length})</DialogTitle>
            <DialogDescription>
              Reorder or remove episodes in your persistent podcast listening
              queue.
            </DialogDescription>
          </DialogHeader>
          <div
            style={{
              padding: "var(--space-4)",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: "var(--space-2)",
              }}
            >
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={queueItems.length === 0}
                onClick={() => {
                  setQueueDialogOpen(false);
                  void playUpNextQueue();
                }}
              >
                <Icon icon={UiPlayIcon} size="sm" />
                Play All in Order
              </Button>
              <Button
                type="button"
                variant="subtle"
                size="sm"
                disabled={queueItems.length === 0}
                onClick={() => void clearQueue()}
              >
                Clear Queue
              </Button>
            </div>
            {queueItems.length === 0 ? (
              <p className={mx.itemCardSub}>Your Up Next queue is empty.</p>
            ) : (
              <ul className={px.epList}>
                {queueItems.map((ep, idx) => (
                  <li key={ep.id} className={px.epRow}>
                    <div className={px.epThumb}>
                      <AlbumCover
                        coverFileId={ep.coverFileId ?? null}
                        title={ep.showTitle ?? ep.title}
                      />
                    </div>
                    <div className={px.epMain}>
                      <span className={px.epTitle}>{ep.title}</span>
                      <span className={px.epSub}>
                        <span>{ep.showTitle}</span>
                        {ep.durationSeconds ? (
                          <span>
                            · {formatPodcastDuration(ep.durationSeconds)}
                          </span>
                        ) : null}
                      </span>
                    </div>
                    <div className={px.epActions}>
                      <Button
                        type="button"
                        size="sm"
                        variant="subtle"
                        disabled={idx === 0}
                        aria-label={`Move ${ep.title} up`}
                        onClick={() => void moveQueueItem(idx, -1)}
                      >
                        ↑
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="subtle"
                        disabled={idx === queueItems.length - 1}
                        aria-label={`Move ${ep.title} down`}
                        onClick={() => void moveQueueItem(idx, 1)}
                      >
                        ↓
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="subtle"
                        iconOnly
                        aria-label={`Remove ${ep.title}`}
                        onClick={() => void removeQueueItem(ep.id)}
                      >
                        <Icon icon={UiTrashIcon} size="sm" />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
