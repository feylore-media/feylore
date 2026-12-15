import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  PlaybackDomain,
  RecentPlayback,
  PlaybackManifest,
} from "@shared/playback";
import { useAccountApi } from "../useAccountApi";
import { Button } from "../../components/primitives";
import { LoadingState } from "../../components/states";
import { usePlayback } from "../../playback/context/PlaybackContext";
import { formatPlaybackTime } from "../../playback/components/playbackUtils";
import styles from "./PlaybackHistoryPage.module.css";

interface Page {
  items: RecentPlayback[];
  next: number | null;
}
export function PlaybackHistoryPage({ domain }: { domain: PlaybackDomain }) {
  const api = useAccountApi();
  const { t } = useTranslation("playback");
  const { playManifest } = usePlayback();
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setPage(undefined);
    setError("");
    void api<{ data: Page }>(
      `/playback/recent?domain=${domain}&offset=${offset}`,
      { signal: controller.signal },
    )
      .then(({ data }) => {
        if (!controller.signal.aborted) setPage(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(t("historyError"));
      });
    return () => controller.abort();
  }, [domain, offset, t, api]);
  async function play(id: string, append: boolean) {
    setBusy(true);
    setError("");
    try {
      const { data } = await api<{ data: PlaybackManifest }>(
        `/representations/${id}/playback`,
      );
      await playManifest(data, { append });
    } catch {
      setError(t("errorLoadingManifest"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h1>{t(domain === "podcasts" ? "podcastHistory" : "history")}</h1>
      {error && <p role="alert">{error}</p>}
      {!page && !error && <LoadingState />}
      {page?.items.length === 0 && <p>{t("emptyHistory")}</p>}
      {page?.items.map(
        ({ representationId, title, subtitle, updatedAt, locator }) => (
          <article key={representationId} className={styles.row}>
            <div>
              <strong>{title}</strong>
              {subtitle && <div>{subtitle}</div>}
              <div>
                <time dateTime={updatedAt}>
                  {new Date(updatedAt).toLocaleString()}
                </time>{" "}
                ·{" "}
                {locator.completed
                  ? t("finished")
                  : formatPlaybackTime(locator.positionSeconds)}
              </div>
            </div>
            <Button
              disabled={busy}
              onClick={() => void play(representationId, false)}
            >
              {t(locator.completed ? "replay" : "play")}
            </Button>
            <Button
              disabled={busy}
              onClick={() => void play(representationId, true)}
            >
              {t("addQueue")}
            </Button>
          </article>
        ),
      )}
      {offset > 0 && (
        <Button onClick={() => setOffset(Math.max(0, offset - 30))}>
          {t("previous")}
        </Button>
      )}
      {page?.next != null && (
        <Button onClick={() => setOffset(page.next!)}>{t("next")}</Button>
      )}
    </section>
  );
}
