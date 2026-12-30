import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  BookManifestationDetail,
  BookRepresentationDetail,
  ResolvedEditionFieldDto,
} from "@shared/books";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../../auth-context";
import { useBookDetailContext } from "./BookDetailContext";
import { BookCover } from "../../../../components/books/BookCover";
import { PhysicalCopiesSection } from "../../../../components/books/detail/PhysicalCopiesSection";
import { EditionEditorDialog } from "../../../../components/books/detail/EditionEditorDialog";
import {
  RemoveRepresentationDialog,
  ReplaceRepresentationDialog,
} from "../../../../components/books/detail/RepresentationLifecycleDialogs";
import { WorkDetailSection } from "../../../../components/work-detail/WorkDetailSection";
import { Button, ButtonLink } from "../../../../components/primitives";
import {
  Badge,
  Disclosure,
  Notice,
  StatusIndicator,
  Tag,
} from "../../../../components/ui";
import { Icon } from "../../../../components/icons/Icon";
import {
  UiAddIcon,
  UiBookIcon,
  UiCopyIcon,
  UiDownloadIcon,
  UiPenIcon,
  UiRefreshIcon,
  UiTrashIcon,
} from "../../../../components/icons/ui-icons";
import { bookReaderPath } from "../../../../routes/paths";
import styles from "../../../../components/work-detail/work-detail.module.css";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.round((seconds % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function EditionFieldRow({
  label,
  field,
}: {
  label: string;
  field: ResolvedEditionFieldDto<string | number>;
}) {
  const { t } = useTranslation("books");
  const isMissing = field.source === "missing" || field.value == null;
  const sourceLabel =
    field.source === "explicit"
      ? t("fieldSourceEdition", { defaultValue: "Edition" })
      : field.source === "inherited"
        ? t("fieldSourceInherited", { defaultValue: "Inherited" })
        : t("fieldSourceMissing", { defaultValue: "Not set" });

  return (
    <div className={styles.editionFieldItem}>
      <div className={styles.editionFieldHeader}>
        <dt>{label}</dt>
        <span className={styles.editionFieldSource}>{sourceLabel}</span>
      </div>
      <dd>{isMissing ? "—" : String(field.value)}</dd>
    </div>
  );
}

function RepresentationCard({
  slug,
  rep,
  canWrite,
  canReplace,
  canReadStorage,
  onReplace,
  onRemove,
}: {
  slug: string;
  rep: BookRepresentationDetail;
  canWrite: boolean;
  canReplace: boolean;
  canReadStorage: boolean;
  onReplace: (rep: BookRepresentationDetail) => void;
  onRemove: (rep: BookRepresentationDetail) => void;
}) {
  const { t } = useTranslation("books");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const contentFile =
    rep.files.find((f) => f.role === "content") ?? rep.files[0];
  const tech = rep.technical;
  const isUnavailable =
    Boolean(rep.unavailableAt) || Boolean(contentFile?.missingAt);
  const formatLower = rep.format.toLowerCase();
  const inAppSupported =
    !isUnavailable &&
    (tech?.inAppReaderSupported ?? ["epub", "pdf"].includes(formatLower));

  async function copyChecksum(fileId: string, checksum: string) {
    try {
      await navigator.clipboard.writeText(checksum);
      setCopiedId(fileId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard unavailable in insecure context
    }
  }

  return (
    <div className={styles.repCard}>
      <div className={styles.repCardHeader}>
        <div className={styles.repCardTitleGroup}>
          <Badge role="accent" variant="solid">
            {rep.format.toUpperCase()}
          </Badge>
          {isUnavailable ? (
            <StatusIndicator
              label={t("unavailable", { defaultValue: "Unavailable" })}
              role="danger"
              variant="dot"
            />
          ) : (
            <StatusIndicator
              label={t("available", { defaultValue: "Available" })}
              role="success"
              variant="dot"
            />
          )}
          {inAppSupported ? (
            <Tag role="info" variant="soft">
              {formatLower === "pdf"
                ? t("inAppPdfReaderSupported", {
                    defaultValue: "In-app PDF reader",
                  })
                : t("inAppReaderSupported", {
                    defaultValue: "In-app EPUB reader",
                  })}
            </Tag>
          ) : !isUnavailable ? (
            <Tag role="neutral" variant="outline">
              {tech?.downloadOnlyReason ??
                t("downloadOnlyFormat", { defaultValue: "Download only" })}
            </Tag>
          ) : null}
          {tech?.mediaOverlays && (
            <Tag role="accent" variant="soft">
              {t("mediaOverlays", { defaultValue: "Media Overlays" })}
            </Tag>
          )}
          {tech?.epubVersion && (
            <Tag role="neutral" variant="outline">
              EPUB {tech.epubVersion}
            </Tag>
          )}
        </div>

        <div className={styles.repCardActions}>
          {inAppSupported && (
            <ButtonLink
              to={`${bookReaderPath(slug)}?rep=${encodeURIComponent(rep.id)}`}
              variant="primary"
            >
              <Icon icon={UiBookIcon} size="sm" />
              <span>{t("read", { defaultValue: "Read" })}</span>
            </ButtonLink>
          )}
          {contentFile && !isUnavailable && (
            <a
              href={`/api/v1/files/${encodeURIComponent(contentFile.id)}/content`}
              download={contentFile.displayName ?? undefined}
              className={styles.chip}
            >
              <Icon icon={UiDownloadIcon} size="sm" />{" "}
              {t("download", { defaultValue: "Download" })}
            </a>
          )}
          {canReplace && (
            <Button type="button" onClick={() => onReplace(rep)}>
              <Icon icon={UiRefreshIcon} size="sm" />
              <span>{t("replaceFile", { defaultValue: "Replace" })}</span>
            </Button>
          )}
          {canWrite && (
            <Button type="button" onClick={() => onRemove(rep)}>
              <Icon icon={UiTrashIcon} size="sm" />
              <span>{t("remove", { defaultValue: "Remove" })}</span>
            </Button>
          )}
        </div>
      </div>

      <p className={styles.repSummaryLine}>
        {[
          contentFile?.displayName,
          contentFile?.mediaType,
          contentFile ? formatSize(contentFile.size) : null,
          tech?.pageCount != null
            ? t("pagesShort", {
                defaultValue: "{{count}} pages",
                count: tech.pageCount,
              })
            : null,
          tech?.durationSeconds != null
            ? formatDuration(tech.durationSeconds)
            : null,
          tech?.imageCount != null
            ? t("imagesShort", {
                defaultValue: "{{count}} images",
                count: tech.imageCount,
              })
            : null,
          tech?.pdfVersion ? `PDF ${tech.pdfVersion}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>

      <Disclosure
        title={t("technicalDetails", {
          defaultValue: "Technical file details",
        })}
      >
        <dl className={styles.technicalGrid}>
          {canReadStorage && (
            <>
              <dt>
                {t("representationId", { defaultValue: "Representation ID" })}
              </dt>
              <dd>{rep.id}</dd>
            </>
          )}
          {tech?.mediaType && (
            <>
              <dt>{t("mediaType", { defaultValue: "Media type" })}</dt>
              <dd>{tech.mediaType}</dd>
            </>
          )}
          {tech?.fileSize != null && (
            <>
              <dt>{t("fileSize", { defaultValue: "File size" })}</dt>
              <dd>{formatSize(tech.fileSize)}</dd>
            </>
          )}
          {tech?.epubVersion && (
            <>
              <dt>{t("epubVersion", { defaultValue: "EPUB version" })}</dt>
              <dd>{tech.epubVersion}</dd>
            </>
          )}
          {tech?.layout && (
            <>
              <dt>{t("layout", { defaultValue: "Layout" })}</dt>
              <dd>
                {tech.layout === "fixed"
                  ? t("layoutFixed", { defaultValue: "Fixed layout" })
                  : t("layoutReflowable", { defaultValue: "Reflowable" })}
              </dd>
            </>
          )}
          {tech?.readingDirection && (
            <>
              <dt>
                {t("readingDirection", { defaultValue: "Reading direction" })}
              </dt>
              <dd>{tech.readingDirection}</dd>
            </>
          )}
          {tech?.mediaOverlays != null && (
            <>
              <dt>{t("mediaOverlays", { defaultValue: "Media Overlays" })}</dt>
              <dd>
                {tech.mediaOverlays
                  ? t("yes", { defaultValue: "Yes" })
                  : t("no", { defaultValue: "No" })}
              </dd>
            </>
          )}
          {tech?.hasNavigation != null && (
            <>
              <dt>{t("navigation", { defaultValue: "Table of contents" })}</dt>
              <dd>
                {tech.hasNavigation
                  ? t("yes", { defaultValue: "Yes" })
                  : t("no", { defaultValue: "No" })}
              </dd>
            </>
          )}
          {tech?.drmStatus && (
            <>
              <dt>{t("drmStatus", { defaultValue: "DRM" })}</dt>
              <dd>{tech.drmStatus}</dd>
            </>
          )}
          {tech?.validationStatus && (
            <>
              <dt>{t("validationStatus", { defaultValue: "Validation" })}</dt>
              <dd>{tech.validationStatus}</dd>
            </>
          )}
          {rep.files.map((file) => (
            <Fragment key={file.id}>
              <dt>{t("fileName", { defaultValue: "File" })}</dt>
              <dd>
                {file.displayName ?? file.id} ({formatSize(file.size)})
              </dd>
              {canReadStorage && file.checksum && (
                <>
                  <dt>
                    {t("checksum", { defaultValue: "Checksum (SHA-256)" })}
                  </dt>
                  <dd>
                    <span>{file.checksum}</span>{" "}
                    <Button
                      type="button"
                      onClick={() => void copyChecksum(file.id, file.checksum!)}
                    >
                      <Icon icon={UiCopyIcon} size="sm" />
                      <span>
                        {copiedId === file.id
                          ? t("copied", { defaultValue: "Copied" })
                          : t("copy", { defaultValue: "Copy" })}
                      </span>
                    </Button>
                  </dd>
                </>
              )}
              {canReadStorage && file.storageLocationName && (
                <>
                  <dt>
                    {t("storageVolume", { defaultValue: "Storage volume" })}
                  </dt>
                  <dd>
                    {file.storageLocationName} ({file.storageKind ?? "managed"}
                    {file.storageReadOnly ? " · read-only" : ""})
                  </dd>
                </>
              )}
              {canReadStorage && file.relativePath && (
                <>
                  <dt>{t("storagePath", { defaultValue: "Storage path" })}</dt>
                  <dd>{file.relativePath}</dd>
                </>
              )}
            </Fragment>
          ))}
        </dl>
      </Disclosure>
    </div>
  );
}

export function BookFilesEditionsPage() {
  const { t } = useTranslation("books");
  const { book, slug, reload, physicalCopiesVersion } = useBookDetailContext();
  const canWrite = usePermission(PERMISSIONS.BOOKS_WRITE);
  const canIngest = usePermission(PERMISSIONS.INGEST_WRITE);
  const canReadStorage = usePermission(PERMISSIONS.STORAGE_READ);

  const [editionDialogMode, setEditionDialogMode] = useState<"create" | "edit">(
    "create",
  );
  const [editingEdition, setEditingEdition] =
    useState<BookManifestationDetail | null>(null);
  const [editionDialogOpen, setEditionDialogOpen] = useState(false);

  const [replacingRep, setReplacingRep] =
    useState<BookRepresentationDetail | null>(null);
  const [removingRep, setRemovingRep] =
    useState<BookRepresentationDetail | null>(null);

  if (!book) return null;

  const canReplace = canWrite && canIngest;
  const repsByEdition = new Map<string, BookRepresentationDetail[]>();
  const unassignedReps: BookRepresentationDetail[] = [];

  for (const rep of book.representations) {
    if (rep.manifestationId) {
      const list = repsByEdition.get(rep.manifestationId) ?? [];
      list.push(rep);
      repsByEdition.set(rep.manifestationId, list);
    } else {
      unassignedReps.push(rep);
    }
  }

  const historicalReps = book.historicalRepresentations ?? [];

  function openCreateEdition() {
    setEditionDialogMode("create");
    setEditingEdition(null);
    setEditionDialogOpen(true);
  }

  function openEditEdition(edition: BookManifestationDetail) {
    setEditionDialogMode("edit");
    setEditingEdition(edition);
    setEditionDialogOpen(true);
  }

  return (
    <div className={styles.editionsPage}>
      <div className={styles.editionsToolbar}>
        <div>
          <h2 className={styles.sectionTitle}>
            {t("filesAndEditionsHeading", { defaultValue: "Files & Editions" })}
          </h2>
          <p className={styles.readingStateMeta}>
            {t("filesAndEditionsSummary", {
              defaultValue:
                "{{editions}} edition(s) · {{reps}} active digital representation(s)",
              editions: book.manifestations.length,
              reps: book.representations.length,
            })}
          </p>
        </div>
        {canWrite && (
          <Button type="button" variant="primary" onClick={openCreateEdition}>
            <Icon icon={UiAddIcon} size="sm" />
            <span>{t("addEdition", { defaultValue: "Add edition" })}</span>
          </Button>
        )}
      </div>

      {book.representations.length === 0 && (
        <Notice
          tone="info"
          title={t("noDigitalRepresentations", {
            defaultValue: "No active digital representations",
          })}
        >
          {t("noDigitalRepresentationsDetail", {
            defaultValue:
              "This Book Work has no playable digital files attached right now. Bibliographic editions and physical copies remain fully supported.",
          })}
        </Notice>
      )}

      {book.manifestations.map((edition, idx) => {
        const editionReps = repsByEdition.get(edition.id) ?? [];
        const bib = edition.bibliographic;
        const explicitIdentifiers = edition.identifiers ?? [];
        const explicitContributors = (edition.contributors ?? []).filter(
          (c) => c.source === "explicit",
        );
        const editionNarrators = edition.narrators ?? [];

        return (
          <article key={edition.id} className={styles.editionCard}>
            <div className={styles.editionCardHeader}>
              <div className={styles.editionCover}>
                <BookCover
                  coverFileId={edition.resolvedCoverFileId ?? book.coverFileId}
                  title={bib?.title.value ?? book.title}
                />
              </div>

              <div className={styles.editionHeaderBody}>
                <div className={styles.editionTitleRow}>
                  <div>
                    <h3 className={styles.editionTitle}>
                      {edition.label ||
                        bib?.editionStatement.value ||
                        t("editionNumber", {
                          defaultValue: "Edition {{number}}",
                          number: idx + 1,
                        })}
                    </h3>
                    {edition.expressionLabel && (
                      <p className={styles.readingStateMeta}>
                        {edition.expressionLabel}
                      </p>
                    )}
                  </div>
                  <div className={styles.repCardActions}>
                    {edition.coverSource && (
                      <Tag role="neutral" variant="outline">
                        {edition.coverSource === "explicit"
                          ? t("editionArtworkExplicit", {
                              defaultValue: "Edition cover",
                            })
                          : t("editionArtworkInherited", {
                              defaultValue: "Work cover",
                            })}
                      </Tag>
                    )}
                    {canWrite && (
                      <Button
                        type="button"
                        onClick={() => openEditEdition(edition)}
                      >
                        <Icon icon={UiPenIcon} size="sm" />
                        <span>
                          {t("editEdition", { defaultValue: "Edit edition" })}
                        </span>
                      </Button>
                    )}
                  </div>
                </div>

                {bib && (
                  <dl className={styles.editionMetaGrid}>
                    <EditionFieldRow
                      label={t("fieldTitle", { defaultValue: "Title" })}
                      field={bib.title}
                    />
                    {(bib.subtitle.value ||
                      bib.subtitle.source === "explicit") && (
                      <EditionFieldRow
                        label={t("subtitle", { defaultValue: "Subtitle" })}
                        field={bib.subtitle}
                      />
                    )}
                    <EditionFieldRow
                      label={t("publisher", { defaultValue: "Publisher" })}
                      field={bib.publisher}
                    />
                    <EditionFieldRow
                      label={t("publicationDate", {
                        defaultValue: "Published",
                      })}
                      field={bib.publicationDate}
                    />
                    <EditionFieldRow
                      label={t("language", { defaultValue: "Language" })}
                      field={bib.language}
                    />
                    <EditionFieldRow
                      label={t("physicalFormat", { defaultValue: "Format" })}
                      field={bib.physicalFormat}
                    />
                    <EditionFieldRow
                      label={t("pageCount", { defaultValue: "Pages" })}
                      field={bib.pageCount}
                    />
                    {bib.editionStatement.value && (
                      <EditionFieldRow
                        label={t("editionStatement", {
                          defaultValue: "Statement",
                        })}
                        field={bib.editionStatement}
                      />
                    )}
                  </dl>
                )}

                {explicitIdentifiers.length > 0 && (
                  <div className={styles.chipList}>
                    {explicitIdentifiers.map((id, i) => (
                      <Tag
                        key={`${id.type}-${id.value}-${i}`}
                        role="neutral"
                        variant="outline"
                      >
                        {id.type.toUpperCase().replace(/_/g, "-")}: {id.value}
                      </Tag>
                    ))}
                  </div>
                )}

                {(explicitContributors.length > 0 ||
                  editionNarrators.length > 0) && (
                  <p className={styles.readingStateMeta}>
                    {[...explicitContributors, ...editionNarrators]
                      .map((c) => `${c.name} (${c.role})`)
                      .join(" · ")}
                  </p>
                )}

                {edition.customFields && edition.customFields.length > 0 && (
                  <dl className={styles.editionMetaGrid}>
                    {edition.customFields.map((cf) => (
                      <div key={cf.key} className={styles.editionFieldItem}>
                        <div className={styles.editionFieldHeader}>
                          <dt>{cf.displayName}</dt>
                          <span className={styles.editionFieldSource}>
                            {cf.displayValue != null
                              ? t("fieldSourceEdition", {
                                  defaultValue: "Edition",
                                })
                              : t("fieldSourceMissing", {
                                  defaultValue: "Not set",
                                })}
                          </span>
                        </div>
                        <dd>{cf.displayValue ?? "—"}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            </div>

            {editionReps.length > 0 ? (
              <div className={styles.repCardList}>
                {editionReps.map((rep) => (
                  <RepresentationCard
                    key={rep.id}
                    slug={slug}
                    rep={rep}
                    canWrite={canWrite}
                    canReplace={canReplace}
                    canReadStorage={canReadStorage}
                    onReplace={setReplacingRep}
                    onRemove={setRemovingRep}
                  />
                ))}
              </div>
            ) : (
              <p className={styles.readingStateMeta}>
                {t("editionNoDigitalFiles", {
                  defaultValue: "No digital files attached to this edition.",
                })}
              </p>
            )}
          </article>
        );
      })}

      {unassignedReps.length > 0 && (
        <WorkDetailSection
          title={t("directRepresentationsHeading", {
            defaultValue: "Direct & Unassigned Representations",
          })}
          rule
        >
          <p className={styles.readingStateMeta}>
            {t("directRepresentationsHelp", {
              defaultValue:
                "Digital representations attached directly to this Book Work without a linked bibliographic edition.",
            })}
          </p>
          <div className={styles.repCardList}>
            {unassignedReps.map((rep) => (
              <RepresentationCard
                key={rep.id}
                slug={slug}
                rep={rep}
                canWrite={canWrite}
                canReplace={canReplace}
                canReadStorage={canReadStorage}
                onReplace={setReplacingRep}
                onRemove={setRemovingRep}
              />
            ))}
          </div>
        </WorkDetailSection>
      )}

      <PhysicalCopiesSection
        slug={slug}
        manifestations={book.manifestations}
        refreshVersion={physicalCopiesVersion}
      />

      {historicalReps.length > 0 && (
        <WorkDetailSection
          title={t("historicalRepresentationsHeading", {
            defaultValue: "Historical Representations",
          })}
          rule
        >
          <Disclosure
            title={t("historicalRepresentationsToggle", {
              defaultValue:
                "{{count}} retired representation(s) preserved for reading history",
              count: historicalReps.length,
            })}
          >
            <div className={styles.repCardList}>
              {historicalReps.map((rep) => (
                <div key={rep.id} className={styles.repCard}>
                  <div className={styles.repCardHeader}>
                    <div className={styles.repCardTitleGroup}>
                      <Badge role="neutral" variant="outline">
                        {rep.format.toUpperCase()}
                      </Badge>
                      <Tag
                        role={
                          rep.status === "superseded" ? "warning" : "neutral"
                        }
                        variant="soft"
                      >
                        {rep.status === "superseded"
                          ? t("statusSuperseded", {
                              defaultValue: "Superseded",
                            })
                          : t("statusRemoved", { defaultValue: "Removed" })}
                      </Tag>
                    </div>
                    {rep.removedAt && (
                      <span className={styles.readingStateMeta}>
                        {new Date(rep.removedAt).toLocaleDateString()}
                      </span>
                    )}
                  </div>
                  <p className={styles.repSummaryLine}>
                    {[
                      rep.historicalSnapshot?.displayName,
                      rep.historicalSnapshot?.mediaType,
                      rep.historicalSnapshot?.size != null
                        ? formatSize(rep.historicalSnapshot.size)
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || rep.id}
                  </p>
                </div>
              ))}
            </div>
          </Disclosure>
        </WorkDetailSection>
      )}

      <EditionEditorDialog
        slug={slug}
        edition={editingEdition}
        mode={editionDialogMode}
        open={editionDialogOpen}
        onOpenChange={setEditionDialogOpen}
        onSaved={reload}
      />

      <ReplaceRepresentationDialog
        slug={slug}
        representation={replacingRep}
        open={replacingRep !== null}
        onOpenChange={(open) => {
          if (!open) setReplacingRep(null);
        }}
        onCompleted={reload}
      />

      <RemoveRepresentationDialog
        slug={slug}
        representation={removingRep}
        open={removingRep !== null}
        onOpenChange={(open) => {
          if (!open) setRemovingRep(null);
        }}
        onCompleted={reload}
      />
    </div>
  );
}
