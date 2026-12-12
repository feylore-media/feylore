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
  const [account, setAccount] = useState<SavedQueue | null>(null);
  const [syncing, setSyncing] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    void api<{ data: SavedQueue | null }>("/music/queue", {
      headers: { "x-feylore-expected-user-id": userId },
      signal: controller.signal,
    })
      .then((r) => {
        if (!controller.signal.aborted) setAccount(r.data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage(t("syncError"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setSyncing(false);
      });
    return () => controller.abort();
  }, [userId, t]);
  async function sync(value: SavedQueue | null) {
    if (syncing) return;
    setSyncing(true);
    try {
      const { data } = await api<{ data: SavedQueue | null }>("/music/queue", {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-feylore-expected-user-id": userId,
        },
        body: JSON.stringify({ queue: value }),
      });
      setAccount(data);
      setMessage(t(data ? "synced" : "removedQueue"));
    } catch {
      setMessage(t("syncError"));
    } finally {
      setSyncing(false);
    }
  }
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
  async function restore(savedQueue = saved) {
    if (!savedQueue || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setMessage("");
    try {
      const tracks = await loadQueue(
        savedQueue,
        async (id) =>
          (
            await api<{ data: unknown }>(`/representations/${id}/playback`, {
              signal: controller.signal,
            })
          ).data,
      );
      if (!controller.signal.aborted)
        restoreMusic(tracks, savedQueue.index, queue);
    } catch {
      if (!controller.signal.aborted) setMessage(t("queueLoadError"));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  if (!account && !saved && !snapshot && !message) return null;
  return (
    <section className={styles.homeOverview}>
      <h2>{t("accountQueue")}</h2>
      <div className={styles.emptyInlineActions}>
        {snapshot && (
          <Button
            disabled={busy || syncing}
            onPress={() => void sync(snapshot)}
          >
            {t(account ? "replaceAccount" : "saveAccount")}
          </Button>
        )}
        {account && (
          <>
            <Button
              disabled={busy || syncing}
              onPress={() => void restore(account)}
            >
              {t("playAccount", { total: account.ids.length })}
            </Button>
            <Button disabled={busy || syncing} onPress={() => void sync(null)}>
              {t("removeAccount")}
            </Button>
          </>
        )}
      </div>
      {(snapshot || saved) && <h2>{t("deviceQueue")}</h2>}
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
