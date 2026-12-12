import { useAuth } from "../auth-context";
import { ReviewPosition } from "../../downloads/ReviewPosition";
import {
  offlineDownloads,
  offlineMarker,
  deviceSnapshot,
  downloadAccount,
  deviceEnabled,
  setDeviceAccess,
} from "../../downloads/offlineSession";
import { downloadManager } from "../../downloads/manager";
import { PlaybackProvider } from "../../playback/context/PlaybackProvider";
import { MiniPlayer } from "../../playback/components/MiniPlayer";
import { FullPlayer } from "../../playback/components/FullPlayer";
import { VideoPlayer } from "../../playback/components/VideoPlayer";
import { useEffect, useState } from "react";
import { usePlayback } from "../../playback/context/PlaybackContext";
import {
  incompleteDownloads,
  downloadedManifest,
  playbackDownloadUrl,
} from "../../downloads/playback";
import { useTranslation } from "react-i18next";
import type { DownloadPublic } from "@shared/downloads";
import { Button, Checkbox } from "../../components/primitives";
import { EmptyState, LoadingState } from "../../components/states";
import { useDownloads } from "../../downloads/useDownloads";
import styles from "./pages.module.css";

function formatSize(bytes: number | null): string {
  if (bytes == null || bytes === 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function progressPercent(
  d: DownloadPublic,
  activeProgress: Record<string, number>,
): number | null {
  const downloaded = activeProgress[d.id] ?? d.bytesDownloaded;
  if (d.bytesTotal == null || downloaded == null || d.bytesTotal === 0)
    return null;
  return Math.min(100, Math.round((downloaded / d.bytesTotal) * 100));
}

function useIncompleteDownloads(items?: DownloadPublic[]) {
  const [ids, setIds] = useState(new Set<string>());
  useEffect(() => {
    if (!items?.length) return;
    let current = 0;
    const check = () => {
      const request = ++current;
      void incompleteDownloads(items)
        .then((result) => {
          if (current === request) setIds(result);
        })
        .catch(() => {
          /* Recheck individual files on play. */
        });
    };
    check();
    window.addEventListener("focus", check);
    return () => {
      current++;
      window.removeEventListener("focus", check);
    };
  }, [items]);
  return ids;
}

function DownloadRow({
  incomplete,
  download,
  activeProgress,
  onRemove,
  onRetry,
}: {
  incomplete?: boolean;
  download: DownloadPublic;
  activeProgress: Record<string, number>;
  onRemove?: (id: string) => void;
  onRetry?: (d: DownloadPublic) => void;
}) {
  const { t } = useTranslation("downloads");
  const { playManifest } = usePlayback();
  const [starting, setStarting] = useState(false);
  const [repairFailed, setRepairFailed] = useState(false);
  const [missing, setMissing] = useState(false);
  async function play() {
    setStarting(true);
    setMissing(false);
    try {
      await playManifest(await downloadedManifest(download), {
        downloadId: download.id,
      });
    } catch {
      setMissing(true);
    } finally {
      setStarting(false);
    }
  }
  const title =
    download.title ??
    (download.format ? download.format.toUpperCase() : t("unknownTitle"));
  const percent = progressPercent(download, activeProgress);

  let statusLabel = t("statusQueued");
  if (download.status === "in_progress") statusLabel = t("statusDownloading");
  if (download.status === "available")
    statusLabel = t(incomplete || missing ? "needsRepair" : "statusAvailable");
  if (download.status === "failed") statusLabel = t("statusFailed");

  return (
    <li className={styles.listItem}>
      <div>
        <strong>{title}</strong>
        {download.format && download.title && (
          <span className={styles.lead}>
            {" "}
            · {download.format.toUpperCase()}
          </span>
        )}
      </div>
      <p className={styles.lead}>
        {statusLabel}
        {formatSize(download.bytesTotal) &&
          ` · ${formatSize(download.bytesTotal)}`}
        {percent != null && ` · ${t("progress", { percent })}`}
      </p>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "var(--space-2)",
          marginTop: "var(--space-2)",
        }}
      >
        {!incomplete && playbackDownloadUrl(download) && (
          <Button type="button" disabled={starting} onClick={() => void play()}>
            {t("playLocal")}
          </Button>
        )}
        {(incomplete || missing) && <p role="alert">{t("missingMedia")}</p>}
        {repairFailed && <p role="alert">{t("repairFailed")}</p>}
        {onRetry &&
          (download.status === "failed" ||
            (download.preparePayload &&
              (download.status === "in_progress" ||
                download.status === "available"))) && (
            <Button
              type="button"
              disabled={starting}
              onClick={async () => {
                setStarting(true);
                setRepairFailed(false);
                try {
                  await onRetry(download);
                  setMissing(false);
                } catch {
                  setRepairFailed(true);
                } finally {
                  setStarting(false);
                }
              }}
            >
              {t(
                download.status === "available"
                  ? "repair"
                  : download.status === "in_progress"
                    ? "resumeDownload"
                    : "retry",
              )}
            </Button>
          )}
        {onRemove &&
          !starting &&
          download.status !== "in_progress" &&
          download.status !== "queued" && (
            <Button type="button" onClick={() => onRemove(download.id)}>
              {t("remove")}
            </Button>
          )}
      </div>
      {onRemove && playbackDownloadUrl(download) && (
        <ReviewPosition download={download} />
      )}
    </li>
  );
}

function DownloadSection({
  title,
  items,
  activeProgress,
  onRemove,
  onRetry,
}: {
  title: string;
  items: DownloadPublic[];
  activeProgress: Record<string, number>;
  onRemove: (id: string) => void;
  onRetry: (d: DownloadPublic) => void;
}) {
  const incomplete = useIncompleteDownloads(items);
  if (items.length === 0) return null;
  return (
    <section style={{ marginBottom: "var(--space-6)" }}>
      <h2>{title}</h2>
      <ul className={styles.list}>
        {items.map((d) => (
          <DownloadRow
            key={d.id}
            incomplete={incomplete.has(d.id)}
            download={d}
            activeProgress={activeProgress}
            onRemove={onRemove}
            onRetry={onRetry}
          />
        ))}
      </ul>
    </section>
  );
}

function DeviceAccess() {
  const { user } = useAuth();
  const { t } = useTranslation("downloads");
  const marker = downloadAccount(user?.id);
  const [enabled, setEnabled] = useState(() => deviceEnabled(marker));
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const update = () => setEnabled(deviceEnabled(marker));
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, [marker]);
  return (
    <section>
      <Checkbox
        isSelected={enabled}
        onChange={(next) => {
          const saved = setDeviceAccess(marker, next);
          setFailed(!saved);
          setEnabled(deviceEnabled(marker));
        }}
      >
        {t("trustDevice")}
      </Checkbox>
      <p className={styles.lead}>{t("trustWarning")}</p>
      {failed && <p role="alert">{t("trustFailed")}</p>}
    </section>
  );
}

export function DownloadsPage() {
  const { t } = useTranslation("downloads");
  const {
    grouped,
    loading,
    activeProgress,
    removeDownload,
    startDownload,
    repairDownload,
  } = useDownloads();

  if (loading) return <LoadingState />;

  const hasAny =
    grouped.active.length +
      grouped.queued.length +
      grouped.available.length +
      grouped.failed.length >
    0;

  if (!hasAny) {
    return (
      <div className={styles.page}>
        <h1>{t("title")}</h1>
        <DeviceAccess />
        <EmptyState
          titleKey="emptyTitle"
          detailKey="emptyDetail"
          ns="downloads"
        />
      </div>
    );
  }

  async function handleRetry(d: DownloadPublic) {
    if (d.status !== "failed") return repairDownload(d.id);
    await startDownload(
      d.fileId,
      d.preparePayload?.representationId ?? d.representationId ?? undefined,
      true,
    );
    await removeDownload(d.id);
  }

  return (
    <div className={styles.page}>
      <h1>{t("title")}</h1>
      <DeviceAccess />
      <DownloadSection
        title={t("sectionActive")}
        items={grouped.active}
        activeProgress={activeProgress}
        onRemove={removeDownload}
        onRetry={handleRetry}
      />
      <DownloadSection
        title={t("sectionQueued")}
        items={grouped.queued}
        activeProgress={activeProgress}
        onRemove={removeDownload}
        onRetry={handleRetry}
      />
      <DownloadSection
        title={t("sectionSaved")}
        items={grouped.available}
        activeProgress={activeProgress}
        onRemove={removeDownload}
        onRetry={handleRetry}
      />
      <DownloadSection
        title={t("sectionFailed")}
        items={grouped.failed}
        activeProgress={activeProgress}
        onRemove={removeDownload}
        onRetry={handleRetry}
      />
    </div>
  );
}

export function OfflineDownloads() {
  const { t } = useTranslation("downloads");
  const [rows, setRows] = useState<DownloadPublic[]>();
  const incomplete = useIncompleteDownloads(rows);
  useEffect(() => {
    let active = true;
    const invalidate = (e: StorageEvent) => {
      if (
        !e.key ||
        e.key === offlineMarker ||
        (e.key === deviceSnapshot && !e.newValue)
      ) {
        active = false;
        setRows([]);
      }
    };
    window.addEventListener("storage", invalidate);
    void downloadManager
      .listDownloads()
      .then((records) => {
        if (active)
          setRows(
            offlineDownloads().filter((row) =>
              records.some(
                (record) =>
                  record.id === row.id && record.fileId === row.fileId,
              ),
            ),
          );
      })
      .catch(() => {
        if (active) setRows([]);
      });
    return () => {
      active = false;
      window.removeEventListener("storage", invalidate);
    };
  }, []);
  return (
    <main className={styles.page}>
      <h1>{t("sectionSaved")}</h1>
      <p>{t("offlineHint")}</p>
      <Button onClick={() => window.location.reload()}>{t("reconnect")}</Button>
      {!rows ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <p>{t("emptyTitle")}</p>
      ) : (
        <PlaybackProvider offlineOnly>
          <ul className={styles.list}>
            {rows.map((download) => (
              <DownloadRow
                key={download.id}
                incomplete={incomplete.has(download.id)}
                download={download}
                activeProgress={{}}
              />
            ))}
          </ul>
          <MiniPlayer />
          <FullPlayer />
          <VideoPlayer />
        </PlaybackProvider>
      )}
    </main>
  );
}
