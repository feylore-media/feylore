import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import type {
  PodcastBookmarkPublic,
  PodcastChapter,
  PodcastTranscriptCue,
} from "@shared/podcast-domain";
import type {
  PodcastEpisodeDetail,
  PodcastPrepareResult,
} from "@shared/podcasts";
import type { PlaybackManifest } from "@shared/playback";
import { api } from "../../api";
import { ItemTags } from "../ItemTags";
import { ManualProgressControl } from "../../../components/journal/ManualProgressControl";
import { WorkJournalSection } from "../../../components/journal/WorkJournalSection";
import { WorkSocialContextSection } from "../../../components/social/WorkSocialContextSection";
import { PodcastDescription } from "../../../components/podcasts/PodcastDescription";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import { SubjectRatingControl } from "../../../components/ratings/SubjectRatingControl";
import { AlbumCover } from "../../../components/music/AlbumCover";
import { Button, Input } from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { Icon } from "../../../components/icons/Icon";
import {
  UiBookmarkIcon,
  UiDownloadIcon,
  UiHeartIcon,
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
  UiSelectedIcon,
  UiTrashIcon,
} from "../../../components/icons/ui-icons";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { useDownloads } from "../../../downloads/useDownloads";
import {
  formatPodcastDuration,
  formatPodcastTimestamp,
} from "../../../components/podcasts/podcast-format";
import { podcastShowPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";
import px from "../../../components/podcasts/podcasts-experience.module.css";

type EpisodeTab = "notes" | "chapters" | "transcript" | "bookmarks";

async function prepareEpisode(
  showSlug: string,
  episodeSlug: string,
): Promise<PodcastPrepareResult> {
  const res = await api<{ data: PodcastPrepareResult }>(
    `/podcasts/${encodeURIComponent(showSlug)}/episodes/${encodeURIComponent(episodeSlug)}/prepare`,
    { method: "POST" },
  );
  return res.data;
}

export function PodcastEpisodePage() {
  const { slug: showSlug, episodeSlug } = useParams<{
    slug: string;
    episodeSlug: string;
  }>();
  const [episode, setEpisode] = useState<PodcastEpisodeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [preparing, setPreparing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [tab, setTab] = useState<EpisodeTab>("notes");

  const [chapters, setChapters] = useState<PodcastChapter[]>([]);
  const [transcriptCues, setTranscriptCues] = useState<PodcastTranscriptCue[]>(
    [],
  );
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [bookmarks, setBookmarks] = useState<PodcastBookmarkPublic[]>([]);
  const [bookmarkTitle, setBookmarkTitle] = useState("");
  const [bookmarkNote, setBookmarkNote] = useState("");

  const {
    playManifest,
    state: playbackState,
    pause,
    resume,
    seek,
  } = usePlayback();
  const { startDownload } = useDownloads();

  const load = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!showSlug || !episodeSlug) return;
      if (!options?.silent) setLoading(true);
      try {
        const res = await api<{ data: PodcastEpisodeDetail }>(
          `/podcasts/${encodeURIComponent(showSlug)}/episodes/${encodeURIComponent(episodeSlug)}`,
        );
        setEpisode(res.data);
        setChapters(res.data.chapters ?? []);
        setTranscriptCues(res.data.transcriptCues ?? []);
      } finally {
        if (!options?.silent) setLoading(false);
      }
    },
    [showSlug, episodeSlug],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!episode) return;
    if (tab === "chapters" && chapters.length === 0 && episode.hasChapters) {
      void api<{ data: PodcastChapter[] }>(
        `/podcasts/episodes/${episode.id}/chapters`,
      )
        .then((r) => setChapters(r.data ?? []))
        .catch(() => {});
    }
    if (
      tab === "transcript" &&
      transcriptCues.length === 0 &&
      episode.hasTranscript
    ) {
      void api<{ data: { cues: PodcastTranscriptCue[] } }>(
        `/podcasts/episodes/${episode.id}/transcript`,
      )
        .then((r) => setTranscriptCues(r.data?.cues ?? []))
        .catch(() => {});
    }
    if (tab === "bookmarks") {
      void api<{ data: PodcastBookmarkPublic[] }>(
        `/podcasts/episodes/${episode.id}/bookmarks`,
      )
        .then((r) => setBookmarks(r.data ?? []))
        .catch(() => {});
    }
  }, [tab, episode, chapters.length, transcriptCues.length]);

  const isThisEpisodeActive = useMemo(
    () =>
      episode
        ? isActivePlaybackSubject(playbackState, "podcast_episode", episode.id)
        : false,
    [episode, playbackState],
  );

  const isPlaying =
    isThisEpisodeActive &&
    (playbackState.status === "playing" || playbackState.status === "loading");

  const ensurePrepared = useCallback(async () => {
    if (!showSlug || !episodeSlug) throw new Error("Missing route");
    if (episode?.prepareStatus === "ready" && episode.representationId) {
      return episode.representationId;
    }
    setPreparing(true);
    setStatusMsg(null);
    try {
      const result = await prepareEpisode(showSlug, episodeSlug);
      if (result.prepareStatus !== "ready" || !result.representationId) {
        throw new Error(
          result.prepareError ?? "Could not prepare episode audio.",
        );
      }
      await load({ silent: true });
      return result.representationId;
    } finally {
      setPreparing(false);
    }
  }, [showSlug, episodeSlug, episode, load]);

  const playOrSeek = useCallback(
    async (seekSeconds?: number) => {
      if (!episode) return;
      if (isThisEpisodeActive) {
        if (seekSeconds !== undefined) {
          seek(seekSeconds);
          if (playbackState.status === "paused") resume();
          return;
        }
        if (isPlaying) {
          pause();
          return;
        }
        if (playbackState.status === "paused") {
          resume();
          return;
        }
      }
      setStatusMsg(null);
      try {
        const representationId = await ensurePrepared();
        const manifestRes = await api<{ data: PlaybackManifest }>(
          `/representations/${representationId}/playback`,
        );
        await playManifest({ ...manifestRes.data, sessionMode: "persistent" });
        if (seekSeconds !== undefined) {
          setTimeout(() => seek(seekSeconds), 250);
        }
      } catch (err) {
        setStatusMsg(err instanceof Error ? err.message : "Playback failed");
      }
    },
    [
      episode,
      isThisEpisodeActive,
      isPlaying,
      playbackState.status,
      ensurePrepared,
      playManifest,
      pause,
      resume,
      seek,
    ],
  );

  const handleDownload = useCallback(async () => {
    if (!episode) return;
    try {
      const representationId = await ensurePrepared();
      const manifestRes = await api<{ data: PlaybackManifest }>(
        `/representations/${representationId}/playback`,
      );
      const fileId = manifestRes.data.sources[0]?.fileId;
      if (!fileId) throw new Error("No downloadable audio file found");
      await startDownload(fileId, representationId);
      setStatusMsg("Offline download started.");
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Download failed");
    }
  }, [episode, ensurePrepared, startDownload]);

  async function enqueue(placement: "next" | "end") {
    if (!episode) return;
    await api("/podcasts/queue", {
      method: "POST",
      body: JSON.stringify({ episodeId: episode.id, placement }),
    });
    setStatusMsg(
      placement === "next"
        ? "Added to top of Up Next queue."
        : "Added to end of Up Next queue.",
    );
  }

  async function toggleFavorite() {
    if (!episode) return;
    const next = !episode.favorite;
    await api(`/podcasts/episodes/${episode.id}/favorite`, {
      method: "PUT",
      body: JSON.stringify({ favorite: next }),
    });
    setEpisode({ ...episode, favorite: next });
  }

  async function updateState(patch: {
    saved?: boolean;
    markCompleted?: boolean;
    inboxStatus?: "new" | "archived";
  }) {
    if (!episode) return;
    await api(`/podcasts/episodes/${episode.id}/state`, {
      method: "PUT",
      body: JSON.stringify(patch),
    });
    await load({ silent: true });
    setStatusMsg("Updated episode status.");
  }

  async function addBookmark(e: React.FormEvent) {
    e.preventDefault();
    if (!episode) return;
    const pos = isThisEpisodeActive
      ? Math.floor(playbackState.positionSeconds)
      : Math.floor(episode.positionSeconds ?? 0);
    await api(`/podcasts/episodes/${episode.id}/bookmarks`, {
      method: "POST",
      body: JSON.stringify({
        positionSeconds: pos,
        title:
          bookmarkTitle.trim() || `Bookmark at ${formatPodcastTimestamp(pos)}`,
        note: bookmarkNote.trim() || undefined,
      }),
    });
    setBookmarkTitle("");
    setBookmarkNote("");
    const res = await api<{ data: PodcastBookmarkPublic[] }>(
      `/podcasts/episodes/${episode.id}/bookmarks`,
    );
    setBookmarks(res.data ?? []);
    setStatusMsg(`Saved bookmark at ${formatPodcastTimestamp(pos)}.`);
  }

  async function deleteBookmark(bookmarkId: string) {
    await api(`/podcasts/bookmarks/${bookmarkId}`, { method: "DELETE" });
    setBookmarks((prev) => prev.filter((b) => b.id !== bookmarkId));
  }

  const filteredCues = useMemo(() => {
    const q = transcriptQuery.trim().toLowerCase();
    if (!q) return transcriptCues;
    return transcriptCues.filter(
      (c) =>
        c.text.toLowerCase().includes(q) ||
        (c.speaker ?? "").toLowerCase().includes(q),
    );
  }, [transcriptCues, transcriptQuery]);

  if (loading || !episode || !showSlug) return <LoadingState />;

  const isLive = episode.liveStatus === "live";

  return (
    <div className={mx.page}>
      <section className={mx.heroCard}>
        <div className={mx.breadcrumbRow}>
          <Link to={podcastShowPath(showSlug)} className={mx.breadcrumbLink}>
            ← {episode.showTitle}
          </Link>
          <div className={mx.badgeRow}>
            {isLive && (
              <span className={`${mx.pill} ${mx.pillAccent}`}>LIVE</span>
            )}
            {episode.episodeType && episode.episodeType !== "full" && (
              <span className={mx.pill}>{episode.episodeType}</span>
            )}
            {episode.mediaStorageKind && (
              <span className={mx.pill}>
                {episode.mediaStorageKind.toUpperCase()}
              </span>
            )}
            {episode.inboxStatus === "played" && (
              <span className={mx.pill}>Played</span>
            )}
          </div>
        </div>

        <div className={mx.heroGrid}>
          <div className={mx.artworkBox}>
            <AlbumCover
              coverFileId={episode.coverFileId ?? null}
              title={episode.title}
            />
          </div>

          <div className={mx.heroMeta}>
            <h1 className={mx.title}>{episode.title}</h1>
            <p className={mx.artistLine}>
              <Link to={podcastShowPath(showSlug)}>{episode.showTitle}</Link>
            </p>
            <div className={mx.factStrip}>
              {episode.publishedAt && (
                <span className={mx.factItem}>
                  {new Date(episode.publishedAt).toLocaleDateString()}
                </span>
              )}
              {episode.durationSeconds ? (
                <span className={mx.factItem}>
                  {formatPodcastDuration(episode.durationSeconds)}
                </span>
              ) : null}
              {episode.seasonNumber ? (
                <span className={mx.factItem}>
                  Season {episode.seasonNumber}
                  {episode.episodeNumber
                    ? `, Episode ${episode.episodeNumber}`
                    : ""}
                </span>
              ) : episode.episodeNumber ? (
                <span className={mx.factItem}>
                  Episode {episode.episodeNumber}
                </span>
              ) : null}
            </div>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: "8px",
                alignItems: "center",
              }}
            >
              <ItemTags
                type="podcast_episode"
                id={episode.id}
                title={episode.title}
              />
              <WorkShelfDiscovery
                subjectType="podcast_episode"
                subjectId={episode.id}
              />
            </div>
          </div>

          <div className={mx.actionBar}>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={preparing}
              onClick={() => void playOrSeek()}
            >
              <Icon icon={isPlaying ? UiPauseIcon : UiPlayIcon} size="sm" />
              {preparing
                ? "Preparing…"
                : isPlaying
                  ? "Pause"
                  : isLive
                    ? "Listen Live"
                    : "Play"}
            </Button>
            {!isLive && (
              <>
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  iconOnly
                  aria-label="Play Next"
                  title="Play Next"
                  onClick={() => void enqueue("next")}
                >
                  <Icon icon={UiQueueIcon} size="sm" />
                </Button>
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  iconOnly
                  disabled={preparing}
                  aria-label="Download offline"
                  title="Download offline"
                  onClick={() => void handleDownload()}
                >
                  <Icon icon={UiDownloadIcon} size="sm" />
                </Button>
              </>
            )}
            <Button
              type="button"
              variant={episode.saved ? "primary" : "subtle"}
              size="sm"
              iconOnly
              aria-label={episode.saved ? "Unsave episode" : "Save episode"}
              title={episode.saved ? "Saved" : "Save"}
              onClick={() => void updateState({ saved: !episode.saved })}
            >
              <Icon icon={UiBookmarkIcon} size="sm" />
            </Button>
            <Button
              type="button"
              variant={episode.favorite ? "primary" : "subtle"}
              size="sm"
              iconOnly
              aria-pressed={Boolean(episode.favorite)}
              aria-label={episode.favorite ? "Unfavorite" : "Favorite"}
              title={episode.favorite ? "Favorited" : "Favorite"}
              onClick={() => void toggleFavorite()}
            >
              <Icon icon={UiHeartIcon} size="sm" />
            </Button>
            {episode.inboxStatus !== "played" && (
              <Button
                type="button"
                variant="subtle"
                size="sm"
                iconOnly
                aria-label="Mark Played"
                title="Mark Played"
                onClick={() => void updateState({ markCompleted: true })}
              >
                <Icon icon={UiSelectedIcon} size="sm" />
              </Button>
            )}
          </div>
        </div>

        <div className={px.compactRatingRow}>
          <SubjectRatingControl
            subjectType="podcast_episode"
            subjectId={episode.id}
            moduleId="podcasts"
          />
        </div>
      </section>

      {statusMsg && (
        <div className={mx.statusToast} role="status">
          {statusMsg}
        </div>
      )}

      <div className={mx.tabStrip} role="tablist" aria-label="Episode details">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "notes"}
          className={`${mx.tabBtn} ${tab === "notes" ? mx.tabBtnActive : ""}`}
          onClick={() => setTab("notes")}
        >
          Show Notes
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "chapters"}
          className={`${mx.tabBtn} ${tab === "chapters" ? mx.tabBtnActive : ""}`}
          onClick={() => setTab("chapters")}
        >
          Chapters {chapters.length > 0 ? `(${chapters.length})` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "transcript"}
          className={`${mx.tabBtn} ${tab === "transcript" ? mx.tabBtnActive : ""}`}
          onClick={() => setTab("transcript")}
        >
          Transcript{" "}
          {transcriptCues.length > 0 ? `(${transcriptCues.length})` : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "bookmarks"}
          className={`${mx.tabBtn} ${tab === "bookmarks" ? mx.tabBtnActive : ""}`}
          onClick={() => setTab("bookmarks")}
        >
          Bookmarks
        </button>
      </div>

      {tab === "notes" && (
        <section className={mx.section}>
          {episode.description ? (
            <div className={mx.heroCard}>
              <PodcastDescription text={episode.description} />
            </div>
          ) : (
            <p className={mx.itemCardSub}>No show notes provided.</p>
          )}

          {episode.persons && episode.persons.length > 0 && (
            <div className={mx.heroCard}>
              <h2 className={mx.sectionTitle}>Hosts &amp; Guests</h2>
              <div className={mx.badgeRow}>
                {episode.persons.map((p, i) => (
                  <span key={`${p.name}-${i}`} className={mx.pill}>
                    {p.name}
                    {p.role ? ` · ${p.role}` : ""}
                  </span>
                ))}
              </div>
            </div>
          )}

          {episode.alternateEnclosures &&
            episode.alternateEnclosures.length > 0 && (
              <div className={mx.heroCard}>
                <h2 className={mx.sectionTitle}>Alternate Enclosures</h2>
                <div className={mx.cardList}>
                  {episode.alternateEnclosures.map((alt, i) => (
                    <div key={`${alt.url}-${i}`} className={mx.itemCard}>
                      <div className={mx.itemCardMain}>
                        <span className={mx.itemCardTitle}>
                          {alt.title || alt.type}
                        </span>
                        <span className={mx.itemCardSub}>
                          {[
                            alt.type,
                            alt.bitrate
                              ? `${Math.round(alt.bitrate / 1000)} kbps`
                              : null,
                            alt.isDefault ? "Default" : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                      <a
                        href={alt.url}
                        target="_blank"
                        rel="noreferrer"
                        className={mx.breadcrumbLink}
                      >
                        Source URL ↗
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}
        </section>
      )}

      {tab === "chapters" && (
        <section className={mx.section}>
          {chapters.length === 0 ? (
            <p className={mx.itemCardSub}>
              No Podcasting 2.0 chapters available for this episode.
            </p>
          ) : (
            <ul className={px.epList}>
              {chapters.map((ch, idx) => (
                <li key={`${ch.startTime}-${idx}`} className={px.epRow}>
                  {ch.img && (
                    <img
                      src={ch.img}
                      alt=""
                      className={px.epThumb}
                      style={{ objectFit: "cover" }}
                    />
                  )}
                  <div className={px.epMain}>
                    <span className={px.epTitle}>{ch.title}</span>
                    <span className={px.epSub}>
                      Starts at {formatPodcastTimestamp(ch.startTime)}
                    </span>
                  </div>
                  <div className={px.epActions}>
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      onClick={() => void playOrSeek(ch.startTime)}
                    >
                      Jump
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "transcript" && (
        <section className={mx.section}>
          <Input
            type="search"
            placeholder="Search transcript cues or speaker…"
            aria-label="Search transcript"
            value={transcriptQuery}
            onChange={(e) => setTranscriptQuery(e.target.value)}
          />
          {filteredCues.length === 0 ? (
            <p className={mx.itemCardSub}>
              {episode.hasTranscript
                ? "No transcript lines match your search."
                : "No Podcasting 2.0 transcript available for this episode."}
            </p>
          ) : (
            <ul className={px.epList}>
              {filteredCues.slice(0, 200).map((cue, idx) => (
                <li key={`${cue.startSeconds}-${idx}`} className={px.epRow}>
                  <span
                    style={{
                      fontSize: "0.78rem",
                      color: "var(--color-text-muted)",
                      fontVariantNumeric: "tabular-nums",
                      flexShrink: 0,
                      width: "3.25rem",
                    }}
                  >
                    {formatPodcastTimestamp(cue.startSeconds)}
                  </span>
                  <div className={px.epMain}>
                    {cue.speaker && (
                      <span className={px.epSub}>{cue.speaker}</span>
                    )}
                    <span
                      style={{
                        fontSize: "0.875rem",
                        color: "var(--color-text)",
                      }}
                    >
                      {cue.text}
                    </span>
                  </div>
                  <div className={px.epActions}>
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      onClick={() => void playOrSeek(cue.startSeconds)}
                    >
                      Seek
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "bookmarks" && (
        <section className={mx.section}>
          <form onSubmit={addBookmark} className={mx.inlineForm}>
            <Input
              placeholder="Bookmark title (optional)"
              value={bookmarkTitle}
              onChange={(e) => setBookmarkTitle(e.target.value)}
            />
            <Input
              placeholder="Note (optional)"
              value={bookmarkNote}
              onChange={(e) => setBookmarkNote(e.target.value)}
            />
            <Button type="submit" variant="primary" size="sm">
              + Add Bookmark at Current Position
            </Button>
          </form>

          {bookmarks.length === 0 ? (
            <p className={mx.itemCardSub}>No bookmarks on this episode yet.</p>
          ) : (
            <ul className={px.epList}>
              {bookmarks.map((bm) => (
                <li key={bm.id} className={px.epRow}>
                  <span
                    style={{
                      fontSize: "0.78rem",
                      color: "var(--color-text-muted)",
                      fontVariantNumeric: "tabular-nums",
                      flexShrink: 0,
                      width: "3.25rem",
                    }}
                  >
                    {formatPodcastTimestamp(bm.positionSeconds)}
                  </span>
                  <div className={px.epMain}>
                    <span className={px.epTitle}>{bm.title || "Bookmark"}</span>
                    {bm.note && <span className={px.epSub}>{bm.note}</span>}
                  </div>
                  <div className={px.epActions}>
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      onClick={() => void playOrSeek(bm.positionSeconds)}
                    >
                      Jump
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      iconOnly
                      aria-label="Delete bookmark"
                      onClick={() => void deleteBookmark(bm.id)}
                    >
                      <Icon icon={UiTrashIcon} size="sm" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      <ManualProgressControl
        workType="podcast_episode"
        workId={episode.id}
        mediaType="podcasts"
        durationSeconds={episode.durationSeconds ?? null}
      />
      <WorkJournalSection
        workType="podcast_episode"
        workId={episode.id}
        workTitle={episode.title}
      />
      <WorkSocialContextSection
        workType="podcast_episode"
        workId={episode.id}
      />
    </div>
  );
}
