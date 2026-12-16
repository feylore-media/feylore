import { UpNext } from "./UpNext";
import { sidecars, subtitleBlob } from "../subtitles";
import { useState } from "react";
import { useEffect, useRef, useReducer } from "react";
import { useTranslation } from "react-i18next";
import { usePlayback } from "../context/PlaybackContext";

import { formatPlaybackTime, playbackStatusLabel } from "./playbackUtils";
import {
  isPlayToggleActive,
  togglePlaybackAction,
  usePlayerKeyboard,
} from "./usePlayerKeyboard";
import styles from "../playback.module.css";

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
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || state.currentItem?.mediaKind !== "video") return;
    videoEngine?.attachTo(container);
  }, [videoEngine, state.currentItem]);

  const handleToggle = () => {
    if (state.status === "error") return retry();
    togglePlaybackAction(state.status, pause, resume, replay);
  };

  const { handleKeyDown } = usePlayerKeyboard({
    enabled: state.currentItem?.mediaKind === "video",
    onTogglePlayPause: handleToggle,
    onEscape: () => setExpanded(false),
  });

  if (state.currentItem?.mediaKind !== "video") return null;

  const duration = state.durationSeconds ?? 0;
  const playing = isPlayToggleActive(state.status);
  const statusText = playbackStatusLabel(state.status, t);

  return (
    <div
      className={styles.videoPlayerOverlay}
      role="dialog"
      aria-modal="true"
      aria-label={t("nowPlaying")}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
    >
      <div className={styles.videoPlayerHeader}>
        <div className={styles.videoPlayerTitle}>
          <div>{state.currentItem.title}</div>
          {state.currentItem.subtitle ? (
            <div className={styles.videoPlayerSubtitle}>
              {state.currentItem.subtitle}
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
      {state.currentItem.subject.type === "tv_episode" &&
        preferences.autoplayNextEpisode &&
        !state.currentItem.downloadId &&
        !state.currentItem.offlineOnly &&
        state.status === "ended" &&
        state.queueIndex === state.queue.length - 1 && (
          <UpNext
            key={state.currentItem.id}
            episodeId={state.currentItem.subject.id}
          />
        )}
      <div ref={containerRef} className={styles.videoPlayerSurface} />
      <div className={styles.videoPlayerControls}>
        {state.currentItem.subject.type !== "live_tv_channel" && (
          <div className={styles.videoPlayerProgressRow}>
            <span className={styles.timeLabel}>
              {formatPlaybackTime(state.positionSeconds)}
            </span>
            <input
              type="range"
              className={styles.seekBar}
              min={0}
              max={duration > 0 ? duration : 100}
              step={0.1}
              value={Math.min(state.positionSeconds, duration || 0)}
              onChange={(e) => seek(parseFloat(e.target.value))}
              aria-label={t("seek")}
            />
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
          <span role="status" className={styles.playerStatus}>
            {statusText}
          </span>
          <VideoTracks
            key={state.currentItem.id}
            cached={!!state.currentItem.downloadId}
            files={sidecars(state.currentItem)}
            video={videoEngine?.getMediaElement() ?? null}
            captionsEnabledByDefault={preferences.captionsEnabledByDefault}
            preferredCaptionLanguage={preferences.preferredCaptionLanguage}
          />
        </div>
      </div>
    </div>
  );
}

// Native alternate audio is exposed by only some media implementations.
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
        <label>
          {t("captions")}{" "}
          <select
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
        <label>
          {t("audioLanguage")}{" "}
          <select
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
