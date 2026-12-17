import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../app/api";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../app/auth-context";
import { Button, ProgressBar, Select } from "../primitives";
import { FileTriggerButton } from "../ui/FileTriggerButton";
import { Icon } from "../icons/Icon";
import { uuidv7 } from "uuidv7";
import {
  UiAudioMediaIcon,
  UiBookMediaIcon,
  UiCloudUploadIcon,
  UiFileMediaIcon,
  UiMusicMediaIcon,
  UiSelectedIcon,
  UiVideoMediaIcon,
  UiCloseIcon,
} from "../icons/ui-icons";
import styles from "./ingest.module.css";

interface UploadLimits {
  maxUploadBytes: number;
  maxUploadFiles: number;
  uploadContractVersion?: number;
}
interface Destination {
  id: string;
  name: string;
  module: string;
}
interface IngestionPreset {
  id: string;
  name: string;
  version: number;
}
interface SelectedFile {
  id: string;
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
  mediaUrl: string | null;
  issue?: { message: string; actions: string[] } | null;
}
interface UploadManifest {
  version: 2;
  uploadId: string;
  presetId: string;
  presetVersion?: number;
  files: {
    clientFileId: string;
    filename: string;
    destinationLibraryId: string;
  }[];
}
interface UploadReceipt {
  clientFileId: string;
  filename: string;
  status: "accepted" | "rejected";
  ingestItemId?: string;
  destinationLibraryId: string;
  policyRevision: { id: string; version: number } | null;
  reason?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function inferredDestinationLabel(module: string, name: string): string {
  return module.toLocaleLowerCase() === name.toLocaleLowerCase()
    ? module
    : `${module} · ${name}`;
}

function fileTypeIcon(file: File, module?: string) {
  switch (module) {
    case "books":
    case "comics":
    case "ttrpg":
      return UiBookMediaIcon;
    case "audiobooks":
    case "podcasts":
      return UiAudioMediaIcon;
    case "music":
      return UiMusicMediaIcon;
    case "movies":
    case "tv":
      return UiVideoMediaIcon;
  }

  const extension = file.name.split(".").at(-1)?.toLowerCase();
  if (
    ["epub", "pdf", "mobi", "azw", "azw3", "fb2", "cbz", "cbr"].includes(
      extension ?? "",
    )
  )
    return UiBookMediaIcon;
  if (
    ["mp3", "m4a", "m4b", "flac", "wav", "ogg", "opus"].includes(
      extension ?? "",
    )
  )
    return UiAudioMediaIcon;
  if (["avi", "mkv", "mp4", "mov", "m4v", "wmv"].includes(extension ?? ""))
    return UiVideoMediaIcon;
  return UiFileMediaIcon;
}

function workHref(item: ImportedItem): string | null {
  return item.mediaUrl;
}

function uploadWithProgress(
  form: FormData,
  manifest: UploadManifest,
  onProgress: (percent: number) => void,
): Promise<{ uploadId: string; items: UploadReceipt[] }> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/v1/ingest/upload");
    request.setRequestHeader("X-Feylore-Upload-Contract", "2");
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
        data?: {
          contractVersion?: number;
          uploadId?: string;
          items?: UploadReceipt[];
        };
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
      if (
        body.data?.contractVersion !== 2 ||
        !body.data.uploadId ||
        !body.data.items
      ) {
        reject(new Error("uploadFailed"));
        return;
      }
      resolve(body.data as { uploadId: string; items: UploadReceipt[] });
    };
    request.send(form);
  });
}

export function UploadPanel({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation("ingest");
  const canReadIngest = usePermission(PERMISSIONS.INGEST_READ);
  const canReadStorage = usePermission(PERMISSIONS.STORAGE_READ);
  const canImportIndexed = canReadIngest && canReadStorage;
  const [limits, setLimits] = useState<UploadLimits | null>(null);
  const [selection, setSelection] = useState<SelectedFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [items, setItems] = useState<ImportedItem[]>([]);
  const [presetId, setPresetId] = useState("quick-import");
  const [presets, setPresets] = useState<IngestionPreset[]>([]);
  const [loadingPresets, setLoadingPresets] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const [dragging, setDragging] = useState(false);
  const [batchGeneration, setBatchGeneration] = useState(0);
  const batchGenerationRef = useRef(0);
  const pendingBatch = useRef<{
    uploadId: string;
    fileIds: string[];
    presetId: string;
    presetVersion?: number;
  } | null>(null);

  const loadLimits = useCallback(async () => {
    if (limits) return limits;
    const response = await api<{ data: UploadLimits }>("/ingest/upload-limits");
    if (response.data.uploadContractVersion !== 2)
      throw new Error(t("uploadServerUpgradeRequired"));
    setLimits(response.data);
    return response.data;
  }, [limits, t]);

  useEffect(() => {
    let active = true;
    const generation = batchGenerationRef.current;
    const refresh = async () => {
      if (!itemsRef.current.length || document.hidden) return;
      const currentItems = itemsRef.current;
      const reports = await Promise.all(
        currentItems.map(async (item) => {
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
      const sameBatch =
        currentItems.length === itemsRef.current.length &&
        currentItems.every(
          (item, index) => item.id === itemsRef.current[index]?.id,
        );
      if (active && generation === batchGenerationRef.current && sameBatch)
        setItems(reports);
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [batchGeneration]);

  useEffect(() => {
    if (!selection.length || selection.some((entry) => !entry.destinationId)) {
      setPresets([]);
      setLoadingPresets(false);
      return;
    }
    let active = true;
    setLoadingPresets(true);
    void api<{ data: { presets: IngestionPreset[] } }>(
      "/ingest/upload-presets",
      {
        method: "POST",
        body: JSON.stringify({
          files: selection.map((entry) => ({
            filename: entry.file.name,
            destinationLibraryId: entry.destinationId,
          })),
        }),
      },
    )
      .then((response) => {
        if (!active) return;
        setPresets(response.data.presets);
        if (
          presetId !== "quick-import" &&
          !response.data.presets.some((preset) => preset.id === presetId)
        )
          setPresetId("quick-import");
      })
      .catch(() => {
        if (active) {
          setPresets([]);
          setPresetId("quick-import");
        }
      })
      .finally(() => {
        if (active) setLoadingPresets(false);
      });
    return () => {
      active = false;
    };
  }, [selection, presetId]);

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
            id: uuidv7(),
            file,
            destinations: response.data,
            destinationId:
              response.data.length === 1 ? response.data[0]!.id : "",
          };
        }),
      );
      setSelection((current) => [...current, ...next]);
      await loadLimits();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("uploadFailed"));
    }
  }

  const ready = useMemo(
    () =>
      selection.length > 0 &&
      !(presetId !== "quick-import" && loadingPresets) &&
      selection.every((entry) =>
        entry.destinations.some(
          (destination) => destination.id === entry.destinationId,
        ),
      ),
    [selection, loadingPresets, presetId],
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
      const selectedIds = pendingBatch.current?.fileIds ?? [];
      const pendingIds = new Set(selectedIds);
      const submitted = pendingBatch.current
        ? selection.filter((entry) => pendingIds.has(entry.id))
        : selection;
      if (!submitted.length) {
        pendingBatch.current = null;
        return;
      }
      if (!pendingBatch.current)
        pendingBatch.current = {
          uploadId: uuidv7(),
          fileIds: submitted.map((entry) => entry.id),
          presetId,
          presetVersion: presets.find((preset) => preset.id === presetId)
            ?.version,
        };
      const currentBatch = pendingBatch.current;
      const manifest: UploadManifest = {
        version: 2,
        uploadId: currentBatch.uploadId,
        presetId: currentBatch.presetId,
        ...(currentBatch.presetVersion === undefined
          ? {}
          : { presetVersion: currentBatch.presetVersion }),
        files: submitted.map((entry) => ({
          clientFileId: entry.id,
          filename: entry.file.name,
          destinationLibraryId: entry.destinationId,
        })),
      };
      const form = new FormData();
      form.append("manifest", JSON.stringify(manifest));
      submitted.forEach(({ file }) => form.append("files", file, file.name));
      const result = await uploadWithProgress(form, manifest, setProgress);
      if (result.uploadId !== manifest.uploadId)
        throw new Error(t("uploadReceiptIncomplete"));
      const receipts = new Map(
        result.items.map((receipt) => [receipt.clientFileId, receipt]),
      );
      if (submitted.some((entry) => !receipts.has(entry.id)))
        throw new Error(t("uploadReceiptIncomplete"));
      const accepted = result.items.filter(
        (receipt) => receipt.status === "accepted" && receipt.ingestItemId,
      );
      const rejected = result.items.filter(
        (receipt) => receipt.status === "rejected",
      );
      if (accepted.length) {
        const nextItems = accepted.map((receipt) => ({
          id: receipt.ingestItemId!,
          filename: receipt.filename,
          userStatus: "processing",
          outcome: null,
          workType: null,
          workId: null,
          mediaUrl: null,
          issue: null,
        }));
        batchGenerationRef.current += 1;
        setBatchGeneration(batchGenerationRef.current);
        setItems((current) => [...current, ...nextItems]);
      }
      const acceptedIds = new Set(
        accepted.map((receipt) => receipt.clientFileId),
      );
      setSelection((current) =>
        current.filter((entry) => !acceptedIds.has(entry.id)),
      );
      pendingBatch.current = null;
      if (rejected.length)
        setError(
          t("uploadSomeRejected", {
            count: rejected.length,
            reason: rejected[0]?.reason ?? t("uploadFailed"),
          }),
        );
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
      <div
        className={`${styles.dropZone} ${selection.length > 0 ? styles.dropZoneHasFiles : ""} ${dragging ? styles.dropZoneActive : ""}`}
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
        <div className={styles.dropZoneFull}>
          <Icon
            icon={UiCloudUploadIcon}
            size={32}
            className={styles.dropIcon}
          />
          <strong>{t("dropFilesTitle")}</strong>
          <span>{t("dropFilesDescription")}</span>
          <FileTriggerButton
            label={t("browseFiles")}
            allowsMultiple
            isDisabled={uploading}
            onSelect={(files) => void chooseFiles(files)}
          />
        </div>
        {selection.length > 0 ? (
          <div className={styles.dropZoneCompact}>
            <strong>{t("addMoreFiles")}</strong>
            <FileTriggerButton
              label={t("browseFiles")}
              allowsMultiple
              isDisabled={uploading}
              onSelect={(files) => void chooseFiles(files)}
            />
          </div>
        ) : null}
      </div>
      {canImportIndexed ? (
        <Link
          to="/add"
          className={styles.indexedImportLink}
          onClick={onNavigate}
        >
          {t("importFromStorage")}
        </Link>
      ) : null}
      {selection.length > 0 ? (
        <ul className={styles.uploadFileList}>
          {selection.map((entry, index) => (
            <li key={entry.id} className={styles.uploadFileRow}>
              <Icon
                icon={fileTypeIcon(
                  entry.file,
                  entry.destinations.find(
                    (destination) => destination.id === entry.destinationId,
                  )?.module,
                )}
                size="md"
                className={styles.fileTypeIcon}
              />
              <div className={styles.uploadFileDetails}>
                <strong className={styles.activityFilename}>
                  {entry.file.name}
                </strong>
                <span className={styles.activityMeta}>
                  {entry.file.name.split(".").at(-1)?.toUpperCase()} ·{" "}
                  {entry.destinations.length === 1 ? (
                    <>
                      <Icon
                        icon={UiSelectedIcon}
                        size="sm"
                        className={styles.destinationCheck}
                      />
                      {t("destinationInferred", {
                        destination: inferredDestinationLabel(
                          t(`module_${entry.destinations[0]!.module}`, {
                            defaultValue: entry.destinations[0]!.module,
                          }),
                          entry.destinations[0]!.name,
                        ),
                      })}
                    </>
                  ) : (
                    formatBytes(entry.file.size)
                  )}
                  {entry.destinations.length === 1
                    ? ` · ${formatBytes(entry.file.size)}`
                    : ""}
                </span>
                {entry.destinations.length === 0 ? (
                  <span className={styles.error} role="status">
                    {t("noUploadDestination", { filename: entry.file.name })}
                  </span>
                ) : null}
              </div>
              <div className={styles.uploadFileControls}>
                {entry.destinations.length > 1 ? (
                  <label className={styles.destinationField}>
                    <span className={styles.destinationFieldLabel}>
                      {entry.destinationId ? (
                        <Icon icon={UiSelectedIcon} size="sm" />
                      ) : null}
                      {t("chooseDestination")}
                    </span>
                    <Select
                      aria-label={t("destinationForFile", {
                        filename: entry.file.name,
                      })}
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
                          {inferredDestinationLabel(
                            t(`module_${destination.module}`, {
                              defaultValue: destination.module,
                            }),
                            destination.name,
                          )}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}
                <Button
                  type="button"
                  disabled={uploading}
                  aria-label={t("removeFile")}
                  className={styles.removeFileButton}
                  onClick={() =>
                    setSelection((current) =>
                      current.filter(
                        (_, selectedIndex) => selectedIndex !== index,
                      ),
                    )
                  }
                >
                  <Icon icon={UiCloseIcon} size="sm" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {selection.length > 0 ? (
        <div className={styles.presetField}>
          <label htmlFor="quick-import-preset">{t("processingPreset")}</label>
          <Select
            id="quick-import-preset"
            value={presetId}
            disabled={uploading || loadingPresets}
            onChange={(event) => setPresetId(event.target.value)}
          >
            <option value="quick-import">{t("quickImportPreset")}</option>
            {presets.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.name}
              </option>
            ))}
          </Select>
        </div>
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
        <div className={styles.uploadActions}>
          <span>{t("mediaAvailableAfterImport")}</span>
          <Button
            type="button"
            variant="primary"
            disabled={!ready || uploading}
            onClick={() => void submit()}
          >
            {uploading ? t("transferring", { progress }) : t("addToLibrary")}
          </Button>
        </div>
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
                    <Link to={href} onClick={onNavigate}>
                      {t("openImportedMedia")}
                    </Link>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <Link to="/activity/ingest" onClick={onNavigate}>
            {t("viewActivity")}
          </Link>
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
