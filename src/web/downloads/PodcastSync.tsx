import { useEffect, useRef } from "react";
import type {
  PodcastEpisodeListItem,
  PodcastPrepareResult,
  PodcastShowDetail,
} from "@shared/podcasts";
import { PERMISSIONS } from "@shared/permissions";
import { playbackManifestSchema } from "@shared/playback";
import type { DownloadPublic } from "@shared/downloads";
import { useAccountApi } from "../app/useAccountApi";
import { useAuth } from "../app/auth-context";
import { usePlayback } from "../playback/context/PlaybackContext";
import { useDownloads } from "./useDownloads";
import {
  latestEpisodes,
  podcastOptions,
  readPodcastOptions,
  shouldRetire,
} from "./podcastPolicy";
import { downloadAccount } from "./offlineSession";
import { downloadedManifest } from "./playback";
import { downloadManager } from "./manager";
import { downloadCheckpoint, pendingPosition } from "./position";

import { eventName } from "./podcastPolicy";
export function PodcastSync() {
  const api = useAccountApi();
  const { user } = useAuth();
  const { state } = usePlayback();
  const active = useRef(state.currentItem?.downloadId);
  active.current = state.currentItem?.downloadId;
  const { startDownload, removeDownload, repairDownload } = useDownloads(false);
  useEffect(() => {
    if (
      !user ||
      ![
        PERMISSIONS.PODCASTS_READ,
        PERMISSIONS.DOWNLOADS_MANAGE,
        PERMISSIONS.FILES_STREAM,
      ].every((p) => user.permissions.includes(p))
    )
      return;
    const uid = user.id;
    const prefix = podcastOptions(uid);
    const controller = new AbortController();
    const { signal } = controller;
    async function sync(key: string, manual: boolean) {
      const options = readPodcastOptions(key);
      const marker = downloadAccount(uid);
      if (
        !marker ||
        !navigator.onLine ||
        !options.limit ||
        !options.slug ||
        (!manual && !options.background)
      )
        return;
      const check = () => {
        signal.throwIfAborted();
        if (
          downloadAccount(uid) !== marker ||
          JSON.stringify(readPodcastOptions(key)) !== JSON.stringify(options)
        )
          throw Error("Podcast settings changed");
      };
      const status = (status: string) =>
        window.dispatchEvent(
          new CustomEvent("feylore-podcast-status", {
            detail: { key, status },
          }),
        );
      const path = "/podcasts/" + encodeURIComponent(options.slug);
      check();
      status("checkingDownloads");
      const { data: show } = await api<{ data: PodcastShowDetail }>(path, {
        signal,
      });
      if (
        !show.subscribed ||
        show.local ||
        key !== podcastOptions(uid, show.id)
      )
        return;
      const { data: episodes } = await api<{ data: PodcastEpisodeListItem[] }>(
        path + "/episodes",
        { signal },
      );
      const latest = latestEpisodes(episodes, options.limit);
      if (!latest.length) {
        status("downloadsChecked");
        return;
      }
      const { data: rows } = await api<{ data: DownloadPublic[] }>(
        "/downloads",
        { signal },
      );
      const local = new Set(
        (await downloadManager.listDownloads()).map((d) => d.id),
      );
      const auto = (id: string) =>
        key.replace(".auto.", ".managed.") + "." + id;
      const rep = (row: DownloadPublic) =>
        row.preparePayload?.representationId ?? row.representationId;
      const played = async (id: string) =>
        options.removePlayed &&
        (
          await api<{ data: { locator: { completed?: boolean } } | null }>(
            "/playback/progress?subjectType=podcast_episode&subjectId=" +
              encodeURIComponent(id),
            { signal },
          )
        ).data?.locator?.completed === true;
      let ready = true;
      let failed = false;
      for (const episode of latest) {
        check();
        try {
          if (await played(episode.id)) continue;
          let id = episode.representationId;
          if (!id || episode.prepareStatus !== "ready") {
            check();
            const result = await api<{ data: PodcastPrepareResult }>(
              path +
                "/episodes/" +
                encodeURIComponent(episode.slug) +
                "/prepare",
              { method: "POST", signal },
            );
            id = result.data.representationId;
            if (result.data.prepareStatus !== "ready" || !id)
              throw Error("Episode unavailable");
          }
          const saved = rows.find(
            (r) => rep(r) === id && r.status === "available" && local.has(r.id),
          );
          if (saved) {
            try {
              await downloadedManifest(saved);
            } catch {
              check();
              await repairDownload(saved.id);
              await downloadedManifest(saved);
            }
            continue;
          }
          if (
            rows.some(
              (r) =>
                rep(r) === id &&
                (r.status === "queued" || r.status === "in_progress"),
            )
          ) {
            ready = false;
            continue;
          }
          const manifest = playbackManifestSchema.parse(
            (
              await api<{ data: unknown }>(
                "/representations/" + id + "/playback",
                { signal },
              )
            ).data,
          );
          if (
            manifest.representationId !== id ||
            manifest.subject.type !== "podcast_episode" ||
            manifest.subject.id !== episode.id
          )
            throw Error("Episode mismatch");
          check();
          const created = await startDownload(
            manifest.sources[0]!.fileId,
            id,
            true,
          );
          check();
          if (!rows.some((row) => row.id === created))
            localStorage.setItem(auto(created), episode.id + "/" + id);
        } catch {
          failed = true;
          ready = false;
        }
      }
      for (const row of rows) {
        check();
        if (
          row.status !== "available" ||
          !local.has(row.id) ||
          (!options.trim && !options.removePlayed)
        )
          continue;
        const tag = localStorage.getItem(auto(row.id));
        if (!tag) continue;
        const episode = episodes.find(
          (e) =>
            e.id + "/" + e.representationId === tag &&
            e.representationId === rep(row),
        );
        if (!episode) continue;
        const completed = await played(episode.id);
        check();
        if (
          shouldRetire(options, {
            automatic: true,
            active: active.current === row.id,
            pending: !!pendingPosition(downloadCheckpoint(row.id)),
            played: completed,
            outdated: !latest.includes(episode),
            ready,
          })
        ) {
          await removeDownload(row.id);
          localStorage.removeItem(auto(row.id));
        }
      }
      check();
      status(failed ? "downloadProblem" : "downloadsChecked");
    }
    let tasks = Promise.resolve();
    function enqueue(key: string, manual = false) {
      if (!key.startsWith(prefix)) return;
      tasks = tasks
        .then(async () => {
          if (signal.aborted) return;
          if (navigator.locks)
            await navigator.locks.request("feylore:" + key, { signal }, () =>
              sync(key, manual),
            );
          else await sync(key, manual);
        })
        .catch(() => {
          if (!signal.aborted)
            window.dispatchEvent(
              new CustomEvent("feylore-podcast-status", {
                detail: { key, status: "downloadProblem" },
              }),
            );
        });
    }
    function scan() {
      try {
        for (const k of Object.keys(localStorage))
          if (k.startsWith(prefix) && readPodcastOptions(k).background)
            enqueue(k);
      } catch {
        /* Storage disabled */
      }
    }
    const request = (e: Event) => {
      const key = (e as CustomEvent).detail;
      if (typeof key === "string") enqueue(key, true);
    };
    window.addEventListener(eventName, request);
    window.addEventListener("online", scan);
    const timer = setInterval(scan, 1800000);
    scan();
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("online", scan);
      window.removeEventListener(eventName, request);
    };
  }, [user, startDownload, removeDownload, repairDownload, api]);
  return null;
}
