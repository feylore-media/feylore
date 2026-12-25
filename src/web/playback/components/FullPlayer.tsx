import { AuthContext } from "../../app/auth-context";
import { useState, useContext } from "react";
import { ChapterEditor } from "./ChapterEditor";
import { personalSource, chapterKey } from "../personalChapters";
import { isSpoken, spokenSpeeds } from "../speed";
import { playerArtwork } from "../artwork";
import { useArtworkFailure } from "../../components/ui/useArtworkFailure";
import { chapterStops } from "../timeline";
import { useCallback, useEffect, useMemo } from "react";
import { Icon } from "../../components/icons/Icon";
import {
  UiMusicPlaceholderIcon,
  UiPlayIcon,
  UiPauseIcon,
  UiPreviousIcon,
  UiNextIcon,
  UiCollapseIcon,
  UiCloseIcon,
} from "../../components/icons/ui-icons";
import { Dialog, DialogContent } from "../../components/ui/Dialog";
import { Disclosure } from "../../components/ui/Disclosure";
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
import styles from "../playback.module.css";

export function FullPlayer() {
  const { t } = useTranslation("playback");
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
    cues: Array<{ startSeconds: number; endSeconds?: number; speaker?: string; text: string }>;
    plainText: string | null;
  } | null>(null);
  const [podcastChapters, setPodcastChapters] = useState<{
    episodeId: string;
    chapters: Array<{ startTime: number; title: string; img?: string; url?: string }>;
  } | null>(null);
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [bookmarkStatus, setBookmarkStatus] = useState<string | null>(null);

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
          cues: Array<{ startSeconds: number; endSeconds?: number; speaker?: string; text: string }>;
          plainText: string | null;
        };
      }>(`/podcasts/episodes/${activePodcastEpId}/transcript`).catch(() => ({
        data: { cues: [], plainText: null },
      })),
      api<{
        data: Array<{ startTime: number; title: string; img?: string; url?: string }>;
      }>(`/podcasts/episodes/${activePodcastEpId}/chapters`).catch(() => ({
        data: [],
      })),
    ]).then(([trRes, chRes]) => {
      if (!active) return;
      setPodcastTranscript({
        episodeId: activePodcastEpId,
        cues: trRes.data.cues ?? [],
        plainText: trRes.data.plainText ?? null,
      });
      setPodcastChapters({
        episodeId: activePodcastEpId,
        chapters: chRes.data ?? [],
      });
    });
    return () => {
      active = false;
    };
  }, [activePodcastEpId]);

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
      setBookmarkStatus(`Saved bookmark at ${formatPlaybackTime(pos)}.`);
    } catch {
      setBookmarkStatus("Could not save bookmark.");
    }
  }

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
        setLyricsData({
          trackId: activeTrackId,
          lyrics: res.data.lyrics ?? null,
          syncedLines: res.data.lines ?? res.data.syncedLines ?? [],
        });
      })
      .catch(() => {
        if (active) {
          setLyricsData({ trackId: activeTrackId, lyrics: null, syncedLines: [] });
        }
      });
    return () => {
      active = false;
    };
  }, [activeTrackId]);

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
        await api(`/music/playlists/${encodeURIComponent(res.data.slug)}/tracks`, {
          method: "POST",
          body: JSON.stringify({ trackId: tid }),
        });
      }
      setQueueMsg(`Saved ${trackIds.length} tracks to "${name}".`);
    } catch {
      setQueueMsg("Could not save queue as playlist.");
    } finally {
      setSavingPlaylist(false);
    }
  }

  const artwork = playerArtwork(state.currentItem);
  const { failed, onError } = useArtworkFailure(artwork);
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
  if (
    !state.expanded ||
    !state.currentItem ||
    state.currentItem.mediaKind === "video"
  )
    return null;
  const active = stops.reduce(
    (selected, stop, i) =>
      stop.index === state.trackIndex && stop.seconds <= state.positionSeconds
        ? i
        : selected,
    -1,
  );

  const duration = state.durationSeconds ?? 0;
  const playing = isPlayToggleActive(state.status);
  const statusText = playbackStatusLabel(state.status, t);
  const chapterNavigation =
    state.currentItem.subject.type === "audiobook" && stops.length > 0;

  return (
    <Dialog open={state.expanded} onOpenChange={setExpanded}>
      <DialogContent size="wide" aria-label={t("nowPlaying")}>
        <div className={styles.fullPlayerOverlay} onKeyDown={handleKeyDown}>
          <div className={styles.fullPlayerHeader}>
            <button
              type="button"
              className={styles.playerButton}
              onClick={() => setExpanded(false)}
              aria-label={t("collapse")}
              title={t("collapse")}
            >
              <Icon icon={UiCollapseIcon} aria-hidden />
            </button>
            <button
              type="button"
              className={styles.playerButton}
              onClick={stopPlayback}
              aria-label={t("close")}
            >
              <Icon icon={UiCloseIcon} aria-hidden />
            </button>
          </div>

          <div className={styles.fullPlayerArtwork} aria-hidden>
            {artwork && !failed ? (
              <img src={artwork} alt="" onError={onError} />
            ) : (
              <Icon icon={UiMusicPlaceholderIcon} size="lg" />
            )}
          </div>

          <div className={styles.fullPlayerMeta}>
            <h2>{state.currentItem.title}</h2>
            {!!state.currentItem.creators?.length && (
              <p>{state.currentItem.creators.join(", ")}</p>
            )}
            {!!state.currentItem.narrators?.length && (
              <p>
                {t("narratedBy", {
                  names: state.currentItem.narrators.join(", "),
                })}
              </p>
            )}
            {state.currentItem.subtitle ? (
              <p>{state.currentItem.subtitle}</p>
            ) : null}
            {statusText ? (
              <p className={styles.statusLabel} aria-live="polite">
                {statusText}
              </p>
            ) : null}
            {stops[active] && (
              <p className={styles.currentChapter}>
                {stops[active]!.title || t("chapter", { number: active + 1 })}
              </p>
            )}
            {state.currentItem.subject.type === "track" && (
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "var(--color-text-muted)",
                  marginTop: "var(--space-1)",
                }}
              >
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
            {state.currentItem.subject.type === "podcast_episode" && (
              <p
                style={{
                  fontSize: "0.75rem",
                  color: "var(--color-text-muted)",
                  marginTop: "var(--space-1)",
                }}
              >
                {[
                  `${playbackRate}× speed`,
                  `Skip −${preferences.skipBackwardSeconds}s / +${preferences.skipForwardSeconds}s`,
                  preferences.silenceSkippingEnabled
                    ? "Silence Skip: On"
                    : "Silence Skip: Off",
                ].join(" · ")}
              </p>
            )}
          </div>

          {(stops.length > 0 || storageKey) && (
            <div className={styles.playerSecondary}>
              <Disclosure title={t("chapters")}>
                {stops.length > 0 && (
                  <div
                    className={styles.chapters + " " + styles.chapterNavigation}
                  >
                    <label>
                      {t("chapters")}
                      <select
                        value={active}
                        aria-label={t("chapters")}
                        disabled={
                          state.status === "loading" || state.status === "ended"
                        }
                        onChange={(event) => {
                          const stop = stops[Number(event.target.value)];
                          if (stop) seek(stop.seconds, stop.index);
                        }}
                      >
                        {stops.map((stop, i) => (
                          <option key={i} value={i}>
                            {state.currentItem!.sources.length > 1
                              ? t("part", { number: stop.index + 1 }) + " · "
                              : ""}
                            {stop.title || t("chapter", { number: i + 1 })} ·{" "}
                            {formatPlaybackTime(stop.seconds)}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                )}
                {storageKey && sources[state.trackIndex] && (
                  <ChapterEditor
                    key={storageKey}
                    source={sources[state.trackIndex]!}
                    storageKey={storageKey}
                    active={stops[active]?.seconds}
                    seconds={Math.floor(state.positionSeconds * 1000) / 1000}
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
              </Disclosure>
            </div>
          )}
          <div className={styles.scrubber}>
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
            <span className={styles.time}>{formatPlaybackTime(duration)}</span>
          </div>

          <div className={styles.fullPlayerControls}>
            {isSpoken(state.currentItem) ? (
              <button
                type="button"
                className={styles.playerButton}
                onClick={() =>
                  seek(
                    Math.max(
                      0,
                      state.positionSeconds -
                        (preferences.skipBackwardSeconds || 15),
                    ),
                  )
                }
                aria-label={`Skip back ${preferences.skipBackwardSeconds || 15} seconds`}
                style={{ fontSize: "0.8rem", fontWeight: 600 }}
              >
                −{preferences.skipBackwardSeconds || 15}s
              </button>
            ) : (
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
                aria-label={t(chapterNavigation ? "previousChapter" : "previous")}
                title={t(chapterNavigation ? "previousChapter" : "previous")}
              >
                <Icon icon={UiPreviousIcon} aria-hidden />
              </button>
            )}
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
            {isSpoken(state.currentItem) ? (
              <button
                type="button"
                className={styles.playerButton}
                onClick={() => {
                  const fwd = preferences.skipForwardSeconds || 30;
                  seek(
                    duration > 0
                      ? Math.min(duration, state.positionSeconds + fwd)
                      : state.positionSeconds + fwd,
                  );
                }}
                aria-label={`Skip forward ${preferences.skipForwardSeconds || 30} seconds`}
                style={{ fontSize: "0.8rem", fontWeight: 600 }}
              >
                +{preferences.skipForwardSeconds || 30}s
              </button>
            ) : (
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
            )}
          </div>

          {state.currentItem.subject.type === "podcast_episode" && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "var(--space-2)",
              }}
            >
              <button
                type="button"
                className={styles.playerButton}
                onClick={() => void addPodcastBookmark()}
              >
                + Bookmark ({formatPlaybackTime(state.positionSeconds)})
              </button>
              {bookmarkStatus && (
                <span
                  style={{ fontSize: "0.75rem", color: "var(--color-text-muted)" }}
                  role="status"
                >
                  {bookmarkStatus}
                </span>
              )}
            </div>
          )}

          <div className={styles.playerSecondary}>
            <Disclosure title={t("playbackOptions")}>
              {isSpoken(state.currentItem) && (
                <label className={styles.chapters}>
                  {t("speed")}
                  <select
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
                </label>
              )}
              {isSpoken(state.currentItem) && (
                <label className={styles.chapters}>
                  {t("sleep")}
                  <select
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
                    <option value="0">{t("off")}</option>
                    <option value="-1">{t("chapterSleep")}</option>
                    {[5, 10, 15, 30, 45, 60, 90].map((n) => (
                      <option key={n} value={n}>
                        {t("sleepMinutes", { n })}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {state.currentItem.subject.type === "track" && (
                <div className={styles.chapters}>
                  <button
                    className={styles.playerButton}
                    type="button"
                    onClick={shuffle}
                    disabled={state.queue.length - state.queueIndex < 3}
                  >
                    {t("shuffleUpcoming")}
                  </button>
                  <label>
                    {t("repeat")}{" "}
                    <select
                      value={repeat}
                      onChange={(event) =>
                        setRepeat(event.target.value as typeof repeat)
                      }
                    >
                      <option value="off">{t("off")}</option>
                      <option value="one">{t("repeatOne")}</option>
                      {state.queue.every(
                        (item) => item.subject.type === "track",
                      ) && <option value="all">{t("repeatAll")}</option>}
                    </select>
                  </label>
                  {typeof AudioContext !== "undefined" &&
                    !state.currentItem.downloadId &&
                    !state.currentItem.offlineOnly && (
                      <label>
                        <input
                          type="checkbox"
                          checked={gapless}
                          disabled={
                            state.status !== "playing" &&
                            state.status !== "paused"
                          }
                          onChange={toggleGapless}
                        />
                        {t("gapless")}
                      </label>
                    )}
                </div>
              )}
              <VolumeControl volume={volume} onVolumeChange={setVolume} />
            </Disclosure>
          </div>

          {state.status === "ended" ? (
            <div className={styles.finishedActions}>
              <button
                type="button"
                className={styles.playerButton}
                onClick={replay}
              >
                {t("replay")}
              </button>
              <button
                type="button"
                className={styles.playerButton}
                onClick={stopPlayback}
              >
                {t("close")}
              </button>
            </div>
          ) : null}

          {state.currentItem.subject.type === "podcast_episode" &&
            podcastChapters?.episodeId === state.currentItem.subject.id &&
            podcastChapters.chapters.length > 0 && (
              <div className={styles.playerSecondary}>
                <Disclosure title={`Podcast Chapters (${podcastChapters.chapters.length})`}>
                  <div style={{ display: "grid", gap: "4px", maxHeight: "160px", overflowY: "auto" }}>
                    {podcastChapters.chapters.map((ch, i) => (
                      <button
                        key={`${ch.startTime}-${i}`}
                        type="button"
                        className={styles.playerButton}
                        style={{ justifyContent: "space-between", width: "100%" }}
                        onClick={() => seek(ch.startTime)}
                      >
                        <span>{ch.title}</span>
                        <span style={{ color: "var(--color-text-muted)" }}>
                          {formatPlaybackTime(ch.startTime)}
                        </span>
                      </button>
                    ))}
                  </div>
                </Disclosure>
              </div>
            )}

          {state.currentItem.subject.type === "podcast_episode" &&
            podcastTranscript?.episodeId === state.currentItem.subject.id &&
            (podcastTranscript.cues.length > 0 || podcastTranscript.plainText) && (
              <div className={styles.playerSecondary}>
                <Disclosure title="Transcript" defaultExpanded>
                  {podcastTranscript.cues.length > 0 ? (
                    <div style={{ display: "grid", gap: "6px" }}>
                      <input
                        type="search"
                        aria-label="Search transcript"
                        placeholder="Search transcript…"
                        value={transcriptQuery}
                        onChange={(e) => setTranscriptQuery(e.target.value)}
                        style={{
                          padding: "6px 10px",
                          borderRadius: "var(--radius-sm)",
                          border: "1px solid var(--color-border)",
                          background: "var(--color-surface)",
                          color: "var(--color-text)",
                          fontSize: "0.85rem",
                        }}
                      />
                      <div
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "4px",
                          maxHeight: "200px",
                          overflowY: "auto",
                        }}
                      >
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
                                  padding: "4px 6px",
                                  cursor: "pointer",
                                  color: isCurrent
                                    ? "var(--color-accent)"
                                    : "var(--color-text)",
                                  fontWeight: isCurrent ? 600 : 400,
                                  fontSize: "0.85rem",
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: "0.75rem",
                                    color: "var(--color-text-muted)",
                                    marginRight: "8px",
                                    fontVariantNumeric: "tabular-nums",
                                  }}
                                >
                                  {formatPlaybackTime(cue.startSeconds)}
                                </span>
                                {cue.speaker ? <strong>{cue.speaker}: </strong> : null}
                                {cue.text}
                              </button>
                            );
                          })}
                      </div>
                    </div>
                  ) : (
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        fontFamily: "inherit",
                        fontSize: "0.85rem",
                        maxHeight: "180px",
                        overflowY: "auto",
                        margin: 0,
                      }}
                    >
                      {podcastTranscript.plainText}
                    </pre>
                  )}
                </Disclosure>
              </div>
            )}

          {state.currentItem.subject.type === "track" &&
            lyricsData?.trackId === state.currentItem.subject.id &&
            lyricsData.lyrics && (
              <div className={styles.playerSecondary}>
                <Disclosure title="Lyrics" defaultExpanded>
                  {lyricsData.syncedLines.length > 0 ? (
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "6px",
                        maxHeight: "180px",
                        overflowY: "auto",
                        padding: "var(--space-2) 0",
                      }}
                    >
                      {lyricsData.syncedLines.map((line, i) => {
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
                      })}
                    </div>
                  ) : (
                    <pre
                      style={{
                        whiteSpace: "pre-wrap",
                        fontFamily: "inherit",
                        fontSize: "0.85rem",
                        maxHeight: "180px",
                        overflowY: "auto",
                        margin: 0,
                      }}
                    >
                      {lyricsData.lyrics}
                    </pre>
                  )}
                </Disclosure>
              </div>
            )}

          <div className={styles.queue}>
            <Disclosure title={`${t("queue")} (${state.queue.length})`}>
              {state.queue.some((q) => q.subject.type === "track") && (
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "var(--space-2)",
                    marginBottom: "var(--space-2)",
                  }}
                >
                  <button
                    type="button"
                    className={styles.playerButton}
                    disabled={savingPlaylist}
                    onClick={() => void saveQueueAsPlaylist()}
                  >
                    {savingPlaylist ? "Saving…" : "Save Queue as Playlist"}
                  </button>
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
                    aria-current={
                      index === state.queueIndex ? "true" : undefined
                    }
                    onClick={() => playQueueIndex(index)}
                  >
                    {item.title}
                    {item.subtitle ? ` — ${item.subtitle}` : ""}
                  </button>
                  <button
                    type="button"
                    className={styles.playerButton}
                    onClick={() => removeFromQueue(index)}
                    aria-label={t("removeTitle", { title: item.title })}
                  >
                    {t("remove")}
                  </button>
                </div>
              ))}
            </Disclosure>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
