import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { VideoMarkerPublic } from "@shared/video-domain";
import { api } from "../../app/api";
import { Slider } from "../../components/ui/Slider";
import { UpNext } from "./UpNext";
import { sidecars, subtitleBlob } from "../subtitles";
import { usePlayback } from "../context/PlaybackContext";
import { formatPlaybackTime, playbackStatusLabel } from "./playbackUtils";
import {
  isPlayToggleActive,
  togglePlaybackAction,
  usePlayerKeyboard,
} from "./usePlayerKeyboard";
import styles from "../playback.module.css";

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const CONTROLS_IDLE_MS = 3200;

const MARKER_LABELS: Record<VideoMarkerPublic["markerType"], string> = {
  intro: "Skip Intro",
  recap: "Skip Recap",
  credits: "Skip Credits",
  post_credits: "Jump to Post-Credits",
  chapter: "Next Chapter",
};

export function VideoPlayer() {
  const { t } = useTranslation("playback");
  const {
    state,
    videoEngine,
    pause,
    resume,
    seek,
    setExpanded,
    stopPlayback,
    replay,
    retry,
    preferences,
  } = usePlayback();
  const overlayRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const idleTimerRef = useRef<number | null>(null);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [markers, setMarkers] = useState<VideoMarkerPublic[]>([]);

  const currentItem = state.currentItem;
  const isVideo = currentItem?.mediaKind === "video";
  const subjectType = currentItem?.subject.type;
  const subjectId = currentItem?.subject.id;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !isVideo) return;
    videoEngine?.attachTo(container);
  }, [videoEngine, currentItem, isVideo]);

  // Fetch skip markers (intro, recap, credits, post-credits) for movies & TV episodes
  useEffect(() => {
    if (
      !isVideo ||
      !subjectId ||
      (subjectType !== "movie" && subjectType !== "tv_episode")
    ) {
      setMarkers([]);
      return;
    }
    let cancelled = false;
    void api<{ data: VideoMarkerPublic[] }>(
      `/video/${subjectType}/${subjectId}/markers`,
    )
      .then((res) => {
        if (!cancelled) setMarkers(res.data ?? []);
      })
      .catch(() => {
        if (!cancelled) setMarkers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isVideo, subjectType, subjectId]);

  // Sync fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const playing = isPlayToggleActive(state.status);

  const wakeControls = useCallback(() => {
    setControlsVisible(true);
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
    if (playing) {
      idleTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
      }, CONTROLS_IDLE_MS);
    }
  }, [playing]);

  useEffect(() => {
    if (!playing) {
      setControlsVisible(true);
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
        idleTimerRef.current = null;
      }
      return;
    }
    wakeControls();
    return () => {
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current);
      }
    };
  }, [playing, wakeControls]);

  const handleToggle = useCallback(() => {
    if (state.status === "error") return retry();
    togglePlaybackAction(state.status, pause, resume, replay);
  }, [state.status, retry, pause, resume, replay]);

  const seekBy = useCallback(
    (delta: number) => {
      const duration = state.durationSeconds ?? 0;
      const next = Math.max(
        0,
        duration > 0
          ? Math.min(duration, state.positionSeconds + delta)
          : state.positionSeconds + delta,
      );
      seek(next);
      wakeControls();
    },
    [state.durationSeconds, state.positionSeconds, seek, wakeControls],
  );

  const toggleFullscreen = useCallback(() => {
    const el = overlayRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else {
      void el.requestFullscreen?.();
    }
  }, []);

  const togglePictureInPicture = useCallback(() => {
    const media = videoEngine?.getMediaElement() as
      | (HTMLVideoElement & {
          requestPictureInPicture?: () => Promise<unknown>;
        })
      | null;
    if (!media) return;
    if (document.pictureInPictureElement) {
      void document.exitPictureInPicture?.();
    } else {
      void media.requestPictureInPicture?.();
    }
  }, [videoEngine]);

  const applyVolume = useCallback(
    (nextVolume: number) => {
      const clamped = Math.max(0, Math.min(1, nextVolume));
      setVolume(clamped);
      const media = videoEngine?.getMediaElement();
      if (media) {
        media.volume = clamped;
        media.muted = clamped === 0;
      }
      setMuted(clamped === 0);
    },
    [videoEngine],
  );

  const toggleMute = useCallback(() => {
    const media = videoEngine?.getMediaElement();
    const nextMuted = !muted;
    setMuted(nextMuted);
    if (media) {
      media.muted = nextMuted;
    }
  }, [muted, videoEngine]);

  const applyPlaybackRate = useCallback(
    (rate: number) => {
      setPlaybackRate(rate);
      const media = videoEngine?.getMediaElement();
      if (media) {
        media.playbackRate = rate;
      }
    },
    [videoEngine],
  );

  const { handleKeyDown: baseKeyDown } = usePlayerKeyboard({
    enabled: Boolean(isVideo),
    onTogglePlayPause: handleToggle,
    onEscape: () => {
      if (document.fullscreenElement) {
        void document.exitFullscreen?.();
      } else {
        setExpanded(false);
      }
    },
  });

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      baseKeyDown(event);
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      seekBy(-10);
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      seekBy(10);
      return;
    }
    if (event.key === "j" || event.key === "J") {
      event.preventDefault();
      seekBy(-30);
      return;
    }
    if (event.key === "l" || event.key === "L") {
      event.preventDefault();
      seekBy(30);
      return;
    }
    if (event.key === "f" || event.key === "F") {
      event.preventDefault();
      toggleFullscreen();
      return;
    }
    if (event.key === "m" || event.key === "M") {
      event.preventDefault();
      toggleMute();
      return;
    }
    baseKeyDown(event);
  };

  if (!isVideo || !currentItem) return null;

  const duration = state.durationSeconds ?? 0;
  const statusText = playbackStatusLabel(state.status, t);
  const isLive = currentItem.subject.type === "live_tv_channel";

  const activeSkipMarker = !isLive
    ? markers.find(
        (m) =>
          m.markerType !== "chapter" &&
          state.positionSeconds >= m.startSeconds &&
          state.positionSeconds < m.endSeconds - 0.5,
      )
    : undefined;

  const pipSupported =
    typeof document !== "undefined" &&
    "pictureInPictureEnabled" in document &&
    Boolean(document.pictureInPictureEnabled);

  return (
    <div
      ref={overlayRef}
      className={`${styles.videoPlayerOverlay} ${!controlsVisible ? styles.videoPlayerIdle : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={t("nowPlaying")}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onMouseMove={wakeControls}
      onTouchStart={wakeControls}
    >
      <div
        className={`${styles.videoPlayerHeader} ${!controlsVisible ? styles.videoChromeHidden : ""}`}
      >
        <div className={styles.videoPlayerTitle}>
          <div>{currentItem.title}</div>
          {currentItem.subtitle ? (
            <div className={styles.videoPlayerSubtitle}>
              {currentItem.subtitle}
            </div>
          ) : null}
        </div>
        <button
          type="button"
          className={styles.playerButton}
          onClick={() => stopPlayback()}
        >
          {t("close")}
        </button>
      </div>

      {currentItem.subject.type === "tv_episode" &&
        preferences.autoplayNextEpisode &&
        !currentItem.downloadId &&
        !currentItem.offlineOnly &&
        state.status === "ended" &&
        state.queueIndex === state.queue.length - 1 && (
          <UpNext key={currentItem.id} episodeId={currentItem.subject.id} />
        )}

      <div
        ref={containerRef}
        className={styles.videoPlayerSurface}
        onClick={handleToggle}
        onDoubleClick={toggleFullscreen}
      />

      {activeSkipMarker && (
        <button
          type="button"
          className={styles.skipMarkerButton}
          onClick={() => {
            seek(activeSkipMarker.endSeconds);
            wakeControls();
          }}
        >
          {activeSkipMarker.label || MARKER_LABELS[activeSkipMarker.markerType]}
        </button>
      )}

      <div
        className={`${styles.videoPlayerControls} ${!controlsVisible ? styles.videoChromeHidden : ""}`}
      >
        {!isLive && (
          <div className={styles.videoPlayerProgressRow}>
            <span className={styles.timeLabel}>
              {formatPlaybackTime(state.positionSeconds)}
            </span>
            <div className={styles.videoSliderWrap}>
              <Slider
                aria-label={t("seek")}
                minValue={0}
                maxValue={duration > 0 ? duration : 100}
                step={0.5}
                value={Math.min(state.positionSeconds, duration || 100)}
                onChange={(val) => seek(val)}
              />
            </div>
            <span className={styles.timeLabel}>
              {formatPlaybackTime(duration)}
            </span>
          </div>
        )}

        <div className={styles.videoPlayerActions}>
          <button
            type="button"
            className={styles.playerButtonPrimary}
            onClick={handleToggle}
          >
            {state.status === "error"
              ? t("retry")
              : playing
                ? t("pause")
                : t("play")}
          </button>

          {!isLive && (
            <>
              <button
                type="button"
                className={styles.playerButton}
                onClick={() => seekBy(-10)}
                aria-label="Seek back 10 seconds"
              >
                -10s
              </button>
              <button
                type="button"
                className={styles.playerButton}
                onClick={() => seekBy(30)}
                aria-label="Seek forward 30 seconds"
              >
                +30s
              </button>
            </>
          )}

          <button
            type="button"
            className={styles.playerButton}
            onClick={toggleMute}
            aria-label={muted ? "Unmute" : "Mute"}
          >
            {muted ? "Muted" : "Audio"}
          </button>

          <div className={styles.videoVolumeSlider}>
            <Slider
              aria-label="Volume"
              minValue={0}
              maxValue={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={applyVolume}
            />
          </div>

          {!isLive && (
            <label className={styles.videoSelectLabel}>
              <span className="sr-only">Playback speed</span>
              <select
                aria-label="Playback speed"
                className={styles.videoSelect}
                value={playbackRate}
                onChange={(e) => applyPlaybackRate(Number(e.target.value))}
              >
                {PLAYBACK_RATES.map((rate) => (
                  <option key={rate} value={rate}>
                    {rate}×
                  </option>
                ))}
              </select>
            </label>
          )}

          <span role="status" className={styles.playerStatus}>
            {statusText}
          </span>

          <VideoTracks
            key={currentItem.id}
            cached={!!currentItem.downloadId}
            files={sidecars(currentItem)}
            video={videoEngine?.getMediaElement() ?? null}
            captionsEnabledByDefault={preferences.captionsEnabledByDefault}
            preferredCaptionLanguage={preferences.preferredCaptionLanguage}
          />

          {pipSupported && (
            <button
              type="button"
              className={styles.playerButton}
              onClick={togglePictureInPicture}
              aria-label="Picture in Picture"
            >
              PiP
            </button>
          )}

          <button
            type="button"
            className={styles.playerButton}
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
          >
            {isFullscreen ? "Exit FS" : "Fullscreen"}
          </button>
        </div>
      </div>
    </div>
  );
}

type NativeAudioTracks = EventTarget &
  ArrayLike<{
    label: string;
    language: string;
    enabled: boolean;
  }>;

function VideoTracks({
  cached,
  video,
  files,
  captionsEnabledByDefault,
  preferredCaptionLanguage,
}: {
  video: HTMLVideoElement | null;
  cached: boolean;
  files: ReturnType<typeof sidecars>;
  captionsEnabledByDefault: boolean;
  preferredCaptionLanguage: string | null;
}) {
  const { t } = useTranslation("playback");
  const [, refresh] = useReducer((n) => n + 1, 0);
  const [file, setFile] = useState("");
  const [failed, setFailed] = useState(false);
  const autoAppliedRef = useRef(false);
  const external = useRef<HTMLTrackElement | null>(null);

  useEffect(() => {
    if (!video || !file) return;
    const controller = new AbortController();
    const track = document.createElement("track");
    track.kind = "subtitles";
    track.label = t("captions");
    const fail = () => {
      if (!controller.signal.aborted) {
        setFile("");
        setFailed(true);
      }
    };
    track.onerror = fail;
    let src: string | undefined;
    void subtitleBlob(file, controller.signal, cached)
      .then((blob) => {
        if (controller.signal.aborted) return;
        src = URL.createObjectURL(blob);
        track.src = src;
        external.current = track;
        video.appendChild(track);
        track.track.mode = "showing";
      })
      .catch(fail);
    return () => {
      controller.abort();
      external.current = null;
      track.remove();
      if (src) URL.revokeObjectURL(src);
    };
  }, [video, file, t, cached]);

  const text = video?.textTracks;
  const audio = (
    video as (HTMLVideoElement & { audioTracks?: NativeAudioTracks }) | null
  )?.audioTracks;

  useEffect(() => {
    const lists = [text, audio];
    const events = ["addtrack", "removetrack", "change"];
    for (const list of lists)
      for (const event of events) list?.addEventListener(event, refresh);
    video?.addEventListener("loadedmetadata", refresh);
    return () => {
      for (const list of lists)
        for (const event of events) list?.removeEventListener(event, refresh);
      video?.removeEventListener("loadedmetadata", refresh);
    };
  }, [text, audio, video]);

  const captions = Array.from(text ?? []).filter(
    (track) =>
      track !== external.current?.track &&
      (track.kind === "captions" || track.kind === "subtitles"),
  );

  useEffect(() => {
    if (!captionsEnabledByDefault || autoAppliedRef.current) return;
    if (captions.length === 0 && files.length === 0) return;
    const prefLang = preferredCaptionLanguage?.trim().toLowerCase() ?? "";
    if (captions.length > 0) {
      const matchIndex = prefLang
        ? captions.findIndex(
            (track) =>
              track.language.toLowerCase().startsWith(prefLang) ||
              track.label.toLowerCase().includes(prefLang),
          )
        : 0;
      const chosen = matchIndex >= 0 ? matchIndex : 0;
      captions.forEach((track, i) => {
        track.mode = i === chosen ? "showing" : "disabled";
      });
      autoAppliedRef.current = true;
      refresh();
      return;
    }
    if (files.length > 0) {
      const matchedFile = prefLang
        ? files.find((f) => f.url.toLowerCase().includes(prefLang))
        : files[0];
      setFile((matchedFile ?? files[0])!.url);
      autoAppliedRef.current = true;
    }
  }, [captionsEnabledByDefault, preferredCaptionLanguage, captions, files]);

  const languages = Array.from(audio ?? []);
  const option = (track: { label: string; language: string }, i: number) => (
    <option key={i} value={i}>
      {track.label || track.language || t("trackNumber", { number: i + 1 })}
    </option>
  );

  return (
    <>
      {failed && <span role="alert">{t("subtitleError")}</span>}
      {(captions.length > 0 || files.length > 0) && (
        <label className={styles.videoSelectLabel}>
          {t("captions")}{" "}
          <select
            className={styles.videoSelect}
            value={
              file ||
              String(captions.findIndex((track) => track.mode === "showing"))
            }
            onChange={(event) => {
              setFailed(false);
              setFile(
                files.find((f) => f.url === event.target.value)?.url ?? "",
              );
              captions.forEach((track, i) => {
                track.mode =
                  i === Number(event.target.value) ? "showing" : "disabled";
              });
              refresh();
            }}
          >
            <option value={-1}>{t("noCaptions")}</option>
            {captions.map(option)}
            {files.map((f, i) => (
              <option key={f.fileId} value={f.url}>
                {t("subtitleFile", { number: i + 1 })}
              </option>
            ))}
          </select>
        </label>
      )}
      {languages.length > 1 && (
        <label className={styles.videoSelectLabel}>
          {t("audioLanguage")}{" "}
          <select
            className={styles.videoSelect}
            value={languages.findIndex((track) => track.enabled)}
            onChange={(event) => {
              languages.forEach((track, i) => {
                track.enabled = i === Number(event.target.value);
              });
              refresh();
            }}
          >
            {languages.map(option)}
          </select>
        </label>
      )}
    </>
  );
}
