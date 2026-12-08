import { AdminSelectionField } from "./AdminSelectionField";
import { useTranslation } from "react-i18next";
import { AdminOperationEditor } from "./AdminOperationEditor";
import { useAdminDraftGuard } from "./useAdminDraftGuard";
import { AdminDestinationPreview } from "./AdminDestinationPreview";
import { AdminReportingPolicyFields } from "./AdminReportingPolicyFields";
import { AdminStoragePolicyFields } from "./AdminStoragePolicyFields";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import {
  PROCESSING_MODULE_IDS,
  type ProcessingModuleId,
} from "@shared/processing-policy";
import {
  ingestionProfilesDocumentSchema,
  type IngestionProfile,
  type IngestionProfilesDocument,
} from "@shared/ingestion-profiles";
import type { CapabilityDescriptor } from "@shared/ingestion-capabilities";
import type { EnrichmentMode } from "@shared/metadata-enrichment";
import { AdminPage } from "./AdminPage";
import styles from "./admin-configuration.module.css";
import { AdminMountMultiSelect } from "./AdminMountSelector";

const emptyProfile = (): IngestionProfile => ({
  id: `profile-${Date.now().toString(36)}`,
  version: 1,
  name: "New profile",
  enabled: false,
  priority: 100,
  formats: ["epub"],
  modules: ["books"],
  mountIds: [],
  overrides: {},
});
const split = (value: string) => [
  ...new Set(
    value
      .split(",")
      .map((part) => part.trim().toLowerCase())
      .filter(Boolean),
  ),
];
const enabledValue = (value: boolean | undefined) =>
  value === undefined ? "inherit" : String(value);

export function AdminImportPoliciesPage() {
  const [context] = useSearchParams();
  const { t } = useTranslation("admin");
  const canRead = usePermission(PERMISSIONS.SYSTEM_SETTINGS_READ);
  const canWrite = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [saved, setSaved] = useState<IngestionProfilesDocument | null>(null);
  const [draft, setDraft] = useState<IngestionProfilesDocument | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(
    context.get("profile"),
  );
  const [capabilities, setCapabilities] = useState<CapabilityDescriptor[]>([]);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<unknown>(null);
  const [previewModule, setPreviewModule] = useState<ProcessingModuleId>(
    (context.get("module") as ProcessingModuleId) || "books",
  );
  const [previewFormat, setPreviewFormat] = useState(
    context.get("format") || "epub",
  );
  useEffect(() => {
    if (!canRead) return;
    void Promise.all([
      api<{ data: IngestionProfilesDocument }>("/processing/profiles"),
      api<{ data: CapabilityDescriptor[] }>("/ingest/capabilities"),
    ])
      .then(([profiles, caps]) => {
        setSaved(profiles.data);
        setDraft(profiles.data);
        setCapabilities(caps.data);
      })
      .catch(() => setMessage("Could not load import policies."));
  }, [canRead]);
  useAdminDraftGuard(JSON.stringify(draft) !== JSON.stringify(saved));
  if (!canRead) return <p>System settings permission required.</p>;
  if (!draft)
    return <p role="status">{message || "Loading import policies…"}</p>;
  const selected = draft.profiles.find((profile) => profile.id === selectedId);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const converters = capabilities.filter(
    (capability) => capability.operation === "publication-convert",
  );
  const validators = capabilities.filter(
    (capability) => capability.operation === "publication-conformance",
  );
  function updateProfile(patch: Partial<IngestionProfile>) {
    setDraft(
      (current) =>
        current && {
          ...current,
          profiles: current.profiles.map((profile) =>
            profile.id === selectedId
              ? {
                  ...profile,
                  ...patch,
                  version:
                    (saved?.profiles.find((entry) => entry.id === selectedId)
                      ?.version ?? 0) + 1,
                }
              : profile,
          ),
        },
    );
    setPreview(null);
  }
  function setOverride(
    key: keyof IngestionProfile["overrides"],
    value: unknown,
  ) {
    if (!selected) return;
    const overrides = { ...selected.overrides, [key]: value };
    if (value === undefined) delete overrides[key];
    updateProfile({ overrides });
  }
  function add() {
    const profile = emptyProfile();
    setDraft(
      (current) =>
        current && { ...current, profiles: [...current.profiles, profile] },
    );
    setSelectedId(profile.id);
  }
  function clone() {
    if (!selected) return;
    const copy = {
      ...selected,
      id: `profile-${Date.now().toString(36)}`,
      version: 1,
      name: `${selected.name} copy`,
      enabled: false,
    };
    setDraft(
      (current) =>
        current && { ...current, profiles: [...current.profiles, copy] },
    );
    setSelectedId(copy.id);
  }
  async function save() {
    const parsed = ingestionProfilesDocumentSchema.safeParse(draft);
    if (!parsed.success) {
      setMessage(
        parsed.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; "),
      );
      return;
    }
    try {
      const { data } = await api<{ data: IngestionProfilesDocument }>(
        "/processing/profiles",
        { method: "PUT", body: JSON.stringify(parsed.data) },
      );
      setSaved(data);
      setDraft(data);
      setMessage(
        "Import policies saved. Existing intake snapshots keep their selected policy.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save policies.",
      );
    }
  }
  async function previewPolicy() {
    try {
      const { data } = await api<{ data: unknown }>(
        "/processing/effective/preview",
        {
          method: "POST",
          body: JSON.stringify({
            moduleId: previewModule,
            format: previewFormat,
            document: draft,
            ...(context.get("mount") ? { mountId: context.get("mount") } : {}),
          }),
        },
      );
      setPreview(data);
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Preview failed.");
    }
  }
  function exportProfiles() {
    const blob = new Blob([JSON.stringify(draft, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "feylore-ingestion-profiles-v1.json";
    anchor.click();
    URL.revokeObjectURL(url);
  }
  async function importProfiles(file: File | undefined) {
    if (!file) return;
    if (file.size > 1024 * 1024) {
      setMessage("Profile document exceeds 1 MiB");
      return;
    }
    try {
      const parsed = ingestionProfilesDocumentSchema.parse(
        JSON.parse(await file.text()),
      );
      setDraft(
        (current) => current && { ...parsed, revision: current.revision },
      );
      setSelectedId(null);
      setMessage("Imported profiles are ready to review. Save to apply.");
    } catch {
      setMessage("Invalid profile document.");
    }
  }
  return (
    <AdminPage
      title="Import policies"
      description="Named profiles select processing overrides for matching file types, modules and mounts. Higher priority wins; overlapping equal-priority routes are rejected."
    >
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <AdminSelectionField
            label={t("waveA.profiles")}
            value={selectedId ?? ""}
            onChange={(value) => setSelectedId(value || null)}
            options={[
              { value: "", label: t("waveA.chooseProfile") },
              ...draft.profiles.map((p) => ({
                value: p.id,
                label: `${p.name}${p.enabled ? "" : " (" + t("waveA.disabled") + ")"}`,
              })),
            ]}
          />
          {canWrite && (
            <>
              <button type="button" onClick={add}>
                Create
              </button>
              <button type="button" disabled={!selected} onClick={clone}>
                Clone
              </button>
              <button type="button" onClick={exportProfiles}>
                Export
              </button>
              <label className={styles.field}>
                Import JSON
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={(event) =>
                    void importProfiles(event.target.files?.[0])
                  }
                />
              </label>
            </>
          )}
        </div>
        {selected && (
          <section className={styles.panel} aria-label="Profile editor">
            <div className={styles.grid}>
              <label className={styles.field}>
                Name
                <input
                  value={selected.name}
                  disabled={!canWrite}
                  onChange={(event) =>
                    updateProfile({ name: event.target.value })
                  }
                />
              </label>
              <label className={styles.field}>
                Priority
                <input
                  type="number"
                  min="0"
                  max="10000"
                  value={selected.priority}
                  disabled={!canWrite}
                  onChange={(event) =>
                    updateProfile({ priority: Number(event.target.value) })
                  }
                />
              </label>
              <label className={styles.field}>
                Eligible file types, comma separated
                <input
                  value={selected.formats.join(", ")}
                  disabled={!canWrite}
                  onChange={(event) =>
                    updateProfile({ formats: split(event.target.value) })
                  }
                />
              </label>
              <AdminMountMultiSelect
                value={selected.mountIds}
                disabled={!canWrite}
                onChange={(mountIds) => updateProfile({ mountIds })}
              />
              <label className={styles.field}>
                Enabled
                <select
                  value={String(selected.enabled)}
                  disabled={!canWrite}
                  onChange={(event) =>
                    updateProfile({ enabled: event.target.value === "true" })
                  }
                >
                  <option value="false">No</option>
                  <option value="true">Yes</option>
                </select>
              </label>
            </div>
            <fieldset>
              <legend>Eligible modules (none means all)</legend>
              <div className={styles.grid}>
                {PROCESSING_MODULE_IDS.map((module) => (
                  <label key={module}>
                    <input
                      type="checkbox"
                      checked={selected.modules.includes(module)}
                      disabled={!canWrite}
                      onChange={(event) =>
                        updateProfile({
                          modules: event.target.checked
                            ? [...selected.modules, module]
                            : selected.modules.filter(
                                (entry) => entry !== module,
                              ),
                        })
                      }
                    />{" "}
                    {module}
                  </label>
                ))}
              </div>
            </fieldset>
            <h3>Processing overrides</h3>
            <div className={styles.grid}>
              {(
                ["metadataProcessingEnabled", "automaticGrouping"] as const
              ).map((key) => (
                <label className={styles.field} key={key}>
                  {key === "metadataProcessingEnabled"
                    ? "Embedded metadata processing"
                    : "Automatic grouping"}
                  <select
                    value={enabledValue(selected.overrides[key])}
                    disabled={!canWrite}
                    onChange={(event) =>
                      setOverride(
                        key,
                        event.target.value === "inherit"
                          ? undefined
                          : event.target.value === "true",
                      )
                    }
                  >
                    <option value="inherit">Inherit module default</option>
                    <option value="true">Enabled</option>
                    <option value="false">Disabled</option>
                  </select>
                </label>
              ))}
              <label className={styles.field}>
                Identity hashing
                <select
                  value={selected.overrides.identityHashing ?? "inherit"}
                  disabled={!canWrite}
                  onChange={(event) =>
                    setOverride(
                      "identityHashing",
                      event.target.value === "inherit"
                        ? undefined
                        : event.target.value,
                    )
                  }
                >
                  <option value="inherit">Inherit module default</option>
                  <option value="full">Full</option>
                  <option value="on-demand">On demand</option>
                  <option value="disabled">Disabled</option>
                </select>
              </label>
              <label className={styles.field}>
                Duplicate handling
                <select
                  value={selected.overrides.duplicateHandling ?? "inherit"}
                  disabled={!canWrite}
                  onChange={(event) =>
                    setOverride(
                      "duplicateHandling",
                      event.target.value === "inherit"
                        ? undefined
                        : event.target.value,
                    )
                  }
                >
                  <option value="inherit">Inherit module default</option>
                  <option value="reuse">Reuse</option>
                  <option value="review">Review</option>
                  <option value="keep">Keep</option>
                </select>
              </label>
              <AdminStoragePolicyFields
                value={selected.overrides.storage}
                disabled={!canWrite}
                onChange={(value) => setOverride("storage", value)}
                allowInheritance
              />
              <AdminReportingPolicyFields
                value={selected.overrides.reporting}
                disabled={!canWrite}
                onChange={(value) => setOverride("reporting", value)}
                allowInheritance
              />

              <label className={styles.field}>
                Title naming pattern
                <input
                  value={selected.overrides.titleTemplate ?? ""}
                  placeholder="Inherit module default"
                  disabled={!canWrite}
                  onChange={(event) =>
                    setOverride(
                      "titleTemplate",
                      event.target.value || undefined,
                    )
                  }
                />
              </label>
              <label className={styles.field}>
                Destination path pattern
                <input
                  value={selected.overrides.pathTemplate ?? ""}
                  placeholder="Inherit module default"
                  disabled={!canWrite}
                  onChange={(event) =>
                    setOverride("pathTemplate", event.target.value || undefined)
                  }
                />
              </label>
              <label className={styles.field}>
                Organize into managed library
                <select
                  value={enabledValue(
                    selected.overrides.fileOperations?.organizeIntoLibrary,
                  )}
                  disabled={!canWrite}
                  onChange={(event) =>
                    setOverride(
                      "fileOperations",
                      event.target.value === "inherit"
                        ? undefined
                        : {
                            renameFiles:
                              selected.overrides.fileOperations?.renameFiles ??
                              true,
                            organizeIntoLibrary: event.target.value === "true",
                          },
                    )
                  }
                >
                  <option value="inherit">Inherit module default</option>
                  <option value="true">Enabled</option>
                  <option value="false">Keep in place</option>
                </select>
              </label>
              <label className={styles.field}>
                Rename files
                <select
                  value={enabledValue(
                    selected.overrides.fileOperations?.renameFiles,
                  )}
                  disabled={!canWrite}
                  onChange={(event) =>
                    setOverride(
                      "fileOperations",
                      event.target.value === "inherit"
                        ? undefined
                        : {
                            renameFiles: event.target.value === "true",
                            organizeIntoLibrary:
                              selected.overrides.fileOperations
                                ?.organizeIntoLibrary ?? true,
                          },
                    )
                  }
                >
                  <option value="inherit">Inherit module default</option>
                  <option value="true">Enabled</option>
                  <option value="false">Keep original name</option>
                </select>
              </label>
              <label className={styles.field}>
                Conversion
                <select
                  value={enabledValue(selected.overrides.conversion?.enabled)}
                  disabled={!canWrite}
                  onChange={(event) =>
                    setOverride(
                      "conversion",
                      event.target.value === "inherit"
                        ? undefined
                        : {
                            ...selected.overrides.conversion,
                            enabled: event.target.value === "true",
                            target:
                              event.target.value === "true" ? "epub-3.3" : null,
                          },
                    )
                  }
                >
                  <option value="inherit">Inherit module default</option>
                  <option value="false">Disabled</option>
                  <option value="true">EPUB 3.3</option>
                </select>
              </label>
              {selected.overrides.conversion?.enabled && (
                <>
                  {selected.formats
                    .filter((format) => format !== "epub")
                    .map((format) => {
                      const compatible = converters.filter(
                        (capability) =>
                          selected.modules.some((module) =>
                            capability.modules.includes(module),
                          ) &&
                          capability.formats.includes(format) &&
                          capability.targets?.includes("epub-3.3"),
                      );
                      if (!compatible.length) return null;
                      return (
                        <label className={styles.field} key={format}>
                          {format.toUpperCase()} primary converter
                          <select
                            value={
                              selected.overrides.conversion?.implementations?.[
                                format as "mobi" | "azw" | "azw3" | "fb2"
                              ] ??
                              compatible.find(
                                (capability) => capability.available,
                              )?.id ??
                              ""
                            }
                            disabled={!canWrite}
                            onChange={(event) =>
                              setOverride("conversion", {
                                ...selected.overrides.conversion,
                                implementations: {
                                  ...selected.overrides.conversion
                                    ?.implementations,
                                  [format]: event.target.value,
                                },
                              })
                            }
                          >
                            {compatible.map((capability) => (
                              <option
                                key={capability.id}
                                value={capability.id}
                                disabled={!capability.available}
                              >
                                {capability.id}
                              </option>
                            ))}
                          </select>
                        </label>
                      );
                    })}
                  <label className={styles.field}>
                    Already compliant EPUB
                    <select
                      value={String(
                        selected.overrides.conversion.skipCompliant !== false,
                      )}
                      disabled={!canWrite}
                      onChange={(event) =>
                        setOverride("conversion", {
                          ...selected.overrides.conversion,
                          skipCompliant: event.target.value === "true",
                        })
                      }
                    >
                      <option value="true">Skip conversion</option>
                      <option value="false">Convert again</option>
                    </select>
                  </label>
                  <label className={styles.field}>
                    Conversion failure
                    <select
                      value={
                        selected.overrides.conversion.failurePolicy ??
                        "publish-original"
                      }
                      disabled={!canWrite}
                      onChange={(event) =>
                        setOverride("conversion", {
                          ...selected.overrides.conversion,
                          failurePolicy: event.target.value as
                            "publish-original" | "review",
                        })
                      }
                    >
                      <option value="publish-original">Publish original</option>
                      <option value="review">Hold for review</option>
                    </select>
                  </label>
                  <label className={styles.field}>
                    External source derivative
                    <select
                      value={String(
                        selected.overrides.conversion
                          .allowExternalDerivatives === true,
                      )}
                      disabled={!canWrite}
                      onChange={(event) =>
                        setOverride("conversion", {
                          ...selected.overrides.conversion,
                          allowExternalDerivatives:
                            event.target.value === "true",
                        })
                      }
                    >
                      <option value="false">Do not create</option>
                      <option value="true">
                        Create in managed derivative storage
                      </option>
                    </select>
                  </label>
                </>
              )}
              {selected.overrides.conversion?.enabled && (
                <>
                  <label className={styles.field}>
                    Primary converter
                    <select
                      value={
                        selected.overrides.conversion.implementations?.epub ??
                        converters.find(
                          (capability) =>
                            capability.available &&
                            capability.formats.includes("epub"),
                        )?.id ??
                        ""
                      }
                      disabled={!canWrite}
                      onChange={(event) =>
                        setOverride("conversion", {
                          ...selected.overrides.conversion,
                          implementations: {
                            ...selected.overrides.conversion?.implementations,
                            epub: event.target.value,
                          },
                        })
                      }
                    >
                      {converters
                        .filter(
                          (capability) =>
                            capability.formats.includes("epub") &&
                            capability.targets?.includes("epub-3.3") &&
                            selected.modules.some((module) =>
                              capability.modules.includes(module),
                            ),
                        )
                        .map((capability) => (
                          <option
                            key={capability.id}
                            value={capability.id}
                            disabled={!capability.available}
                          >
                            {capability.id}
                            {capability.available
                              ? ""
                              : ` — ${capability.unavailableReason}`}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className={styles.field}>
                    Output validator
                    <select
                      value={
                        selected.overrides.conversion.validator
                          ?.implementation ??
                        validators.find((capability) => capability.available)
                          ?.id ??
                        ""
                      }
                      disabled={!canWrite}
                      onChange={(event) =>
                        setOverride("conversion", {
                          ...selected.overrides.conversion,
                          validator: { implementation: event.target.value },
                        })
                      }
                    >
                      {validators.map((capability) => (
                        <option
                          key={capability.id}
                          value={capability.id}
                          disabled={!capability.available}
                        >
                          {capability.id}
                          {capability.available
                            ? ""
                            : ` — ${capability.unavailableReason}`}
                        </option>
                      ))}
                    </select>
                  </label>
                </>
              )}
            </div>
            <div className={styles.grid}>
              <label className={styles.field}>
                Metadata acquisition mode
                <select
                  value={selected.enrichment?.mode ?? "inherit"}
                  disabled={!canWrite}
                  onChange={(event) =>
                    updateProfile({
                      enrichment:
                        event.target.value === "inherit"
                          ? undefined
                          : {
                              ...selected.enrichment,
                              mode: event.target.value as EnrichmentMode,
                            },
                    })
                  }
                >
                  <option value="inherit">Inherit module default</option>
                  <option value="embedded-only">Embedded only</option>
                  <option value="local-only">Local only</option>
                  <option value="local-cache">Local and cache</option>
                  <option value="remote">Remote</option>
                  <option value="deferred-remote">Defer remote</option>
                </select>
              </label>
              <label className={styles.field}>
                Bulk metadata mode
                <select
                  value={selected.enrichment?.bulkMode ?? "inherit"}
                  disabled={!canWrite}
                  onChange={(event) =>
                    updateProfile({
                      enrichment:
                        event.target.value === "inherit"
                          ? undefined
                          : {
                              ...selected.enrichment,
                              bulkMode: event.target.value as EnrichmentMode,
                            },
                    })
                  }
                >
                  <option value="inherit">Inherit module default</option>
                  <option value="embedded-only">Embedded only</option>
                  <option value="local-only">Local only</option>
                  <option value="local-cache">Local and cache</option>
                  <option value="deferred-remote">Defer remote</option>
                </select>
              </label>
            </div>
            <p className={styles.hint}>
              Provider credentials and budgets belong to Metadata
              administration. Storage permissions and resource limits remain
              mandatory.
            </p>
            <div className={styles.actions}>
              <button
                type="button"
                disabled={!canWrite}
                onClick={() => {
                  setDraft({
                    ...draft,
                    profiles: draft.profiles.filter(
                      (profile) => profile.id !== selected.id,
                    ),
                  });
                  setSelectedId(null);
                }}
              >
                Remove profile
              </button>
              <Link to="/admin/metadata/general">Metadata settings</Link>
              <Link to="/admin/operations/resources">Resource limits</Link>
            </div>
          </section>
        )}
        {selected &&
          ["extraction", "conversion"].map((stage) => (
            <AdminOperationEditor
              key={selected.id + stage}
              moduleId={selected.modules[0] ?? previewModule}
              format={selected.formats[0] ?? previewFormat}
              stage={stage}
              capabilities={capabilities}
              profile={{
                value: selected.overrides.operationSelections,
                onChange: (value) => setOverride("operationSelections", value),
              }}
            />
          ))}
        <section className={styles.panel}>
          <AdminDestinationPreview
            moduleId={previewModule}
            override={canWrite ? selected?.overrides : undefined}
          />
          <h3>Effective policy preview</h3>
          <div className={styles.toolbar}>
            <label className={styles.field}>
              Module
              <select
                value={previewModule}
                onChange={(event) =>
                  setPreviewModule(event.target.value as ProcessingModuleId)
                }
              >
                {PROCESSING_MODULE_IDS.map((module) => (
                  <option key={module} value={module}>
                    {module}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              File type
              <input
                value={previewFormat}
                onChange={(event) =>
                  setPreviewFormat(event.target.value.toLowerCase())
                }
              />
            </label>
            <button type="button" onClick={() => void previewPolicy()}>
              Preview without saving
            </button>
          </div>
          {preview !== null && (
            <pre className={styles.code}>
              {JSON.stringify(preview, null, 2)}
            </pre>
          )}
        </section>
        <div className={styles.actions}>
          {canWrite && (
            <>
              <button
                type="button"
                disabled={!dirty}
                onClick={() => void save()}
              >
                Save policies
              </button>
              <button
                type="button"
                disabled={!dirty}
                onClick={() => {
                  setDraft(saved);
                  setSelectedId(null);
                  setMessage("");
                }}
              >
                Cancel
              </button>
            </>
          )}
          <Link to="/admin/ingestion/pipeline">Pipeline overview</Link>
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </AdminPage>
  );
}
