import { useEffect, useState } from "react";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import {
  ENRICHMENT_MODULES,
  type EnrichmentMode,
} from "@shared/metadata-enrichment";
import {
  instancePresetsDocumentSchema,
  type InstancePreset,
  type InstancePresetsDocument,
} from "@shared/instance-presets";
import styles from "./admin-configuration.module.css";

type Preview = {
  token: string;
  preset: { id: string; version: number };
  resources: { before: unknown; after: unknown };
  metadataModes: { module: string; before: string; after: string }[];
};
export function AdminPresetsSection() {
  const canRead = usePermission(PERMISSIONS.SYSTEM_SETTINGS_READ);
  const canWrite = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [saved, setSaved] = useState<InstancePresetsDocument | null>(null);
  const [draft, setDraft] = useState<InstancePresetsDocument | null>(null);
  const [id, setId] = useState("balanced");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (canRead)
      void api<{ data: InstancePresetsDocument }>("/admin/system/presets")
        .then(({ data }) => {
          setSaved(data);
          setDraft(data);
        })
        .catch(() => setMessage("Could not load presets."));
  }, [canRead]);
  if (!canRead) return null;
  const preset = draft?.presets.find((entry) => entry.id === id);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  function update(patch: Partial<InstancePreset>) {
    setDraft(
      (current) =>
        current && {
          ...current,
          presets: current.presets.map((entry) =>
            entry.id === id
              ? {
                  ...entry,
                  ...patch,
                  version:
                    (saved?.presets.find((value) => value.id === id)?.version ??
                      0) + 1,
                }
              : entry,
          ),
        },
    );
    setPreview(null);
    setReviewed(false);
  }
  async function save() {
    const parsed = instancePresetsDocumentSchema.safeParse(draft);
    if (!parsed.success) {
      setMessage(parsed.error.issues[0]?.message ?? "Invalid preset.");
      return;
    }
    try {
      const { data } = await api<{ data: InstancePresetsDocument }>(
        "/admin/system/presets",
        { method: "PUT", body: JSON.stringify(parsed.data) },
      );
      setSaved(data);
      setDraft(data);
      setMessage("Preset saved. Current instance settings were not changed.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save preset.",
      );
    }
  }
  async function previewApply() {
    try {
      const { data } = await api<{ data: Preview }>(
        `/admin/system/presets/${id}/preview`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setPreview(data);
      setReviewed(false);
      setMessage("");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not preview preset.",
      );
    }
  }
  async function apply() {
    if (!preview || !reviewed) return;
    try {
      await api(`/admin/system/presets/${id}/apply`, {
        method: "POST",
        body: JSON.stringify({ token: preview.token }),
      });
      setPreview(null);
      setReviewed(false);
      setMessage("Preset applied. It does not lock future changes.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not apply preset.",
      );
    }
  }
  return (
    <section className={styles.panel} aria-labelledby="instance-presets-title">
      <h3 id="instance-presets-title">Instance presets</h3>
      <p className={styles.hint}>
        Presets set initial resource and optional metadata modes. Preview shows
        each affected setting. Credentials, mount permissions and unrelated
        settings are preserved.
      </p>
      <div className={styles.stack}>
        <label className={styles.field}>
          Preset
          <select
            value={id}
            onChange={(event) => {
              setId(event.target.value);
              setPreview(null);
              setReviewed(false);
            }}
          >
            {draft?.presets.map((entry) => (
              <option value={entry.id} key={entry.id}>
                {entry.name} · v{entry.version}
              </option>
            ))}
          </select>
        </label>
        {preset && (
          <>
            <div className={styles.grid}>
              <label className={styles.field}>
                Name
                <input
                  value={preset.name}
                  disabled={!canWrite}
                  onChange={(event) => update({ name: event.target.value })}
                />
              </label>
              <label className={styles.field}>
                Global concurrency
                <input
                  type="number"
                  min="1"
                  max="16"
                  value={preset.resources.globalConcurrency}
                  disabled={!canWrite}
                  onChange={(event) =>
                    update({
                      resources: {
                        ...preset.resources,
                        globalConcurrency: Number(event.target.value),
                      },
                    })
                  }
                />
              </label>
              {(
                Object.keys(preset.resources.classes) as Array<
                  keyof typeof preset.resources.classes
                >
              ).map((key) => (
                <label className={styles.field} key={key}>
                  {key} slots
                  <input
                    type="number"
                    min="1"
                    max="16"
                    value={preset.resources.classes[key]}
                    disabled={!canWrite}
                    onChange={(event) =>
                      update({
                        resources: {
                          ...preset.resources,
                          classes: {
                            ...preset.resources.classes,
                            [key]: Number(event.target.value),
                          },
                        },
                      })
                    }
                  />
                </label>
              ))}
              <label className={styles.field}>
                Temporary storage (GiB)
                <input
                  type="number"
                  min="1"
                  max="1024"
                  value={preset.resources.temporaryStorage.maxBytes / 1024 ** 3}
                  disabled={!canWrite}
                  onChange={(event) =>
                    update({
                      resources: {
                        ...preset.resources,
                        temporaryStorage: {
                          ...preset.resources.temporaryStorage,
                          maxBytes: Number(event.target.value) * 1024 ** 3,
                        },
                      },
                    })
                  }
                />
              </label>
              <label className={styles.field}>
                Minimum free (GiB)
                <input
                  type="number"
                  min="0.5"
                  max="1024"
                  step="0.5"
                  value={
                    preset.resources.temporaryStorage.minimumFreeBytes /
                    1024 ** 3
                  }
                  disabled={!canWrite}
                  onChange={(event) =>
                    update({
                      resources: {
                        ...preset.resources,
                        temporaryStorage: {
                          ...preset.resources.temporaryStorage,
                          minimumFreeBytes:
                            Number(event.target.value) * 1024 ** 3,
                        },
                      },
                    })
                  }
                />
              </label>
            </div>
            <details>
              <summary>Metadata modes changed by this preset</summary>
              <div className={styles.grid}>
                {ENRICHMENT_MODULES.map((module) => (
                  <label className={styles.field} key={module}>
                    {module}
                    <select
                      value={preset.metadataModes[module] ?? "unchanged"}
                      disabled={!canWrite}
                      onChange={(event) => {
                        const modes = { ...preset.metadataModes };
                        if (event.target.value === "unchanged")
                          delete modes[module];
                        else
                          modes[module] = event.target.value as EnrichmentMode;
                        update({ metadataModes: modes });
                      }}
                    >
                      <option value="unchanged">Leave unchanged</option>
                      <option value="embedded-only">Embedded only</option>
                      <option value="local-only">Local only</option>
                      <option value="local-cache">Local and cache</option>
                      <option value="remote">Remote</option>
                      <option value="deferred-remote">Defer remote</option>
                    </select>
                  </label>
                ))}
              </div>
            </details>
            <div className={styles.actions}>
              {canWrite && (
                <>
                  <button
                    type="button"
                    disabled={!dirty}
                    onClick={() => void save()}
                  >
                    Save preset
                  </button>
                  <button
                    type="button"
                    disabled={!dirty}
                    onClick={() => {
                      setDraft(saved);
                      setPreview(null);
                      setMessage("");
                    }}
                  >
                    Cancel edits
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={dirty}
                onClick={() => void previewApply()}
              >
                Preview application
              </button>
            </div>
          </>
        )}
        {preview && (
          <div className={styles.notice}>
            <h4>Application preview</h4>
            <p>
              Preset {preview.preset.id} v{preview.preset.version}
            </p>
            <pre className={styles.code}>
              {JSON.stringify(preview.resources, null, 2)}
            </pre>
            {preview.metadataModes.map((mode) => (
              <p key={mode.module}>
                {mode.module}: {mode.before} → {mode.after}
              </p>
            ))}
            <label>
              <input
                type="checkbox"
                checked={reviewed}
                onChange={(event) => setReviewed(event.target.checked)}
              />{" "}
              I reviewed the affected settings
            </label>
            <div className={styles.actions}>
              <button
                type="button"
                disabled={!canWrite || !reviewed}
                onClick={() => void apply()}
              >
                Apply preset
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setReviewed(false);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
        {message && <p role="status">{message}</p>}
      </div>
    </section>
  );
}
