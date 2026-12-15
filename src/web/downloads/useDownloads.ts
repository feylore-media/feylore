import { downloadCheckpoint, saveDownloadPosition } from "./position";
import { useAuth } from "../app/auth-context";
import { rememberDownloads, downloadAccount } from "./offlineSession";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DownloadPublic } from "@shared/downloads";
import { isJobActive, type JobStatus } from "@shared/api";
import { useAccountApi } from "../app/useAccountApi";
import { api as plainApi } from "../app/api";
import { downloadManager } from "./manager";

export class DownloadInProgress extends Error {}

// A route change can unmount the hook while caching continues.
const transfers = new Map<string, Promise<DownloadPublic>>();
function singleTransfer(id: string, run: () => Promise<DownloadPublic>) {
  const existing = transfers.get(id);
  if (existing) return existing;
  const transfer = async () =>
    navigator.locks
      ? navigator.locks.request(
          "feylore:transfer:" + id,
          { ifAvailable: true },
          async (lock) => {
            if (!lock)
              throw new DownloadInProgress("Download already in progress");
            return run();
          },
        )
      : run();
  const task = transfer().finally(() => transfers.delete(id));
  transfers.set(id, task);
  return task;
}

const POLL_INTERVAL_MS = 2000;

async function pollJobUntilComplete(
  jobId: string,
  api: typeof plainApi,
): Promise<JobStatus> {
  for (;;) {
    const res = await api<{ data: { status: JobStatus; error?: string } }>(
      `/jobs/${jobId}`,
    );
    if (!isJobActive(res.data.status)) {
      if (res.data.status === "failed") {
        throw new Error(res.data.error ?? "Download preparation failed");
      }
      return res.data.status;
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
}

export async function executeDownloadCaching(
  downloadId: string,
  jobId: string | null,
  onProgress?: (bytesDownloaded: number) => void,
  api = plainApi,
): Promise<DownloadPublic> {
  if (jobId) await pollJobUntilComplete(jobId, api);

  const detail = await api<{ data: DownloadPublic }>(
    `/downloads/${downloadId}`,
  );
  const complete = detail.data.status === "available";
  if (!complete && detail.data.status !== "in_progress")
    throw Error("Download unavailable");
  const urls = detail.data.preparePayload?.urls;
  if (!urls?.length) {
    throw new Error("Download has no prepared URLs");
  }

  await downloadManager.fetchAndCache(
    downloadId,
    detail.data.fileId,
    urls,
    async (bytesDownloaded) => {
      onProgress?.(bytesDownloaded);
      if (complete) return;
      await api(`/downloads/${downloadId}`, {
        method: "PATCH",
        body: JSON.stringify({ bytesDownloaded }),
      });
    },
    jobId === null,
  );
  if (complete) return detail.data;

  const completed = await api<{ data: DownloadPublic }>(
    `/downloads/${downloadId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ status: "available" }),
    },
  );
  return completed.data;
}

export function useDownloads(enabled = true) {
  const { user } = useAuth();
  const api = useAccountApi();
  const [downloads, setDownloads] = useState<DownloadPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeProgress, setActiveProgress] = useState<Record<string, number>>(
    {},
  );
  const runningRef = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const marker = downloadAccount(user?.id);
      const res = await api<{ data: DownloadPublic[] }>("/downloads");
      rememberDownloads(marker, res.data);
      setDownloads(res.data.filter((d) => d.status !== "removed"));
    } finally {
      setLoading(false);
    }
  }, [user?.id, api]);

  useEffect(() => {
    if (enabled) void refresh().catch(() => setLoading(false));
  }, [refresh, enabled]);

  const startDownload = useCallback(
    async (
      fileId: string,
      representationId?: string,
      wait = false,
      onCreated?: (id: string) => void,
    ) => {
      const res = await api<{ data: { id: string; jobId: string } }>(
        "/downloads",
        {
          method: "POST",
          body: JSON.stringify({ fileId, representationId }),
        },
      );
      const { id, jobId } = res.data;
      onCreated?.(id);
      await refresh();

      if (runningRef.current.has(id)) return id;
      runningRef.current.add(id);

      const complete = singleTransfer(id, () =>
        executeDownloadCaching(
          id,
          jobId,
          (bytes) => {
            setActiveProgress((prev) => ({ ...prev, [id]: bytes }));
          },
          api,
        ),
      )
        .then(() => refresh())
        .catch(async (error) => {
          await refresh();
          if (wait) throw error;
        })
        .finally(() => {
          runningRef.current.delete(id);
          setActiveProgress((prev) => {
            const next = { ...prev };
            delete next[id];
            return next;
          });
        });

      if (wait) await complete;
      else void complete.catch(() => {});
      return id;
    },
    [refresh, api],
  );

  const repairDownload = useCallback(
    async (id: string) => {
      await singleTransfer(id, () =>
        executeDownloadCaching(id, null, undefined, api),
      );
      await refresh();
    },
    [refresh, api],
  );

  const removeDownload = useCallback(
    async (id: string) => {
      const checkpoint = downloadCheckpoint(id);
      // Leave the row visible for retry if local storage is unavailable.
      await downloadManager.removeDownload(id);
      await api(`/downloads/${id}`, { method: "DELETE" });
      if (downloadCheckpoint(id) === checkpoint) saveDownloadPosition(id);
      await refresh();
    },
    [refresh, api],
  );

  const getDownloadForFile = useCallback(
    (fileId: string) =>
      downloads.find(
        (d) =>
          d.fileId === fileId &&
          d.status !== "removed" &&
          d.status !== "failed",
      ) ?? downloads.find((d) => d.fileId === fileId && d.status === "failed"),
    [downloads],
  );

  const grouped = useMemo(() => {
    const active: DownloadPublic[] = [];
    const queued: DownloadPublic[] = [];
    const available: DownloadPublic[] = [];
    const failed: DownloadPublic[] = [];

    for (const d of downloads) {
      switch (d.status) {
        case "in_progress":
          active.push(d);
          break;
        case "queued":
          queued.push(d);
          break;
        case "available":
          available.push(d);
          break;
        case "failed":
          failed.push(d);
          break;
      }
    }

    return { active, queued, available, failed };
  }, [downloads]);

  return {
    downloads,
    grouped,
    loading,
    activeProgress,
    refresh,
    startDownload,
    repairDownload,
    removeDownload,
    getDownloadForFile,
  };
}
