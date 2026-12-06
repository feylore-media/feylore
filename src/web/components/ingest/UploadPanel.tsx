import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { api } from "../../app/api";
import { usePermission } from "../../app/auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { EnrichmentMode } from "@shared/metadata-enrichment";
import {
  PROCESSING_MODULE_IDS,
  type ProcessingModuleId,
} from "@shared/processing-policy";
import { Button } from "../primitives";
import styles from "./ingest.module.css";

interface UploadLimits {
  maxUploadBytes: number;
  maxUploadFiles: number;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
}

export function UploadPanel() {
  const { t } = useTranslation("ingest");
  const inputRef = useRef<HTMLInputElement>(null);
  const [limits, setLimits] = useState<UploadLimits | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const canOverride = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [metadataMode, setMetadataMode] = useState<EnrichmentMode | "inherit">(
    "inherit",
  );
  const [embeddedMetadata, setEmbeddedMetadata] = useState<
    "inherit" | "true" | "false"
  >("inherit");
  const [previewModule, setPreviewModule] =
    useState<ProcessingModuleId>("books");
  const [previewFormat, setPreviewFormat] = useState("epub");
  const [overridePreview, setOverridePreview] = useState<unknown>(null);
  function batchOverride() {
    return {
      ...(embeddedMetadata !== "inherit"
        ? {
            processing: {
              metadataProcessingEnabled: embeddedMetadata === "true",
            },
          }
        : {}),
      ...(metadataMode !== "inherit"
        ? { enrichment: { mode: metadataMode } }
        : {}),
    };
  }
  async function previewOverride() {
    try {
      const { data } = await api<{ data: unknown }>(
        "/processing/batch-preview",
        {
          method: "POST",
          body: JSON.stringify({
            moduleId: previewModule,
            format: previewFormat,
            override: batchOverride(),
          }),
        },
      );
      setOverridePreview(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("uploadFailed"));
    }
  }

  const loadLimits = useCallback(async () => {
    if (limits) return limits;
    const res = await api<{ data: UploadLimits }>("/ingest/upload-limits");
    setLimits(res.data);
    return res.data;
  }, [limits]);

  async function handleUpload(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    setUploading(true);
    setDone(false);
    try {
      const effective = await loadLimits();
      if (
        files.length > effective.maxUploadFiles ||
        Array.from(files).some((file) => file.size > effective.maxUploadBytes)
      )
        throw new Error(
          t("uploadLimits", {
            files: effective.maxUploadFiles,
            size: formatBytes(effective.maxUploadBytes),
          }),
        );
      const form = new FormData();
      for (const file of files) {
        form.append("files", file);
      }
      const override = batchOverride();
      const query =
        canOverride && Object.keys(override).length
          ? `?${new URLSearchParams({ policyOverride: JSON.stringify(override) })}`
          : "";
      await api(`/ingest/upload${query}`, { method: "POST", body: form });
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("uploadFailed"));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className={styles.uploadPanel}>
      <p className={styles.hint}>{t("uploadHint")}</p>
      {canOverride && (
        <details className={styles.uploadOverrides}>
          <summary>{t("batchOverridesTitle")}</summary>
          <p className={styles.hint}>{t("batchOverridesHelp")}</p>
          <label>
            {t("batchMetadataMode")}
            <select
              value={metadataMode}
              onChange={(event) => {
                setMetadataMode(
                  event.target.value as EnrichmentMode | "inherit",
                );
                setOverridePreview(null);
              }}
            >
              <option value="inherit">{t("batchInherit")}</option>
              <option value="embedded-only">{t("batchEmbeddedOnly")}</option>
              <option value="local-only">{t("batchLocalOnly")}</option>
              <option value="local-cache">{t("batchLocalCache")}</option>
              <option value="remote">{t("batchRemote")}</option>
              <option value="deferred-remote">
                {t("batchDeferredRemote")}
              </option>
            </select>
          </label>
          <label>
            {t("batchEmbeddedMetadata")}
            <select
              value={embeddedMetadata}
              onChange={(event) => {
                setEmbeddedMetadata(
                  event.target.value as "inherit" | "true" | "false",
                );
                setOverridePreview(null);
              }}
            >
              <option value="inherit">{t("batchInherit")}</option>
              <option value="true">{t("enabled")}</option>
              <option value="false">{t("disabled")}</option>
            </select>
          </label>
          <label>
            {t("batchPreviewModule")}
            <select
              value={previewModule}
              onChange={(event) => {
                setPreviewModule(event.target.value as ProcessingModuleId);
                setOverridePreview(null);
              }}
            >
              {PROCESSING_MODULE_IDS.map((module) => (
                <option key={module} value={module}>
                  {module}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t("batchPreviewFormat")}
            <input
              value={previewFormat}
              onChange={(event) => {
                setPreviewFormat(event.target.value.toLowerCase());
                setOverridePreview(null);
              }}
            />
          </label>
          <Button type="button" onClick={() => void previewOverride()}>
            {t("batchPreview")}
          </Button>
          {overridePreview !== null && (
            <pre className={styles.batchPreview}>
              {JSON.stringify(overridePreview, null, 2)}
            </pre>
          )}
        </details>
      )}
      {limits && (
        <p className={styles.limits}>
          {t("uploadLimits", {
            files: limits.maxUploadFiles,
            size: formatBytes(limits.maxUploadBytes),
          })}
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        multiple
        className={styles.fileInput}
        onChange={(e) => void handleUpload(e.target.files)}
      />
      <Button
        type="button"
        disabled={uploading}
        onClick={() => {
          void loadLimits();
          inputRef.current?.click();
        }}
      >
        {uploading ? t("uploading") : t("selectFiles")}
      </Button>
      {done && (
        <p className={styles.success} role="status">
          {t("uploadQueued")}{" "}
          <Link to="/activity/ingest">{t("viewActivity")}</Link>
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
