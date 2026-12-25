import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { IntakePreset } from "@shared/intake";
import { api } from "../../app/api";
import { Button, Select, Checkbox } from "../primitives";
import { FileTriggerButton, FormField, StatusIndicator } from "../ui";
import styles from "./ingest.module.css";

interface LibraryOption {
  id: string;
  name: string;
  contentType: string;
}

interface UploadResultItem {
  outcome: "registered" | "duplicate" | "skipped" | "attention" | "failed";
  workType?: string;
  workId?: string;
  title?: string;
  reason?: string;
}

export function UploadPanel({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation("ingest");
  const [libraries, setLibraries] = useState<LibraryOption[]>([]);
  const [presets, setPresets] = useState<IntakePreset[]>([]);
  const [libraryId, setLibraryId] = useState("");
  const [presetId, setPresetId] = useState("quick-register");
  const [files, setFiles] = useState<File[]>([]);
  const [preConvert, setPreConvert] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<UploadResultItem[] | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      api<{ data: LibraryOption[] }>("/intake/libraries"),
      api<{ data: IntakePreset[] }>("/intake/presets"),
    ])
      .then(([libRes, presetRes]) => {
        if (!active) return;
        setLibraries(libRes.data);
        setLibraryId((prev) => prev || libRes.data[0]?.id || "");
        setPresets(presetRes.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function handleUpload() {
    if (!files.length || !libraryId) return;
    setUploading(true);
    setError(null);
    setResults(null);
    try {
      const form = new FormData();
      form.append("libraryId", libraryId);
      form.append("presetId", presetId);
      if (preConvert) {
        form.append("options", JSON.stringify({ preConvertTo: "epub" }));
      }
      for (const file of files) {
        form.append("file", file, file.name);
      }
      const response = await fetch("/api/v1/intake/upload", {
        method: "POST",
        credentials: "include",
        body: form,
      });
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `Upload failed (${response.status})`);
      }
      const body = (await response.json()) as {
        data: { items: UploadResultItem[] };
      };
      setResults(body.data.items);
      setFiles([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("uploadFailed"));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className={styles.uploadPanel}>
      <div className={styles.formRow}>
        <FormField
          htmlFor="intake-library-select"
          label={t("destinationLibrary", { defaultValue: "Destination library" })}
        >
          <Select
            id="intake-library-select"
            value={libraryId}
            onChange={(e) => setLibraryId(e.target.value)}
            disabled={uploading || !libraries.length}
          >
            {libraries.map((lib) => (
              <option key={lib.id} value={lib.id}>
                {lib.name}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField
          htmlFor="intake-preset-select"
          label={t("importPreset", { defaultValue: "Import preset" })}
        >
          <Select
            id="intake-preset-select"
            value={presetId}
            onChange={(e) => setPresetId(e.target.value)}
            disabled={uploading || !presets.length}
          >
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </FormField>
      </div>

      <div className={styles.fileDropArea}>
        <FileTriggerButton
          label={t("chooseFiles", { defaultValue: "Choose media files" })}
          allowsMultiple
          isDisabled={uploading}
          selectedText={
            files.length > 0
              ? `${files.length} file${files.length === 1 ? "" : "s"} selected`
              : undefined
          }
          onSelect={(list: FileList | null) => {
            if (!list) return;
            setFiles(Array.from(list));
            setResults(null);
            setError(null);
          }}
        />
        {files.length > 0 && (
          <p className={styles.hint}>
            {files.map((f) => f.name).join(", ")}
          </p>
        )}
      </div>

      <Checkbox
        isSelected={preConvert}
        onChange={setPreConvert}
        isDisabled={uploading}
      >
        {t("preConvertEpub", {
          defaultValue: "Convert MOBI/AZW/FB2 to EPUB before registering",
        })}
      </Checkbox>

      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}

      {results && (
        <div className={styles.resultsList} role="status">
          {results.map((item, idx) => (
            <div key={idx} className={styles.resultRow}>
              <StatusIndicator
                role={
                  item.outcome === "registered"
                    ? "success"
                    : item.outcome === "duplicate" || item.outcome === "skipped"
                      ? "neutral"
                      : item.outcome === "attention"
                        ? "warning"
                        : "danger"
                }
                label={item.outcome}
              />
              <span>{item.title ?? item.reason ?? item.outcome}</span>
            </div>
          ))}
          <Link to="/activity/ingest" onClick={onNavigate}>
            {t("viewImportActivity", { defaultValue: "View import activity" })}
          </Link>
        </div>
      )}

      <div className={styles.actions}>
        <Button
          variant="primary"
          isDisabled={uploading || !files.length || !libraryId}
          onPress={() => void handleUpload()}
        >
          {uploading
            ? t("registering", { defaultValue: "Registering..." })
            : t("importNow", { defaultValue: "Register media" })}
        </Button>
      </div>
    </div>
  );
}
