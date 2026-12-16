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
import { Button, Checkbox, Select } from "../../components/primitives";
import {
  FileTriggerButton,
  FormField,
  FormSection,
  Notice,
  StepList,
} from "../../components/ui";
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
        <Notice tone="danger">{t("importsPermissionHelp")}</Notice>
      ) : (
        <>
          <StepList
            currentId={jobId ? "results" : file ? "configure" : "upload"}
            steps={[
              {
                id: "upload",
                label: t("importStepUpload", {
                  defaultValue: "Upload Goodreads CSV",
                }),
                description: file
                  ? file.name
                  : t("importStepUploadHelp", {
                      defaultValue: "Select your Goodreads library export.",
                    }),
              },
              {
                id: "configure",
                label: t("importStepConfigure", {
                  defaultValue: "Configure import options",
                }),
                description: t("importStepConfigureHelp", {
                  defaultValue:
                    "Choose metadata, ratings, shelves, notes, and unmatched book handling.",
                }),
              },
              {
                id: "results",
                label: t("importStepResults", {
                  defaultValue: "Review job results",
                }),
                description: t("importStepResultsHelp", {
                  defaultValue:
                    "Track imported, matched, and skipped records in the background.",
                }),
              },
            ]}
          />
          <form onSubmit={(event) => void submit(event)}>
            <FormSection title={t("goodreadsFile")}>
              <FormField
                label={t("goodreadsFile")}
                htmlFor="goodreads-csv"
                required
              >
                <FileTriggerButton
                  id="goodreads-csv"
                  label={t("chooseFile", { defaultValue: "Choose File" })}
                  acceptedFileTypes={[".csv", "text/csv"]}
                  isDisabled={busy}
                  selectedText={
                    file?.name ??
                    t("noFileChosen", { defaultValue: "No file chosen" })
                  }
                  onSelect={(files) => setFile(files?.[0] ?? null)}
                />
              </FormField>
            </FormSection>

            <FormSection title={t("goodreadsImportOptions")}>
              <div className={styles.importOptions}>
                {(
                  [
                    ["metadata", "goodreadsMetadata"],
                    ["ratingsReviews", "goodreadsRatingsReviews"],
                    ["readingHistory", "goodreadsReadingHistory"],
                    ["shelves", "goodreadsShelves"],
                    ["journalNotes", "goodreadsJournalNotes"],
                    ["physicalOwnership", "goodreadsPhysicalOwnership"],
                    [
                      "updateExistingPersonalData",
                      "goodreadsUpdatePersonalData",
                    ],
                  ] as const
                ).map(([key, label]) => {
                  const disabled =
                    busy || (key === "physicalOwnership" && !canManagePhysical);
                  return (
                    <Checkbox
                      key={key}
                      isSelected={options[key]}
                      isDisabled={disabled}
                      onChange={(selected) => updateOption(key, selected)}
                    >
                      {t(label)}
                    </Checkbox>
                  );
                })}
              </div>
              {!canManagePhysical && (
                <p className={styles.lead}>
                  {t("goodreadsPhysicalPermissionHelp")}
                </p>
              )}
              <FormField
                label={t("goodreadsUnmatchedHandling")}
                htmlFor="goodreads-unmatched"
                description={
                  !canCreateReference
                    ? t("goodreadsReferencePermissionHelp")
                    : undefined
                }
              >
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
              </FormField>
            </FormSection>

            <div className={styles.settingsActionsRow}>
              <Button type="submit" variant="primary" disabled={!file || busy}>
                {busy ? t("importJobProcessing") : t("startGoodreadsImport")}
              </Button>
            </div>
          </form>
        </>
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
