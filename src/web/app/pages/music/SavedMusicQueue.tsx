import { useEffect, useState, useRef, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../components/primitives";
import { usePlayback } from "../../../playback/context/PlaybackContext";
import {
  readQueue,
  loadQueue,
  queueSnapshot,
  type SavedQueue,
} from "../../../playback/savedQueue";
import { api } from "../../api";
import styles from "../../../components/music/music.module.css";

export function SavedMusicQueue({ userId }: { userId: string }) {
  const { t } = useTranslation("music");
  const { state, restoreMusic } = usePlayback();
  const key = "feylore.music.queue.v1." + userId;
  const [saved, setSaved] = useState(() => readQueue(key));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const { queue, queueIndex } = state;
  const snapshot = useMemo(
    () => queueSnapshot({ queue, queueIndex }),
    [queue, queueIndex],
  );
  function store(value: SavedQueue | null) {
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
      setSaved(value);
      setMessage(value ? t("queueSaved") : "");
    } catch {
      setMessage(t("queueStorageError"));
    }
  }
  async function restore() {
    if (!saved || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const tracks = await loadQueue(
        saved,
        async (id) =>
          (
            await api<{ data: unknown }>(`/representations/${id}/playback`, {
              signal: controller.signal,
            })
          ).data,
      );
      if (!controller.signal.aborted) restoreMusic(tracks, saved.index, queue);
    } catch {
      if (!controller.signal.aborted) setMessage(t("queueLoadError"));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  if (!saved && !snapshot) return null;
  return (
    <section className={styles.homeOverview}>
      <h2>{t("deviceQueue")}</h2>
      <div className={styles.emptyInlineActions}>
        {snapshot && (
          <Button disabled={busy} onPress={() => store(snapshot)}>
            {t(saved ? "replaceQueue" : "saveQueue")}
          </Button>
        )}
        {saved && (
          <>
            <Button disabled={busy} onPress={() => void restore()}>
              {t("playQueue", { total: saved.ids.length })}
            </Button>
            <Button disabled={busy} onPress={() => store(null)}>
              {t("forgetQueue")}
            </Button>
          </>
        )}
      </div>
      <p role="status">{busy ? t("loadingQueue") : message}</p>
    </section>
  );
}
