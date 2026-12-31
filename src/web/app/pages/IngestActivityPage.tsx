import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ImportActivityEntry, IntakeOutcome } from "@shared/intake";
import { api } from "../api";
import { Button } from "../../components/primitives";
import {
  SegmentedControl,
  StatusIndicator,
  type IndicatorRole,
} from "../../components/ui";
import { EmptyState, LoadingState } from "../../components/states";
import { IndexedImport } from "../../components/ingest/IndexedImport";
import styles from "../../components/ingest/ingest.module.css";

const OUTCOME_ROLE: Record<IntakeOutcome, IndicatorRole> = {
  registered: "success",
  duplicate: "neutral",
  skipped: "neutral",
  attention: "warning",
  failed: "danger",
};

const FILTER_OPTIONS = [
  { value: "all", label: "All" },
  { value: "registered", label: "Registered" },
  { value: "duplicate", label: "Duplicates" },
  { value: "skipped", label: "Skipped" },
  { value: "attention", label: "Needs attention" },
  { value: "failed", label: "Failed" },
];

export function IngestActivityPage() {
  const { t } = useTranslation("ingest");
  const [items, setItems] = useState<ImportActivityEntry[] | null>(null);
  const [filter, setFilter] = useState<string>("all");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const qs =
        filter === "all" ? "?limit=100" : `?limit=100&outcome=${filter}`;
      const res = await api<{ data: ImportActivityEntry[] }>(
        `/intake/activity${qs}`,
      );
      setItems(res.data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load activity");
      setItems([]);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleClear() {
    setBusy(true);
    try {
      await api("/intake/activity", { method: "DELETE" });
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>
            {t("importActivityTitle", { defaultValue: "Import Activity" })}
          </h1>
          <p className={styles.hint}>
            {t("importActivitySubtitle", {
              defaultValue:
                "Recent media registration outcomes, duplicates, skipped files, and optional processing status.",
            })}
          </p>
        </div>
        <div className={styles.actions}>
          <Button onPress={() => void load()} isDisabled={busy}>
            {t("refresh", { defaultValue: "Refresh" })}
          </Button>
          {items && items.length > 0 && (
            <Button onPress={() => void handleClear()} isDisabled={busy}>
              {t("clearActivity", { defaultValue: "Clear history" })}
            </Button>
          )}
        </div>
      </header>

      <div className={styles.filterBar}>
        <SegmentedControl
          name="import-activity-filter"
          aria-label="Filter import outcomes"
          value={filter}
          options={FILTER_OPTIONS}
          onChange={setFilter}
        />
      </div>

      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}

      {items === null ? (
        <LoadingState />
      ) : items.length === 0 ? (
        <EmptyState
          title="No recent imports"
          detail="Uploaded files, scanned directories, and watched folders will report concise registration results here."
        />
      ) : (
        <ul className={styles.activityList}>
          {items.map((entry) => (
            <li key={entry.id} className={styles.activityCard}>
              <div className={styles.activityRow}>
                <StatusIndicator
                  role={OUTCOME_ROLE[entry.outcome]}
                  label={entry.outcome}
                />
                <strong>{entry.title ?? entry.filename}</strong>
                <span className={styles.meta}>
                  {entry.module ?? "media"} · {entry.sourceKind}
                </span>
                <time className={styles.meta} dateTime={entry.createdAt}>
                  {new Date(entry.createdAt).toLocaleString()}
                </time>
              </div>
              {entry.title && entry.title !== entry.filename && (
                <p className={styles.hint}>{entry.filename}</p>
              )}
              {entry.reason && (
                <p className={styles.hint}>Reason: {entry.reason}</p>
              )}
              {entry.processingStatus !== "none" && (
                <p className={styles.meta}>
                  Optional processing: {entry.processingStatus}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <IndexedImport />
    </main>
  );
}
