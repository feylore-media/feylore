import { useEffect, useState, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  playbackManifestSchema,
  type PlaybackManifest,
} from "@shared/playback";
import { api } from "../../app/api";
import { usePlayback } from "../context/PlaybackContext";
import styles from "../playback.module.css";

export function UpNext({ episodeId }: { episodeId: string }) {
  const { t } = useTranslation("playback");
  const { playManifest } = usePlayback();
  const [next, setNext] = useState<PlaybackManifest | null>(null);
  const [seconds, setSeconds] = useState(10);
  const [failed, setFailed] = useState(false);
  const cancelled = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ data: unknown }>(`/tv/episodes/${episodeId}/next`, {
      signal: controller.signal,
    })
      .then(({ data }) => {
        if (controller.signal.aborted || !data) return;
        const item = playbackManifestSchema.parse(data);
        if (
          item.subject.type === "tv_episode" &&
          item.subject.id !== episodeId &&
          item.mediaKind === "video"
        )
          setNext(item);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [episodeId]);
  useEffect(() => {
    if (!next || cancelled.current) return;
    if (seconds === 0) {
      cancelled.current = true;
      void playManifest({ ...next, sessionMode: "persistent" });
      return;
    }
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [next, seconds, playManifest]);
  if (failed) return <p role="status">{t("nextFailed")}</p>;
  if (!next) return null;
  return (
    <div className={styles.videoPlayerActions}>
      {t("upNext", { title: next.title, seconds })}
      <button
        type="button"
        className={styles.playerButtonPrimary}
        onClick={() => setSeconds(0)}
      >
        {t("playNext")}
      </button>
      <button
        type="button"
        className={styles.playerButton}
        onClick={() => {
          cancelled.current = true;
          setNext(null);
        }}
      >
        {t("cancelNext")}
      </button>
    </div>
  );
}
