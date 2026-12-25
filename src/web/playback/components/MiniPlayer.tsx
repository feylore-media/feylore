import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { isPlayerVisible, usePlayback } from "../context/PlaybackContext";
import { VolumeControl } from "./VolumeControl";
import { playerArtwork } from "../artwork";
import { useArtworkFailure } from "../../components/ui/useArtworkFailure";
import { Icon } from "../../components/icons/Icon";
import {
  UiPlayIcon,
  UiPauseIcon,
  UiPreviousIcon,
  UiNextIcon,
  UiCloseIcon,
  UiExpandIcon,
  UiMusicPlaceholderIcon,
} from "../../components/icons/ui-icons";
import {
  isPlayToggleActive,
  togglePlaybackAction,
  usePlayerKeyboard,
} from "./usePlayerKeyboard";
import { formatPlaybackTime, playbackStatusLabel } from "./playbackUtils";
import styles from "../playback.module.css";

export function MiniPlayer() {
  const { t } = useTranslation("playback");
  const {
    state,
    pause,
    resume,
    seek,
    next,
    previous,
    setExpanded,
    stopPlayback,
    replay,
    setVolume,
    volume,
    preferences,
  } = usePlayback();

  const handleToggle = useCallback(() => {
    togglePlaybackAction(state.status, pause, resume, replay);
  }, [state.status, pause, resume, replay]);

  const { handleKeyDown } = usePlayerKeyboard({
    enabled: isPlayerVisible(state),
    onTogglePlayPause: handleToggle,
  });
  const artwork = playerArtwork(state.currentItem);
  const { failed, onError } = useArtworkFailure(artwork);

  if (
    !isPlayerVisible(state) ||
    !state.currentItem ||
    state.currentItem.mediaKind === "video"
  )
    return null;

  const duration = state.durationSeconds ?? 0;
  const playing = isPlayToggleActive(state.status);
  const statusText = playbackStatusLabel(state.status, t);
  const isSpokenMedia =
    state.currentItem.subject.type === "podcast_episode" ||
    state.currentItem.subject.type === "audiobook";
  const skipBack = preferences.skipBackwardSeconds || 15;
  const skipFwd = preferences.skipForwardSeconds || 30;

  return (
    <div
      className={styles.miniPlayer}
      role="region"
      aria-label={t("nowPlaying")}
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      <div className={styles.miniArtwork} aria-hidden>
        {artwork && !failed ? (
          <img src={artwork} alt="" onError={onError} />
        ) : (
          <Icon icon={UiMusicPlaceholderIcon} />
        )}
      </div>
      <div className={styles.trackInfo}>
        <button
          type="button"
          className={styles.trackTitle}
          onClick={() => setExpanded(true)}
          title={state.currentItem.title}
          aria-label={`${t("expand")}: ${state.currentItem.title}`}
        >
          {state.currentItem.title}
        </button>
        {state.currentItem.subtitle ? (
          <div className={styles.trackSubtitle}>
            {state.currentItem.subtitle}
          </div>
        ) : null}
        {statusText ? (
          <div className={styles.statusLabel} aria-live="polite">
            {statusText}
          </div>
        ) : null}
      </div>

      <div className={styles.controls}>
        {isSpokenMedia ? (
          <button
            type="button"
            className={`${styles.playerButton} ${styles.desktopControl}`}
            onClick={() => seek(Math.max(0, state.positionSeconds - skipBack))}
            aria-label={`Skip back ${skipBack} seconds`}
            title={`−${skipBack}s`}
            style={{ fontSize: "0.7rem", fontWeight: 600 }}
          >
            −{skipBack}
          </button>
        ) : (
          state.queue.length > 1 && (
            <button
              type="button"
              className={`${styles.playerButton} ${styles.desktopControl}`}
              onClick={previous}
              aria-label={t("previous")}
            >
              <Icon icon={UiPreviousIcon} aria-hidden />
            </button>
          )
        )}
        <button
          type="button"
          className={styles.playerButton}
          onClick={handleToggle}
          aria-label={playing ? t("pause") : t("play")}
          aria-pressed={playing}
        >
          <Icon icon={playing ? UiPauseIcon : UiPlayIcon} aria-hidden />
        </button>
        {isSpokenMedia ? (
          <button
            type="button"
            className={`${styles.playerButton} ${styles.desktopControl}`}
            onClick={() =>
              seek(
                duration > 0
                  ? Math.min(duration, state.positionSeconds + skipFwd)
                  : state.positionSeconds + skipFwd,
              )
            }
            aria-label={`Skip forward ${skipFwd} seconds`}
            title={`+${skipFwd}s`}
            style={{ fontSize: "0.7rem", fontWeight: 600 }}
          >
            +{skipFwd}
          </button>
        ) : (
          state.queue.length > 1 && (
            <button
              type="button"
              className={`${styles.playerButton} ${styles.desktopControl}`}
              onClick={next}
              disabled={state.queueIndex >= state.queue.length - 1}
              aria-label={t("next")}
            >
              <Icon icon={UiNextIcon} aria-hidden />
            </button>
          )
        )}
        <div className={styles.desktopControl}>
          <VolumeControl volume={volume} onVolumeChange={setVolume} compact />
        </div>
        <button
          type="button"
          className={`${styles.playerButton} ${styles.desktopControl}`}
          onClick={stopPlayback}
          aria-label={t("close")}
        >
          <Icon icon={UiCloseIcon} aria-hidden />
        </button>
      </div>

      <div className={`${styles.scrubber} ${styles.miniScrubber}`}>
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

      <button
        type="button"
        className={styles.expandButton}
        onClick={() => setExpanded(true)}
        aria-label={t("expand")}
      >
        <Icon icon={UiExpandIcon} aria-hidden />
      </button>
      <progress
        className={styles.miniProgress}
        max={duration || 1}
        value={Math.min(state.positionSeconds, duration || 0)}
        aria-label={t("playbackProgress")}
      />
    </div>
  );
}
