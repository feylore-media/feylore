import { AuthContext } from "../../app/auth-context";
import { useState, useContext, useCallback, useEffect, useMemo } from "react";
import { ChapterEditor } from "./ChapterEditor";
import { personalSource, chapterKey } from "../personalChapters";
import { isSpoken, spokenSpeeds } from "../speed";
import { playerArtwork } from "../artwork";
import { useArtworkFailure } from "../../components/ui/useArtworkFailure";
import { chapterStops } from "../timeline";
import { Icon } from "../../components/icons/Icon";
import {
  UiMusicPlaceholderIcon,
  UiPlayIcon,
  UiPauseIcon,
  UiPreviousIcon,
  UiNextIcon,
  UiCollapseIcon,
  UiCloseIcon,
  UiBookmarkIcon,
} from "../../components/icons/ui-icons";
import { Dialog, DialogContent } from "../../components/ui/Dialog";
import { Button, Input } from "../../components/primitives";
import { useTranslation } from "react-i18next";
import { api } from "../../app/api";
import { usePlayback } from "../context/PlaybackContext";
import { VolumeControl } from "./VolumeControl";
import {
  isPlayToggleActive,
  togglePlaybackAction,
  usePlayerKeyboard,
} from "./usePlayerKeyboard";
import { formatPlaybackTime, playbackStatusLabel } from "./playbackUtils";
import { JournalComposerDialog } from "../../components/journal/JournalComposerDialog";
import styles from "../playback.module.css";

type SecondaryTab = "chapters" | "transcript" | "lyrics" | "queue";

export function FullPlayer() {
  const { t } = useTranslation("playback");
  const [journalOpen, setJournalOpen] = useState(false);

  const {
    state,
    pause,
    resume,
    seek,
    next,
    previous,
    playQueueIndex,
    removeFromQueue,
    setExpanded,
    stopPlayback,
    replay,
    setVolume,
    playbackRate,
    chapterSleep,
    sleepUntil,
    setSleepMinutes,
    gapless,
    toggleGapless,
    repeat,
    setRepeat,
    shuffle,
    setSpokenSpeed,
    toggleSilenceSkipping,
    volume,
    preferences,
  } = usePlayback();

  const [lyricsData, setLyricsData] = useState<{
    trackId: string;
    lyrics: string | null;
    syncedLines: Array<{ timeSeconds: number; text: string }>;
  } | null>(null);
  const [savingPlaylist, setSavingPlaylist] = useState(false);
  const [queueMsg, setQueueMsg] = useState<string | null>(null);

  // Podcasting 2.0 transcript, chapters & quick bookmark state
  const [podcastTranscript, setPodcastTranscript] = useState<{
    episodeId: string;
    cues: Array<{
      startSeconds: number;
      endSeconds?: number;
      speaker?: string;
      text: string;
    }>;
    plainText: string | null;
  } | null>(null);
  const [podcastChapters, setPodcastChapters] = useState<{
    episodeId: string;
    chapters: Array<{
      startTime: number;
      title: string;
      img?: string;
      url?: string;
    }>;
  } | null>(null);
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [bookmarkStatus, setBookmarkStatus] = useState<string | null>(null);
  const [secondaryTab, setSecondaryTab] = useState<SecondaryTab>("queue");

  const activePodcastEpId =
    state.expanded && state.currentItem?.subject.type === "podcast_episode"
      ? state.currentItem.subject.id
      : null;

  useEffect(() => {
    if (!activePodcastEpId) return;
    let active = true;
    void Promise.all([
      api<{
        data: {
          cues: Array<{
            startSeconds: number;
            endSeconds?: number;
            speaker?: string;
            text: string;
          }>;
          plainText: string | null;
        };
      }>(`/podcasts/episodes/${activePodcastEpId}/transcript`).catch(() => ({
        data: { cues: [], plainText: null },
      })),
      api<{
        data: Array<{
          startTime: number;
          title: string;
          img?: string;
          url?: string;
        }>;
      }>(`/podcasts/episodes/${activePodcastEpId}/chapters`).catch(() => ({
        data: [],
      })),
    ]).then(([trRes, chRes]) => {
      if (!active) return;
      const cues = trRes.data.cues ?? [];
      const chs = chRes.data ?? [];
      setPodcastTranscript({
        episodeId: activePodcastEpId,
        cues,
        plainText: trRes.data.plainText ?? null,
      });
      setPodcastChapters({
        episodeId: activePodcastEpId,
        chapters: chs,
      });
      if (cues.length > 0 || trRes.data.plainText) {
        setSecondaryTab("transcript");
      } else if (chs.length > 0) {
        setSecondaryTab("chapters");
      } else {
        setSecondaryTab("queue");
      }
    });
    return () => {
      active = false;
    };
  }, [activePodcastEpId]);

  const activeTrackId =
    state.expanded && state.currentItem?.subject.type === "track"
      ? state.currentItem.subject.id
      : null;

  useEffect(() => {
    if (!activeTrackId) return;
    let active = true;
    void api<{
      data: {
        lyrics: string | null;
        lines?: Array<{ timeSeconds: number; text: string }>;
        syncedLines?: Array<{ timeSeconds: number; text: string }>;
      };
    }>(`/music/tracks/${activeTrackId}/lyrics`)
      .then((res) => {
        if (!active) return;
        const hasLyrics = Boolean(res.data.lyrics);
        setLyricsData({
          trackId: activeTrackId,
          lyrics: res.data.lyrics ?? null,
          syncedLines: res.data.lines ?? res.data.syncedLines ?? [],
        });
        setSecondaryTab(hasLyrics ? "lyrics" : "queue");
      })
      .catch(() => {
        if (active) {
          setLyricsData({
            trackId: activeTrackId,
            lyrics: null,
            syncedLines: [],
          });
          setSecondaryTab("queue");
        }
      });
    return () => {
      active = false;
    };
  }, [activeTrackId]);

  async function addPodcastBookmark() {
    if (!activePodcastEpId) return;
    setBookmarkStatus(null);
    const pos = Math.max(0, Math.floor(state.positionSeconds));
    try {
      await api(`/podcasts/episodes/${activePodcastEpId}/bookmarks`, {
        method: "POST",
        body: JSON.stringify({
          positionSeconds: pos,
          title: `Bookmark at ${formatPlaybackTime(pos)}`,
        }),
      });
      setBookmarkStatus(`Saved at ${formatPlaybackTime(pos)}`);
    } catch {
      setBookmarkStatus("Could not save bookmark.");
    }
  }

  async function saveQueueAsPlaylist() {
    const trackIds = state.queue
      .filter((q) => q.subject.type === "track")
      .map((q) => q.subject.id);
    if (trackIds.length === 0) return;
    setSavingPlaylist(true);
    setQueueMsg(null);
    try {
      const name = `Queue · ${new Date().toLocaleDateString()}`;
      const res = await api<{ data: { slug: string } }>("/music/playlists", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      for (const tid of trackIds) {
        await api(
          `/music/playlists/${encodeURIComponent(res.data.slug)}/tracks`,
          {
            method: "POST",
            body: JSON.stringify({ trackId: tid }),
          },
        );
      }
      setQueueMsg(`Saved ${trackIds.length} tracks to "${name}".`);
    } catch {
      setQueueMsg("Could not save queue as playlist.");
    } finally {
      setSavingPlaylist(false);
    }
  }

  const baseArtwork = playerArtwork(state.currentItem);

  const handleToggle = useCallback(() => {
    togglePlaybackAction(state.status, pause, resume, replay);
  }, [state.status, pause, resume, replay]);

  const handleEscape = useCallback(() => {
    setExpanded(false);
  }, [setExpanded]);

  const { handleKeyDown } = usePlayerKeyboard({
    enabled: state.expanded && state.currentItem !== null,
    onTogglePlayPause: handleToggle,
    onEscape: handleEscape,
  });

  useEffect(() => {
    if (!state.expanded) return;
    const onDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setExpanded(false);
    };
    document.addEventListener("keydown", onDocumentKeyDown);
    return () => document.removeEventListener("keydown", onDocumentKeyDown);
  }, [state.expanded, setExpanded]);

  const owner = useContext(AuthContext)?.user?.id;
  const [lastEdit, setLastEdit] = useState<{
    key: string;
    source: ReturnType<typeof personalSource>;
  }>();
  useEffect(() => {
    if (!state.expanded) setLastEdit(undefined);
  }, [state.expanded]);

  const sources = useMemo(() => {
    if (!state.expanded || !state.currentItem) return [];
    return state.currentItem.sources.map((source, index) => {
      const key = chapterKey(state.currentItem, index, owner);
      return lastEdit && lastEdit.key === key
        ? lastEdit.source
        : personalSource(source, key);
    });
  }, [state.expanded, state.currentItem, owner, lastEdit]);

  const storageKey = chapterKey(state.currentItem, state.trackIndex, owner);
  const stops = useMemo(
    () => (state.expanded && state.currentItem ? chapterStops(sources) : []),
    [state.expanded, state.currentItem, sources],
  );

  // Active Podcasting 2.0 chapter (for chapter title & chapter artwork)
  const podChaptersList =
    podcastChapters &&
    podcastChapters.episodeId === state.currentItem?.subject.id
      ? podcastChapters.chapters
      : [];
  const activePodChapter = useMemo(() => {
    let current: (typeof podChaptersList)[number] | null = null;
    for (const ch of podChaptersList) {
      if (ch.startTime <= state.positionSeconds) current = ch;
    }
    return current;
  }, [podChaptersList, state.positionSeconds]);

  const artwork = activePodChapter?.img || baseArtwork;
  const { failed, onError } = useArtworkFailure(artwork);

  if (
    !state.expanded ||
    !state.currentItem ||
    state.currentItem.mediaKind === "video"
  ) {
    return null;
  }

  const active = stops.reduce(
    (selected, stop, i) =>
      stop.index === state.trackIndex && stop.seconds <= state.positionSeconds
        ? i
        : selected,
    -1,
  );

  const duration = state.durationSeconds ?? 0;
  const isLiveStream =
    !Number.isFinite(duration) ||
    state.currentItem.subject.type === "live_tv_channel";
  const playing = isPlayToggleActive(state.status);
  const statusText = playbackStatusLabel(state.status, t);
  const spoken = isSpoken(state.currentItem);
  const isPodcast = state.currentItem.subject.type === "podcast_episode";
  const isMusic = state.currentItem.subject.type === "track";
  const chapterNavigation =
    state.currentItem.subject.type === "audiobook" && stops.length > 0;

  const hasPodTranscript =
    isPodcast &&
    podcastTranscript?.episodeId === state.currentItem.subject.id &&
    (podcastTranscript.cues.length > 0 || Boolean(podcastTranscript.plainText));
  const hasPodChapters = isPodcast && podChaptersList.length > 0;
  const hasAudioChapters = stops.length > 0 || Boolean(storageKey);
  const hasMusicLyrics =
    isMusic &&
    lyricsData?.trackId === state.currentItem.subject.id &&
    Boolean(lyricsData.lyrics);

  const availableTabs: Array<{ id: SecondaryTab; label: string }> = [];
  if (hasPodChapters || hasAudioChapters) {
    const count = hasPodChapters ? podChaptersList.length : stops.length;
    availableTabs.push({
      id: "chapters",
      label: count > 0 ? `${t("chapters")} (${count})` : t("chapters"),
    });
  }
  if (hasPodTranscript) {
    availableTabs.push({ id: "transcript", label: "Transcript" });
  }
  if (hasMusicLyrics) {
    availableTabs.push({ id: "lyrics", label: "Lyrics" });
  }
  availableTabs.push({
    id: "queue",
    label: `${t("queue")} (${state.queue.length})`,
  });

  const activeTab: SecondaryTab = availableTabs.some(
    (tab) => tab.id === secondaryTab,
  )
    ? secondaryTab
    : (availableTabs[0]?.id ?? "queue");

  const skipBack = preferences.skipBackwardSeconds || 15;
  const skipForward = preferences.skipForwardSeconds || 30;

  return (
    <Dialog open={state.expanded} onOpenChange={setExpanded}>
      <DialogContent size="wide" aria-label={t("nowPlaying")}>
        <div className={styles.fullPlayerOverlay} onKeyDown={handleKeyDown}>
          <header className={styles.fullPlayerHeader}>
            <button
              type="button"
              className={styles.playerButton}
              onClick={() => setExpanded(false)}
              aria-label={t("collapse")}
              title={t("collapse")}
            >
              <Icon icon={UiCollapseIcon} aria-hidden />
            </button>
            <span className={styles.fullPlayerHeaderTitle}>
              {t("nowPlaying")}
            </span>
            <button
              type="button"
              className={styles.playerButton}
              onClick={stopPlayback}
              aria-label={t("close")}
              title={t("close")}
            >
              <Icon icon={UiCloseIcon} aria-hidden />
            </button>
          </header>

          <div className={styles.fullPlayerBody}>
            {/* Left / Primary Column: Artwork, Meta, Scrubber, Transport & Quick Controls */}
            <div className={styles.fullPlayerPrimary}>
              <div className={styles.fullPlayerArtwork} aria-hidden>
                {artwork && !failed ? (
                  <img src={artwork} alt="" onError={onError} />
                ) : (
                  <Icon icon={UiMusicPlaceholderIcon} size="lg" />
                )}
              </div>

              <div className={styles.fullPlayerMeta}>
                <h2>{state.currentItem.title}</h2>
                {state.currentItem.subtitle ? (
                  <p>{state.currentItem.subtitle}</p>
                ) : null}
                {!!state.currentItem.creators?.length && (
                  <p>{state.currentItem.creators.join(", ")}</p>
                )}
                {activePodChapter ? (
                  <p className={styles.currentChapter}>
                    {activePodChapter.title}
                  </p>
                ) : stops[active] ? (
                  <p className={styles.currentChapter}>
                    {stops[active]!.title ||
                      t("chapter", { number: active + 1 })}
                  </p>
                ) : null}
                {statusText ? (
                  <p className={styles.statusLabel} aria-live="polite">
                    {statusText}
                  </p>
                ) : null}
                {isMusic && (
                  <p style={{ fontSize: "0.75rem", marginTop: "4px" }}>
                    {[
                      "Direct Play",
                      preferences.replayGainMode !== "off"
                        ? `ReplayGain: ${preferences.replayGainMode}`
                        : "ReplayGain: Off",
                      gapless ? "Gapless" : null,
                      preferences.crossfadeSeconds > 0
                        ? `Crossfade ${preferences.crossfadeSeconds}s`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
              </div>

              {isLiveStream ? (
                <div className={styles.fullPlayerLiveBar} role="status">
                  ● LIVE STREAM · Real-time broadcast
                </div>
              ) : (
                <div className={styles.scrubber} style={{ width: "100%" }}>
                  <span className={styles.time}>
                    {formatPlaybackTime(state.positionSeconds)}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={duration > 0 ? duration : 100}
                    step={0.1}
                    value={Math.min(state.positionSeconds, duration || 0)}
                    onChange={(e) => seek(Number(e.target.value))}
                    aria-label={t("seek")}
                    disabled={state.status === "ended"}
                  />
                  <span className={styles.time}>
                    {formatPlaybackTime(duration)}
                  </span>
                </div>
              )}

              <div className={styles.fullPlayerControls}>
                {spoken && !isLiveStream ? (
                  <button
                    type="button"
                    className={styles.playerButton}
                    onClick={() =>
                      seek(Math.max(0, state.positionSeconds - skipBack))
                    }
                    aria-label={`Skip back ${skipBack} seconds`}
                    style={{ fontSize: "0.8rem", fontWeight: 600 }}
                  >
                    −{skipBack}s
                  </button>
                ) : !isLiveStream ? (
                  <button
                    type="button"
                    className={styles.playerButton}
                    onClick={() => {
                      const stop = stops[active - 1];
                      if (chapterNavigation) {
                        if (stop) seek(stop.seconds, stop.index);
                      } else previous();
                    }}
                    disabled={chapterNavigation && active <= 0}
                    aria-label={t(
                      chapterNavigation ? "previousChapter" : "previous",
                    )}
                    title={t(
                      chapterNavigation ? "previousChapter" : "previous",
                    )}
                  >
                    <Icon icon={UiPreviousIcon} aria-hidden />
                  </button>
                ) : null}

                <button
                  type="button"
                  className={`${styles.playerButton} ${styles.primaryPlayback}`}
                  onClick={handleToggle}
                  aria-label={playing ? t("pause") : t("play")}
                  aria-pressed={playing}
                >
                  <Icon
                    icon={playing ? UiPauseIcon : UiPlayIcon}
                    size={28}
                    aria-hidden
                  />
                </button>

                {spoken && !isLiveStream ? (
                  <button
                    type="button"
                    className={styles.playerButton}
                    onClick={() =>
                      seek(
                        duration > 0
                          ? Math.min(
                              duration,
                              state.positionSeconds + skipForward,
                            )
                          : state.positionSeconds + skipForward,
                      )
                    }
                    aria-label={`Skip forward ${skipForward} seconds`}
                    style={{ fontSize: "0.8rem", fontWeight: 600 }}
                  >
                    +{skipForward}s
                  </button>
                ) : !isLiveStream ? (
                  <button
                    type="button"
                    className={styles.playerButton}
                    onClick={() => {
                      const stop = stops[active + 1];
                      if (chapterNavigation) {
                        if (stop) seek(stop.seconds, stop.index);
                      } else next();
                    }}
                    disabled={
                      chapterNavigation
                        ? active >= stops.length - 1
                        : state.queueIndex >= state.queue.length - 1
                    }
                    aria-label={t(chapterNavigation ? "nextChapter" : "next")}
                    title={t(chapterNavigation ? "nextChapter" : "next")}
                  >
                    <Icon icon={UiNextIcon} aria-hidden />
                  </button>
                ) : null}
              </div>

              {/* Direct Quick Controls (Speed, Sleep, Silence Skip, Bookmark / Music Modes) */}
              <div className={styles.fullPlayerQuickRow}>
                {spoken && (
                  <>
                    <select
                      className={styles.fullPlayerChipSelect}
                      value={playbackRate}
                      aria-label={t("speed")}
                      onChange={(e) => setSpokenSpeed(Number(e.target.value))}
                    >
                      {spokenSpeeds.map((rate) => (
                        <option value={rate} key={rate}>
                          {rate}×
                        </option>
                      ))}
                    </select>

                    <select
                      className={styles.fullPlayerChipSelect}
                      disabled={
                        state.status === "loading" || state.status === "ended"
                      }
                      aria-label={t("sleep")}
                      value={chapterSleep ? "-1" : sleepUntil ? "active" : "0"}
                      onChange={(event) =>
                        setSleepMinutes(
                          Number(event.target.value),
                          sources[state.trackIndex]?.chapters,
                        )
                      }
                    >
                      {sleepUntil && (
                        <option disabled value="active">
                          {t("sleepAt", {
                            time: new Date(sleepUntil).toLocaleTimeString([], {
                              hour: "numeric",
                              minute: "2-digit",
                            }),
                          })}
                        </option>
                      )}
                      <option value="0">Sleep: Off</option>
                      <option value="-1">{t("chapterSleep")}</option>
                      {[5, 10, 15, 30, 45, 60, 90].map((n) => (
                        <option key={n} value={n}>
                          {t("sleepMinutes", { n })}
                        </option>
                      ))}
                    </select>

                    <Button
                      type="button"
                      size="sm"
                      variant={
                        preferences.silenceSkippingEnabled
                          ? "primary"
                          : "subtle"
                      }
                      aria-pressed={preferences.silenceSkippingEnabled}
                      onClick={toggleSilenceSkipping}
                    >
                      Silence Skip:{" "}
                      {preferences.silenceSkippingEnabled ? "On" : "Off"}
                    </Button>
                  </>
                )}

                {isPodcast && !isLiveStream && (
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
                    onClick={() => void addPodcastBookmark()}
                  >
                    <Icon icon={UiBookmarkIcon} size="sm" />
                    Bookmark
                  </Button>
                )}

                {!isLiveStream && (
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
                    onClick={() => setJournalOpen(true)}
                  >
                    + Journal
                  </Button>
                )}

                {isMusic && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      onClick={shuffle}
                      disabled={state.queue.length - state.queueIndex < 3}
                    >
                      {t("shuffleUpcoming")}
                    </Button>
                    <select
                      className={styles.fullPlayerChipSelect}
                      aria-label={t("repeat")}
                      value={repeat}
                      onChange={(event) =>
                        setRepeat(event.target.value as typeof repeat)
                      }
                    >
                      <option value="off">Repeat: Off</option>
                      <option value="one">{t("repeatOne")}</option>
                      {state.queue.every(
                        (item) => item.subject.type === "track",
                      ) && <option value="all">{t("repeatAll")}</option>}
                    </select>
                    {typeof AudioContext !== "undefined" &&
                      !state.currentItem.downloadId &&
                      !state.currentItem.offlineOnly && (
                        <Button
                          type="button"
                          size="sm"
                          variant={gapless ? "primary" : "subtle"}
                          disabled={
                            state.status !== "playing" &&
                            state.status !== "paused"
                          }
                          onClick={toggleGapless}
                        >
                          {t("gapless")}
                        </Button>
                      )}
                  </>
                )}
              </div>

              {bookmarkStatus && (
                <span
                  style={{
                    fontSize: "0.75rem",
                    color: "var(--color-accent)",
                  }}
                  role="status"
                >
                  {bookmarkStatus}
                </span>
              )}

              <VolumeControl volume={volume} onVolumeChange={setVolume} />

              {state.status === "ended" && (
                <div className={styles.finishedActions}>
                  <Button type="button" size="sm" onClick={replay}>
                    {t("replay")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
                    onClick={stopPlayback}
                  >
                    {t("close")}
                  </Button>
                </div>
              )}
            </div>

            {/* Right / Secondary Column: Tabbed Chapters, Transcript, Lyrics & Queue */}
            <div className={styles.fullPlayerSecondaryPane}>
              <div
                className={styles.fullPlayerTabs}
                role="tablist"
                aria-label="Player panels"
              >
                {availableTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    className={`${styles.fullPlayerTab} ${activeTab === tab.id ? styles.fullPlayerTabActive : ""}`}
                    onClick={() => setSecondaryTab(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className={styles.fullPlayerTabPanel}>
                {activeTab === "chapters" && (
                  <>
                    {hasPodChapters ? (
                      podChaptersList.map((ch, i) => {
                        const isCur = activePodChapter === ch;
                        return (
                          <button
                            key={`${ch.startTime}-${i}`}
                            type="button"
                            onClick={() => seek(ch.startTime)}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "10px",
                              width: "100%",
                              textAlign: "left",
                              padding: "6px 8px",
                              borderRadius: "var(--radius-sm)",
                              border: "none",
                              cursor: "pointer",
                              background: isCur
                                ? "var(--color-accent-subtle)"
                                : "transparent",
                              color: isCur
                                ? "var(--color-accent)"
                                : "var(--color-text)",
                              fontWeight: isCur ? 600 : 400,
                              fontSize: "0.85rem",
                            }}
                          >
                            {ch.img && (
                              <img
                                src={ch.img}
                                alt=""
                                width={32}
                                height={32}
                                style={{
                                  borderRadius: "4px",
                                  objectFit: "cover",
                                  flexShrink: 0,
                                }}
                              />
                            )}
                            <span style={{ flex: 1, minWidth: 0 }}>
                              {ch.title}
                            </span>
                            <span
                              style={{
                                fontSize: "0.75rem",
                                color: "var(--color-text-muted)",
                                fontVariantNumeric: "tabular-nums",
                              }}
                            >
                              {formatPlaybackTime(ch.startTime)}
                            </span>
                          </button>
                        );
                      })
                    ) : (
                      <>
                        {stops.map((stop, i) => (
                          <button
                            key={`${stop.index}-${stop.seconds}-${i}`}
                            type="button"
                            onClick={() => seek(stop.seconds, stop.index)}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              width: "100%",
                              textAlign: "left",
                              padding: "6px 8px",
                              borderRadius: "var(--radius-sm)",
                              border: "none",
                              cursor: "pointer",
                              background:
                                i === active
                                  ? "var(--color-accent-subtle)"
                                  : "transparent",
                              color:
                                i === active
                                  ? "var(--color-accent)"
                                  : "var(--color-text)",
                              fontWeight: i === active ? 600 : 400,
                              fontSize: "0.85rem",
                            }}
                          >
                            <span>
                              {stop.title || t("chapter", { number: i + 1 })}
                            </span>
                            <span style={{ color: "var(--color-text-muted)" }}>
                              {formatPlaybackTime(stop.seconds)}
                            </span>
                          </button>
                        ))}
                        {storageKey && sources[state.trackIndex] && (
                          <ChapterEditor
                            key={storageKey}
                            source={sources[state.trackIndex]!}
                            storageKey={storageKey}
                            active={stops[active]?.seconds}
                            seconds={
                              Math.floor(state.positionSeconds * 1000) / 1000
                            }
                            changed={() => {
                              const original =
                                state.currentItem?.sources[state.trackIndex];
                              if (original)
                                setLastEdit({
                                  key: storageKey,
                                  source: personalSource(original, storageKey),
                                });
                              if (chapterSleep) setSleepMinutes(0);
                            }}
                          />
                        )}
                      </>
                    )}
                  </>
                )}

                {activeTab === "transcript" &&
                  podcastTranscript &&
                  (podcastTranscript.cues.length > 0 ? (
                    <>
                      <Input
                        type="search"
                        aria-label="Search transcript"
                        placeholder="Search transcript…"
                        value={transcriptQuery}
                        onChange={(e) => setTranscriptQuery(e.target.value)}
                      />
                      {podcastTranscript.cues
                        .filter(
                          (c) =>
                            !transcriptQuery.trim() ||
                            c.text
                              .toLowerCase()
                              .includes(transcriptQuery.trim().toLowerCase()) ||
                            (c.speaker ?? "")
                              .toLowerCase()
                              .includes(transcriptQuery.trim().toLowerCase()),
                        )
                        .slice(0, 200)
                        .map((cue, idx) => {
                          const nextCue = podcastTranscript.cues[idx + 1];
                          const isCurrent =
                            !transcriptQuery.trim() &&
                            state.positionSeconds >= cue.startSeconds &&
                            (!nextCue ||
                              state.positionSeconds < nextCue.startSeconds);
                          return (
                            <button
                              key={`${cue.startSeconds}-${idx}`}
                              type="button"
                              onClick={() => seek(cue.startSeconds)}
                              style={{
                                textAlign: "left",
                                background: isCurrent
                                  ? "var(--color-accent-subtle)"
                                  : "transparent",
                                border: "none",
                                borderRadius: "var(--radius-sm)",
                                padding: "6px 8px",
                                cursor: "pointer",
                                color: isCurrent
                                  ? "var(--color-accent)"
                                  : "var(--color-text)",
                                fontWeight: isCurrent ? 600 : 400,
                                fontSize: "0.84rem",
                                lineHeight: 1.45,
                              }}
                            >
                              <span
                                style={{
                                  fontSize: "0.74rem",
                                  color: "var(--color-text-muted)",
                                  marginRight: "8px",
                                  fontVariantNumeric: "tabular-nums",
                                }}
                              >
                                {formatPlaybackTime(cue.startSeconds)}
                              </span>
                              {cue.speaker ? (
                                <strong>{cue.speaker}: </strong>
                              ) : null}
                              {cue.text}
                            </button>
                          );
                        })}
                    </>
                  ) : (
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        fontFamily: "inherit",
                        fontSize: "0.85rem",
                        margin: 0,
                      }}
                    >
                      {podcastTranscript.plainText}
                    </pre>
                  ))}

                {activeTab === "lyrics" &&
                  lyricsData &&
                  (lyricsData.syncedLines.length > 0 ? (
                    lyricsData.syncedLines.map((line, i) => {
                      const nextLine = lyricsData.syncedLines[i + 1];
                      const isCurrent =
                        state.positionSeconds >= line.timeSeconds &&
                        (!nextLine ||
                          state.positionSeconds < nextLine.timeSeconds);
                      return (
                        <div
                          key={`${line.timeSeconds}-${i}`}
                          style={{
                            fontSize: isCurrent ? "0.95rem" : "0.85rem",
                            fontWeight: isCurrent ? 700 : 400,
                            color: isCurrent
                              ? "var(--color-accent)"
                              : "var(--color-text-muted)",
                          }}
                        >
                          {line.text}
                        </div>
                      );
                    })
                  ) : (
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        fontFamily: "inherit",
                        fontSize: "0.85rem",
                        margin: 0,
                      }}
                    >
                      {lyricsData.lyrics}
                    </pre>
                  ))}

                {activeTab === "queue" && (
                  <>
                    {state.queue.some((q) => q.subject.type === "track") && (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "var(--space-2)",
                          marginBottom: "var(--space-1)",
                        }}
                      >
                        <Button
                          type="button"
                          size="sm"
                          variant="subtle"
                          disabled={savingPlaylist}
                          onClick={() => void saveQueueAsPlaylist()}
                        >
                          {savingPlaylist
                            ? "Saving…"
                            : "Save Queue as Playlist"}
                        </Button>
                        {queueMsg && (
                          <span
                            style={{
                              fontSize: "0.75rem",
                              color: "var(--color-text-muted)",
                            }}
                            role="status"
                          >
                            {queueMsg}
                          </span>
                        )}
                      </div>
                    )}
                    {state.queue.map((item, index) => (
                      <div
                        key={item.id}
                        className={`${styles.queueItem} ${index === state.queueIndex ? styles.queueItemActive : ""}`}
                      >
                        <button
                          type="button"
                          className={styles.playerButton}
                          style={{
                            textAlign: "left",
                            flex: 1,
                            justifyContent: "flex-start",
                          }}
                          aria-current={
                            index === state.queueIndex ? "true" : undefined
                          }
                          onClick={() => playQueueIndex(index)}
                        >
                          {item.title}
                          {item.subtitle ? ` — ${item.subtitle}` : ""}
                        </button>
                        <Button
                          type="button"
                          size="sm"
                          variant="subtle"
                          onClick={() => removeFromQueue(index)}
                          aria-label={t("removeTitle", { title: item.title })}
                        >
                          {t("remove")}
                        </Button>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </DialogContent>

      <JournalComposerDialog
        open={journalOpen}
        onOpenChange={setJournalOpen}
        context={{
          workType: state.currentItem.subject.type,
          workId: state.currentItem.subject.id,
          workTitle: state.currentItem.title,
          representationId: state.currentItem.representationId ?? null,
          locator: {
            href: `#t=${Math.floor(state.positionSeconds)}`,
            type: "audio/mpeg",
            locations: {
              totalProgression:
                state.durationSeconds != null && state.durationSeconds > 0
                  ? Math.min(1, state.positionSeconds / state.durationSeconds)
                  : undefined,
            },
          },
          locatorSummary: `At ${formatPlaybackTime(state.positionSeconds)}`,
        }}
      />
    </Dialog>
  );
}
