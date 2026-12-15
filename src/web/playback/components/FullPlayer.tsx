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
import { UiMusicPlaceholderIcon } from "../../components/icons/ui-icons";
import { useTranslation } from "react-i18next";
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
  } = usePlayback();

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

  return (
    <div
      className={styles.fullPlayerOverlay}
      role="dialog"
      aria-modal="true"
      aria-label={t("nowPlaying")}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      <div className={styles.fullPlayerHeader}>
        <button
          type="button"
          className={styles.playerButton}
          onClick={() => setExpanded(false)}
        >
          {t("collapse")}
        </button>
        <button
          type="button"
          className={styles.playerButton}
          onClick={stopPlayback}
          aria-label={t("close")}
        >
          {t("close")}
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
        {state.currentItem.subtitle ? (
          <p>{state.currentItem.subtitle}</p>
        ) : null}
        {statusText ? (
          <p className={styles.statusLabel} aria-live="polite">
            {statusText}
          </p>
        ) : null}
      </div>

      {stops.length > 0 && (
        <div className={styles.chapters + " " + styles.chapterNavigation}>
          <label>
            {t("chapters")}
            <select
              value={active}
              aria-label={t("chapters")}
              disabled={state.status === "loading" || state.status === "ended"}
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
          <button
            type="button"
            className={styles.playerButton}
            disabled={active <= 0}
            onClick={() => {
              const stop = stops[active - 1];
              if (stop) seek(stop.seconds, stop.index);
            }}
          >
            {t("previousChapter")}
          </button>
          <button
            type="button"
            className={styles.playerButton}
            disabled={active >= stops.length - 1}
            onClick={() => {
              const stop = stops[active + 1];
              if (stop) seek(stop.seconds, stop.index);
            }}
          >
            {t("nextChapter")}
          </button>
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
            const original = state.currentItem?.sources[state.trackIndex];
            if (original)
              setLastEdit({
                key: storageKey,
                source: personalSource(original, storageKey),
              });
            if (chapterSleep) setSleepMinutes(0);
          }}
        />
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
        <button
          type="button"
          className={styles.playerButton}
          onClick={() => previous()}
          aria-label={t("previous")}
        >
          {t("previous")}
        </button>
        <button
          type="button"
          className={styles.playerButton}
          onClick={handleToggle}
          aria-label={playing ? t("pause") : t("play")}
          aria-pressed={playing}
        >
          {playing
            ? t("pause")
            : state.status === "ended"
              ? t("replay")
              : t("play")}
        </button>
        <button
          type="button"
          className={styles.playerButton}
          onClick={() => next()}
          disabled={state.queueIndex >= state.queue.length - 1}
          aria-label={t("next")}
        >
          {t("next")}
        </button>
      </div>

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
            disabled={state.status === "loading" || state.status === "ended"}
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
              {state.queue.every((item) => item.subject.type === "track") && (
                <option value="all">{t("repeatAll")}</option>
              )}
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
                    state.status !== "playing" && state.status !== "paused"
                  }
                  onChange={toggleGapless}
                />
                {t("gapless")}
              </label>
            )}
        </div>
      )}
      <VolumeControl volume={volume} onVolumeChange={setVolume} />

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

      <div className={styles.queue}>
        <h3>{t("queue")}</h3>
        {state.queue.map((item, index) => (
          <div
            key={item.id}
            className={`${styles.queueItem} ${index === state.queueIndex ? styles.queueItemActive : ""}`}
          >
            <button
              type="button"
              className={styles.playerButton}
              aria-current={index === state.queueIndex ? "true" : undefined}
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
      </div>
    </div>
  );
}
