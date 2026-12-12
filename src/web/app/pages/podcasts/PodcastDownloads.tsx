import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type {
  PodcastEpisodeListItem,
  PodcastPrepareResult,
} from "@shared/podcasts";
import { playbackManifestSchema } from "@shared/playback";
import type { DownloadPublic } from "@shared/downloads";
import { useDownloads } from "../../../downloads/useDownloads";
import {
  latestEpisodes,
  podcastLimits,
} from "../../../downloads/podcastPolicy";
import { downloadAccount } from "../../../downloads/offlineSession";
import { downloadManager } from "../../../downloads/manager";
import { api } from "../../api";

export function PodcastDownloads({
  userId,
  showId,
  slug,
  episodes,
}: {
  userId: string;
  showId: string;
  slug: string;
  episodes: PodcastEpisodeListItem[];
}) {
  const { t } = useTranslation("podcasts");
  const key = "feylore.podcasts.auto." + userId + "." + showId;
  const { startDownload } = useDownloads(false);
  const [limit, setLimit] = useState(() => {
    try {
      const n = Number(localStorage.getItem(key));
      return podcastLimits.includes(n) ? n : 0;
    } catch {
      return 0;
    }
  });
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!limit) return;
    const controller = new AbortController();
    const { signal } = controller;
    const account = downloadAccount(userId);
    const check = () => {
      signal.throwIfAborted();
      if (!account || account !== downloadAccount(userId))
        throw Error("Account changed");
    };
    async function run() {
      check();
      setMessage(t("checkingDownloads"));
      const { data } = await api<{ data: DownloadPublic[] }>("/downloads", {
        signal,
      });
      const local = new Set(
        (await downloadManager.listDownloads()).map((d) => d.id),
      );
      const existing = new Set(
        data
          .filter(
            (row) =>
              row.status === "queued" ||
              row.status === "in_progress" ||
              (row.status === "available" && local.has(row.id)),
          )
          .map(
            (row) =>
              row.preparePayload?.representationId ?? row.representationId,
          ),
      );
      let failed = false;
      for (const episode of latestEpisodes(episodes, limit)) {
        check();
        try {
          let id = episode.representationId;
          if (!id || episode.prepareStatus !== "ready") {
            const result = await api<{ data: PodcastPrepareResult }>(
              `/podcasts/${slug}/episodes/${episode.slug}/prepare`,
              { method: "POST", signal },
            );
            if (
              result.data.prepareStatus !== "ready" ||
              !result.data.representationId
            ) {
              failed = true;
              continue;
            }
            id = result.data.representationId;
          }
          if (existing.has(id)) continue;
          check();
          const manifest = playbackManifestSchema.parse(
            (
              await api<{ data: unknown }>(`/representations/${id}/playback`, {
                signal,
              })
            ).data,
          );
          if (
            manifest.representationId !== id ||
            manifest.subject.type !== "podcast_episode" ||
            manifest.subject.id !== episode.id
          )
            throw Error("Episode mismatch");
          check();
          await startDownload(manifest.sources[0]!.fileId, id);
          existing.add(id);
        } catch {
          failed = true;
        }
      }
      check();
      setMessage(failed ? t("downloadProblem") : t("downloadsChecked"));
    }
    void run().catch(() => {
      if (!signal.aborted) setMessage(t("downloadProblem"));
    });
    return () => controller.abort();
  }, [episodes, limit, slug, startDownload, t, userId]);
  return (
    <section>
      <label>
        {t("autoDownload")}{" "}
        <select
          value={limit}
          onChange={(e) => {
            try {
              localStorage.setItem(key, e.target.value);
              setLimit(Number(e.target.value));
              setMessage("");
            } catch {
              setMessage(t("downloadProblem"));
            }
          }}
        >
          {podcastLimits.map((n) => (
            <option key={n} value={n}>
              {n ? t("latestEpisodes", { total: n }) : t("downloadOff")}
            </option>
          ))}
        </select>
      </label>
      <p>
        {t("downloadScope")} <Link to="/downloads">{t("reviewDownloads")}</Link>
      </p>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
