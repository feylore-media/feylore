import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../app/api";
import { Button, ProgressBar, Select } from "../primitives";
import { FileTriggerButton } from "../ui/FileTriggerButton";
import styles from "./ingest.module.css";

interface UploadLimits {
  maxUploadBytes: number;
  maxUploadFiles: number;
}
interface Destination {
  id: string;
  name: string;
  module: string;
}
interface SelectedFile {
  file: File;
  destinations: Destination[];
  destinationId: string;
}
interface ImportedItem {
  id: string;
  filename: string;
  userStatus: string;
  outcome: string | null;
  workType: string | null;
  workId: string | null;
  issue?: { message: string; actions: string[] } | null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function workHref(item: ImportedItem): string | null {
  if (!item.workId) return null;
  switch (item.workType) {
    case "book":
      return `/books/${encodeURIComponent(item.workId)}`;
    case "audiobook":
      return `/audiobooks/${encodeURIComponent(item.workId)}`;
    case "album":
      return `/music/albums/${encodeURIComponent(item.workId)}`;
    case "movie":
      return `/movies/${encodeURIComponent(item.workId)}`;
    default:
      return null;
  }
}

function uploadWithProgress(
  form: FormData,
  destinations: string[],
  onProgress: (percent: number) => void,
): Promise<{ uploadId: string; ingestItemIds: string[] }> {
  return new Promise((resolve, reject) => {
    const query = new URLSearchParams({
      destinationLibraryIds: JSON.stringify(destinations),
    });
    const request = new XMLHttpRequest();
    request.open("POST", `/api/v1/ingest/upload?${query}`);
    request.withCredentials = true;
    request.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress(
          Math.min(100, Math.round((event.loaded / event.total) * 100)),
        );
    };
    request.onerror = () => reject(new Error("uploadFailed"));
    request.onabort = () => reject(new Error("uploadFailed"));
    request.onload = () => {
      let body: {
        data?: { uploadId?: string; ingestItemIds?: string[] };
        error?: { message?: string };
      };
      try {
        body = JSON.parse(request.responseText) as typeof body;
      } catch {
        reject(new Error("uploadFailed"));
        return;
      }
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(body.error?.message || "uploadFailed"));
        return;
      }
      if (!body.data?.uploadId || !body.data.ingestItemIds) {
        reject(new Error("uploadFailed"));
        return;
      }
      resolve(body.data as { uploadId: string; ingestItemIds: string[] });
    };
    request.send(form);
  });
}

export function UploadPanel() {
  const { t } = useTranslation("ingest");
  const [limits, setLimits] = useState<UploadLimits | null>(null);
  const [selection, setSelection] = useState<SelectedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<ImportedItem[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [dragging, setDragging] = useState(false);

  const loadLimits = useCallback(async () => {
    if (limits) return limits;
    const response = await api<{ data: UploadLimits }>("/ingest/upload-limits");
    setLimits(response.data);
    return response.data;
  }, [limits]);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (!itemsRef.current.length || document.hidden) return;
      const reports = await Promise.all(
        itemsRef.current.map(async (item) => {
          try {
            const result = await api<{ data: ImportedItem }>(
              `/ingest/items/${item.id}/report`,
            );
            return result.data;
          } catch {
            return item;
          }
        }),
      );
      if (active) setItems(reports);
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [items.length]);

  async function chooseFiles(files: FileList | File[] | null) {
    if (!files?.length) return;
    setError(null);
    try {
      const next: SelectedFile[] = await Promise.all(
        Array.from(files).map(async (file) => {
          const response = await api<{ data: Destination[] }>(
            `/ingest/upload-destinations?${new URLSearchParams({ filename: file.name })}`,
          );
          return {
            file,
            destinations: response.data,
            destinationId:
              response.data.length === 1 ? response.data[0]!.id : "",
          };
        }),
      );
      setSelection((current) => [...current, ...next]);
      await loadLimits();
    } catch {
      setError(t("uploadFailed"));
    }
  }

  const ready = useMemo(
    () =>
      selection.length > 0 &&
      selection.every((entry) =>
        entry.destinations.some(
          (destination) => destination.id === entry.destinationId,
        ),
      ),
    [selection],
  );

  async function submit() {
    if (!ready || uploading) return;
    setError(null);
    setUploading(true);
    setProgress(0);
    try {
      const effective = await loadLimits();
      if (
        selection.length > effective.maxUploadFiles ||
        selection.some((entry) => entry.file.size > effective.maxUploadBytes)
      ) {
        setError(
          t("uploadLimits", {
            files: effective.maxUploadFiles,
            size: formatBytes(effective.maxUploadBytes),
          }),
        );
        return;
      }
      const form = new FormData();
      selection.forEach(({ file }) => form.append("files", file, file.name));
      const result = await uploadWithProgress(
        form,
        selection.map((entry) => entry.destinationId),
        setProgress,
      );
      setItems(
        result.ingestItemIds.map((id, index) => ({
          id,
          filename: selection[index]?.file.name ?? id,
          userStatus: "processing",
          outcome: null,
          workType: null,
          workId: null,
          issue: null,
        })),
      );
      setSelection([]);
      setProgress(100);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message !== "uploadFailed"
          ? cause.message
          : t("uploadFailed"),
      );
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className={styles.uploadPanel}>
      <p className={styles.hint}>{t("quickImportDescription")}</p>
      <div
        className={`${styles.dropZone} ${dragging ? styles.dropZoneActive : ""}`}
        onDragEnter={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node))
            setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void chooseFiles(event.dataTransfer.files);
        }}
      >
        <strong>{t("dropFilesTitle")}</strong>
        <span>{t("dropFilesDescription")}</span>
        <FileTriggerButton
          label={t("browseFiles")}
          allowsMultiple
          isDisabled={uploading}
          onSelect={(files) => void chooseFiles(files)}
        />
      </div>
      {limits ? (
        <p className={styles.limits}>
          {t("uploadLimits", {
            files: limits.maxUploadFiles,
            size: formatBytes(limits.maxUploadBytes),
          })}
        </p>
      ) : null}
      {selection.length > 0 ? (
        <ul className={styles.activityList}>
          {selection.map((entry, index) => (
            <li
              key={`${entry.file.name}:${entry.file.lastModified}:${index}`}
              className={styles.activityItem}
            >
              <div className={styles.activityItemHeader}>
                <strong className={styles.activityFilename}>
                  {entry.file.name}
                </strong>
                <span className={styles.activityMeta}>
                  {formatBytes(entry.file.size)}
                </span>
              </div>
              {entry.destinations.length === 1 ? (
                <p className={styles.activityMeta}>
                  {t("destinationInferred", {
                    module: entry.destinations[0]!.module,
                    name: entry.destinations[0]!.name,
                  })}
                </p>
              ) : entry.destinations.length > 1 ? (
                <label className={styles.destinationField}>
                  {t("chooseDestination")}
                  <Select
                    value={entry.destinationId}
                    onChange={(event) =>
                      setSelection((current) =>
                        current.map((value, selectedIndex) =>
                          selectedIndex === index
                            ? { ...value, destinationId: event.target.value }
                            : value,
                        ),
                      )
                    }
                  >
                    <option value="">
                      {t("chooseDestinationPlaceholder")}
                    </option>
                    {entry.destinations.map((destination) => (
                      <option key={destination.id} value={destination.id}>
                        {destination.name} · {destination.module}
                      </option>
                    ))}
                  </Select>
                </label>
              ) : (
                <p className={styles.error} role="status">
                  {t("noUploadDestination", { filename: entry.file.name })}
                </p>
              )}
              <Button
                type="button"
                disabled={uploading}
                onClick={() =>
                  setSelection((current) =>
                    current.filter(
                      (_, selectedIndex) => selectedIndex !== index,
                    ),
                  )
                }
              >
                {t("removeFile")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {uploading ? (
        <div
          className={styles.transferProgress}
          role="status"
          aria-live="polite"
        >
          <span>{t("transferring", { progress })}</span>
          <ProgressBar value={progress} label={t("fileTransferProgress")} />
        </div>
      ) : null}
      {selection.length > 0 ? (
        <Button
          type="button"
          variant="primary"
          disabled={!ready || uploading}
          onClick={() => void submit()}
        >
          {uploading ? t("transferring", { progress }) : t("addToLibrary")}
        </Button>
      ) : null}
      {items.length > 0 ? (
        <section aria-labelledby="quick-import-results-title">
          <h3 id="quick-import-results-title">{t("addingToLibrary")}</h3>
          <ul className={styles.activityList}>
            {items.map((item) => {
              const href = workHref(item);
              return (
                <li key={item.id} className={styles.activityItem}>
                  <div className={styles.activityItemHeader}>
                    <strong className={styles.activityFilename}>
                      {item.filename}
                    </strong>
                    <span aria-live="polite">
                      {t(`userStatus_${item.userStatus}`, {
                        defaultValue: t("processing"),
                      })}
                    </span>
                  </div>
                  {item.issue ? <p>{item.issue.message}</p> : null}
                  {href ? (
                    <Link to={href}>{t("openImportedMedia")}</Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <Link to="/activity/ingest">{t("viewActivity")}</Link>
        </section>
      ) : null}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
