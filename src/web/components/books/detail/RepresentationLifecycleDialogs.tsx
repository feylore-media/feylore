import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { BookRepresentationDetail } from "@shared/books";
import { api, formatApiError } from "../../../app/api";
import { Button, Checkbox } from "../../primitives";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileTriggerButton,
  Notice,
} from "../../ui";
import { Icon } from "../../icons/Icon";
import { UiRefreshIcon, UiTrashIcon } from "../../icons/ui-icons";

export interface RepresentationImpactPreviewDto {
  representationId: string;
  format: string;
  manifestationId: string | null;
  status: string;
  ownImpact: {
    hasReadingProgress: boolean;
    readingSessionsCount: number;
    bookmarksCount: number;
    annotationsCount: number;
    journalEntriesCount: number;
    downloadsCount: number;
  };
  otherUsersHaveActivity?: boolean;
  preservation: {
    parentWorkPreserved: true;
    parentEditionPreserved: true;
    otherActiveRepresentationsCount: number;
    ownPhysicalCopiesCount: number;
    historicalRecordsPreserved: true;
    locatorMigrationWarning: string;
  };
  files: Array<{
    fileId: string;
    displayName: string;
    size: number;
    mediaType: string | null;
    sharedElsewhere: boolean;
    storageReadOnly: boolean;
    canDeleteUnderlyingFile: boolean;
  }>;
  canDeleteUnderlyingFiles: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function useImpactPreview(slug: string, repId: string | null, open: boolean) {
  const [impact, setImpact] = useState<RepresentationImpactPreviewDto | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !repId) {
      setImpact(null);
      setError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    void api<{ data: RepresentationImpactPreviewDto }>(
      `/books/${encodeURIComponent(slug)}/representations/${encodeURIComponent(repId)}/impact`,
    )
      .then((res) => {
        if (active) setImpact(res.data);
      })
      .catch((err) => {
        if (active)
          setError(formatApiError(err, "Failed to load impact preview"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, repId, open]);

  return { impact, loading, error };
}

interface RemoveRepresentationDialogProps {
  slug: string;
  representation: BookRepresentationDetail | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
}

export function RemoveRepresentationDialog({
  slug,
  representation,
  open,
  onOpenChange,
  onCompleted,
}: RemoveRepresentationDialogProps) {
  const { t } = useTranslation("books");
  const { impact, loading, error } = useImpactPreview(
    slug,
    representation?.id ?? null,
    open,
  );
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setDeleteFiles(false);
      setSubmitError(null);
    }
  }, [open]);

  if (!representation) return null;

  const deletableFiles =
    impact?.files.filter((f) => f.canDeleteUnderlyingFile) ?? [];
  const hasReadOnlyOrShared =
    impact?.files.some((f) => f.storageReadOnly || f.sharedElsewhere) ?? false;

  async function handleConfirm() {
    if (!representation) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await api(
        `/books/${encodeURIComponent(slug)}/representations/${encodeURIComponent(representation.id)}`,
        {
          method: "DELETE",
          body: JSON.stringify({
            deleteUnderlyingFiles:
              Boolean(impact?.canDeleteUnderlyingFiles) &&
              deletableFiles.length > 0 &&
              deleteFiles,
          }),
        },
      );
      onOpenChange(false);
      onCompleted();
    } catch (err) {
      setSubmitError(formatApiError(err, t("saveError")));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="default">
        <DialogHeader>
          <DialogTitle>
            {t("removeRepresentationTitle", {
              defaultValue: "Remove {{format}} representation",
              format: representation.format.toUpperCase(),
            })}
          </DialogTitle>
          <DialogDescription>
            {t("removeRepresentationDescription", {
              defaultValue:
                "Removing a representation disconnects it from active reading without deleting this Book Work, its Edition, unrelated representations, physical copies, or your historical reading records.",
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {loading && (
            <p>{t("loading", { defaultValue: "Analyzing impact…" })}</p>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
          {submitError && <Notice tone="danger">{submitError}</Notice>}

          {impact && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              <Notice
                tone="info"
                title={t("preservedRecordsHeading", {
                  defaultValue: "What stays preserved",
                })}
              >
                {t("preservedRecordsSummary", {
                  defaultValue:
                    "Parent Book Work & Edition remain intact. {{reps}} other active representation(s) and {{physical}} physical copy record(s) are untouched. Reading progress, bookmarks, annotations, and history remain preserved with their historical representation context.",
                  reps: impact.preservation.otherActiveRepresentationsCount,
                  physical: impact.preservation.ownPhysicalCopiesCount,
                })}
              </Notice>

              <div>
                <strong>
                  {t("yourLinkedRecords", {
                    defaultValue: "Your records linked to this representation",
                  })}
                </strong>
                <ul
                  style={{
                    margin: "var(--space-2) 0 0",
                    paddingInlineStart: "1.25rem",
                  }}
                >
                  <li>
                    {t("impactProgress", {
                      defaultValue: "Reading progress: {{status}}",
                      status: impact.ownImpact.hasReadingProgress
                        ? t("yes", { defaultValue: "Present (preserved)" })
                        : t("none", { defaultValue: "None" }),
                    })}
                  </li>
                  <li>
                    {t("impactSessions", {
                      defaultValue: "Reading sessions: {{count}}",
                      count: impact.ownImpact.readingSessionsCount,
                    })}
                  </li>
                  <li>
                    {t("impactBookmarksAnnotations", {
                      defaultValue:
                        "Bookmarks: {{bookmarks}} · Annotations: {{annotations}} · Journal entries: {{journal}}",
                      bookmarks: impact.ownImpact.bookmarksCount,
                      annotations: impact.ownImpact.annotationsCount,
                      journal: impact.ownImpact.journalEntriesCount,
                    })}
                  </li>
                  {impact.ownImpact.downloadsCount > 0 && (
                    <li>
                      {t("impactDownloads", {
                        defaultValue: "Offline downloads: {{count}}",
                        count: impact.ownImpact.downloadsCount,
                      })}
                    </li>
                  )}
                </ul>
              </div>

              {impact.files.length > 0 && (
                <div>
                  <strong>
                    {t("attachedFilesHeading", {
                      defaultValue: "Attached files",
                    })}
                  </strong>
                  <ul
                    style={{
                      margin: "var(--space-2) 0 0",
                      paddingInlineStart: "1.25rem",
                    }}
                  >
                    {impact.files.map((f) => (
                      <li key={f.fileId}>
                        <span>{f.displayName}</span> ({formatBytes(f.size)})
                        {f.storageReadOnly &&
                          ` — ${t("readOnlyStorage", { defaultValue: "read-only storage" })}`}
                        {f.sharedElsewhere &&
                          ` — ${t("sharedFile", { defaultValue: "shared by another item" })}`}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {impact.canDeleteUnderlyingFiles && (
                <div
                  style={{
                    paddingTop: "var(--space-2)",
                    borderTop: "1px solid var(--color-border)",
                  }}
                >
                  <Checkbox
                    isSelected={deleteFiles}
                    onChange={(selected) => setDeleteFiles(selected)}
                    isDisabled={deletableFiles.length === 0 || submitting}
                  >
                    {t("alsoDeleteUnderlyingFiles", {
                      defaultValue:
                        "Also permanently delete unshared managed file(s) from storage",
                    })}
                  </Checkbox>
                  {hasReadOnlyOrShared && (
                    <p
                      style={{
                        margin: "var(--space-1) 0 0",
                        fontSize: "var(--text-sm)",
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {t("readOnlySharedNote", {
                        defaultValue:
                          "Files on read-only volumes or shared with other items are never deleted.",
                      })}
                    </p>
                  )}
                  {impact.otherUsersHaveActivity && (
                    <Notice tone="warning">
                      {t("otherUsersActivityWarning", {
                        defaultValue:
                          "Other household users have reading records on this representation. Removing keeps their historical context intact.",
                      })}
                    </Notice>
                  )}
                </div>
              )}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            {t("cancel", { defaultValue: "Cancel" })}
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void handleConfirm()}
            disabled={submitting || loading}
          >
            <Icon icon={UiTrashIcon} size="sm" />
            <span>
              {submitting
                ? t("removing", { defaultValue: "Removing…" })
                : t("confirmRemoveRepresentation", {
                    defaultValue: "Remove representation",
                  })}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ReplaceRepresentationDialogProps {
  slug: string;
  representation: BookRepresentationDetail | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCompleted: () => void;
}

export function ReplaceRepresentationDialog({
  slug,
  representation,
  open,
  onOpenChange,
  onCompleted,
}: ReplaceRepresentationDialogProps) {
  const { t } = useTranslation("books");
  const { impact, loading, error } = useImpactPreview(
    slug,
    representation?.id ?? null,
    open,
  );
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [deletePreviousFiles, setDeletePreviousFiles] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setDeletePreviousFiles(false);
      setSubmitError(null);
    }
  }, [open]);

  if (!representation) return null;

  const deletableFiles =
    impact?.files.filter((f) => f.canDeleteUnderlyingFile) ?? [];

  async function handleReplace() {
    if (!representation || !selectedFile) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile, selectedFile.name);
      if (
        impact?.canDeleteUnderlyingFiles &&
        deletableFiles.length > 0 &&
        deletePreviousFiles
      ) {
        formData.append("deletePreviousFiles", "true");
      }
      await api(
        `/books/${encodeURIComponent(slug)}/representations/${encodeURIComponent(representation.id)}/replace`,
        {
          method: "POST",
          body: formData,
        },
      );
      onOpenChange(false);
      onCompleted();
    } catch (err) {
      setSubmitError(formatApiError(err, t("saveError")));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="default">
        <DialogHeader>
          <DialogTitle>
            {t("replaceRepresentationTitle", {
              defaultValue: "Replace {{format}} representation",
              format: representation.format.toUpperCase(),
            })}
          </DialogTitle>
          <DialogDescription>
            {t("replaceRepresentationDescription", {
              defaultValue:
                "Upload a replacement file. A new active representation will be created and the previous one will be marked superseded to preserve historical reading context.",
            })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {loading && (
            <p>{t("loading", { defaultValue: "Loading impact…" })}</p>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
          {submitError && <Notice tone="danger">{submitError}</Notice>}

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <FileTriggerButton
              label={t("chooseReplacementFile", {
                defaultValue: "Choose replacement file",
              })}
              acceptedFileTypes={[
                ".epub",
                ".pdf",
                ".cbz",
                ".cbr",
                ".mobi",
                ".azw3",
              ]}
              selectedText={
                selectedFile
                  ? `${selectedFile.name} (${formatBytes(selectedFile.size)})`
                  : undefined
              }
              onSelect={(files) => {
                setSelectedFile(files && files.length > 0 ? files[0]! : null);
                setSubmitError(null);
              }}
              isDisabled={submitting}
            />

            <Notice
              tone="warning"
              title={t("locatorNoticeTitle", {
                defaultValue: "Locators are never silently migrated",
              })}
            >
              {impact?.preservation.locatorMigrationWarning ??
                t("locatorNoticeBody", {
                  defaultValue:
                    "Even same-format replacements can have different internal chapter structure or pagination. Existing bookmarks, annotations, and reading progress stay preserved on the superseded representation.",
                })}
            </Notice>

            {impact?.canDeleteUnderlyingFiles && (
              <Checkbox
                isSelected={deletePreviousFiles}
                onChange={(selected) => setDeletePreviousFiles(selected)}
                isDisabled={deletableFiles.length === 0 || submitting}
              >
                {t("deletePreviousManagedFiles", {
                  defaultValue:
                    "Delete previous unshared managed file(s) after replacement succeeds",
                })}
              </Checkbox>
            )}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            onClick={() => onOpenChange(false)}
            disabled={submitting}
          >
            {t("cancel", { defaultValue: "Cancel" })}
          </Button>
          <Button
            type="button"
            variant="primary"
            onClick={() => void handleReplace()}
            disabled={!selectedFile || submitting}
          >
            <Icon icon={UiRefreshIcon} size="sm" />
            <span>
              {submitting
                ? t("replacing", { defaultValue: "Replacing…" })
                : t("confirmReplaceRepresentation", {
                    defaultValue: "Replace file",
                  })}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
