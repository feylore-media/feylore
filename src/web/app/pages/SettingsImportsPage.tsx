import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { JobStatus } from "@shared/api";
import {
  goodreadsImportOptionsSchema,
  type GoodreadsImportOptions,
} from "@shared/goodreads-import";
import { isJobActive } from "@shared/api";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../api";
import { useJobPoll } from "../useJobPoll";
import { usePermission } from "../auth-context";
import { Button, Select } from "../../components/primitives";
import styles from "./pages.module.css";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
} from "../../components/settings/SettingsScaffold";

const STATUS_LABELS: Record<JobStatus, string> = {
  queued: "importJobQueued",
  running: "importJobProcessing",
  completed: "importJobCompleted",
  failed: "importJobFailed",
  cancelled: "importJobCancelled",
};

export function SettingsImportsPage() {
  const { t } = useTranslation("settings");
  const canImport = usePermission(PERMISSIONS.MEDIA_IMPORT_COLLECTION);
  const canCreateReference = usePermission(PERMISSIONS.MEDIA_REFERENCE_CREATE);
  const canManagePhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const [file, setFile] = useState<File | null>(null);
  const [options, setOptions] = useState<GoodreadsImportOptions>(() =>
    goodreadsImportOptionsSchema.parse({
      unmatchedHandling: canCreateReference ? "reference" : "skip",
    }),
  );
  const [jobId, setJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const job = useJobPoll(jobId);
  const busy = isJobActive(job.status);

  function updateOption<K extends keyof GoodreadsImportOptions>(
    key: K,
    value: GoodreadsImportOptions[K],
  ) {
    setOptions((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || busy || !canImport) return;
    setError(null);
    setJobId(null);
    const form = new FormData();
    form.set("file", file);
    form.set("options", JSON.stringify(options));
    try {
      const result = await api<{
        data: { jobId: string; recordCount: number };
      }>("/imports/goodreads", { method: "POST", body: form });
      setJobId(result.data.jobId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("importSubmitError"));
    }
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader title={t("imports")} description={t("importsHelp")} />
      {!canImport ? (
        <p className={styles.settingsMessage} role="alert">
          {t("importsPermissionHelp")}
        </p>
      ) : (
        <form className={styles.form} onSubmit={(event) => void submit(event)}>
          <div className={styles.formField}>
            <label htmlFor="goodreads-csv">{t("goodreadsFile")}</label>
            <input
              id="goodreads-csv"
              type="file"
              accept=".csv,text/csv"
              required
              disabled={busy}
              onChange={(event) =>
                setFile(event.currentTarget.files?.[0] ?? null)
              }
            />
          </div>

          <fieldset className={styles.importOptions}>
            <legend>{t("goodreadsImportOptions")}</legend>
            {(
              [
                ["metadata", "goodreadsMetadata"],
                ["ratingsReviews", "goodreadsRatingsReviews"],
                ["readingHistory", "goodreadsReadingHistory"],
                ["shelves", "goodreadsShelves"],
                ["journalNotes", "goodreadsJournalNotes"],
                ["physicalOwnership", "goodreadsPhysicalOwnership"],
                ["updateExistingPersonalData", "goodreadsUpdatePersonalData"],
              ] as const
            ).map(([key, label]) => {
              const disabled =
                busy || (key === "physicalOwnership" && !canManagePhysical);
              return (
                <label key={key} className={styles.importOption}>
                  <input
                    type="checkbox"
                    checked={options[key]}
                    disabled={disabled}
                    onChange={(event) =>
                      updateOption(key, event.currentTarget.checked)
                    }
                  />
                  {t(label)}
                </label>
              );
            })}
            {!canManagePhysical && (
              <p className={styles.lead}>
                {t("goodreadsPhysicalPermissionHelp")}
              </p>
            )}
            <div className={styles.formField}>
              <label htmlFor="goodreads-unmatched">
                {t("goodreadsUnmatchedHandling")}
              </label>
              <Select
                id="goodreads-unmatched"
                value={options.unmatchedHandling}
                disabled={busy}
                onChange={(event) =>
                  updateOption(
                    "unmatchedHandling",
                    event.currentTarget
                      .value as GoodreadsImportOptions["unmatchedHandling"],
                  )
                }
              >
                <option value="reference" disabled={!canCreateReference}>
                  {t("goodreadsCreateReference")}
                </option>
                <option
                  value="physical"
                  disabled={!canCreateReference || !canManagePhysical}
                >
                  {t("goodreadsRegisterPhysical")}
                </option>
                <option value="skip">{t("goodreadsSkipUnmatched")}</option>
              </Select>
            </div>
            {!canCreateReference && (
              <p className={styles.lead}>
                {t("goodreadsReferencePermissionHelp")}
              </p>
            )}
          </fieldset>

          <Button type="submit" variant="primary" disabled={!file || busy}>
            {busy ? t("importJobProcessing") : t("startGoodreadsImport")}
          </Button>
        </form>
      )}
      {job.status && (
        <SettingsFeedbackBanner
          message={`${t(STATUS_LABELS[job.status])}${
            job.status === "completed" && job.logExcerpt
              ? ` — ${job.logExcerpt}`
              : ""
          }${job.status === "failed" && job.error ? ` — ${job.error}` : ""}`}
          isError={job.status === "failed"}
        />
      )}
      {error && <SettingsFeedbackBanner message={error} isError />}
    </SettingsPageShell>
  );
}
