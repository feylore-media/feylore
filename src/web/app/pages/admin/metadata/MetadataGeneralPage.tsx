import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../../../api";
import { usePermission } from "../../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import {
  ENRICHMENT_MODULES,
  enrichmentSettingsSchema,
  type EnrichmentModule,
  type EnrichmentMode,
  type EnrichmentSettings,
} from "@shared/metadata-enrichment";
import type { MetadataPersistence } from "@shared/metadata-settings";
import { AdminPage } from "../AdminPage";
import styles from "../admin-configuration.module.css";

type ModuleSetting = {
  moduleId: string;
  metadataPersistence: MetadataPersistence;
};
type Status = {
  settings: EnrichmentSettings;
  control: { next_eligible_at?: string | null } | null;
  counts: { module: string; state: string; count: number }[];
};
const modes: EnrichmentMode[] = [
  "embedded-only",
  "local-only",
  "local-cache",
  "remote",
  "deferred-remote",
];

export function MetadataGeneralPage() {
  const canRead = usePermission(PERMISSIONS.METADATA_PROVIDERS_READ);
  const canWrite = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const [status, setStatus] = useState<Status | null>(null);
  const [draft, setDraft] = useState<EnrichmentSettings | null>(null);
  const [modules, setModules] = useState<ModuleSetting[]>([]);
  const [moduleId, setModuleId] = useState<EnrichmentModule>("books");
  const [persistence, setPersistence] =
    useState<MetadataPersistence>("neither");
  const [message, setMessage] = useState("");
  const load = useCallback(
    async (selectedModule: EnrichmentModule = "books") => {
      const [enrichment, metadata] = await Promise.all([
        api<{ data: Status }>("/metadata/enrichment"),
        api<{ data: { modules: ModuleSetting[] } }>("/metadata/settings"),
      ]);
      setStatus(enrichment.data);
      setDraft(enrichment.data.settings);
      setModules(metadata.data.modules);
      const mapped =
        selectedModule === "ttrpg"
          ? "books"
          : selectedModule === "podcasts"
            ? "audiobooks"
            : selectedModule === "movies" || selectedModule === "tv"
              ? "video"
              : selectedModule;
      setPersistence(
        metadata.data.modules.find((entry) => entry.moduleId === mapped)
          ?.metadataPersistence ?? "neither",
      );
    },
    [],
  );
  useEffect(() => {
    if (canRead)
      void load().catch(() => setMessage("Could not load metadata settings."));
  }, [canRead, load]);
  if (!canRead) return <p>Metadata provider read permission required.</p>;
  if (!draft || !status)
    return <p role="status">{message || "Loading metadata settings…"}</p>;
  const current = draft.modules[moduleId];
  const persistenceModule =
    moduleId === "ttrpg"
      ? "books"
      : moduleId === "podcasts"
        ? "audiobooks"
        : moduleId === "movies" || moduleId === "tv"
          ? "video"
          : moduleId;
  const savedPersistence =
    modules.find((entry) => entry.moduleId === persistenceModule)
      ?.metadataPersistence ?? "neither";
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(status.settings) ||
    persistence !== savedPersistence;
  function updateModule(patch: Partial<typeof current>) {
    setDraft(
      (previous) =>
        previous && {
          ...previous,
          modules: {
            ...previous.modules,
            [moduleId]: { ...previous.modules[moduleId], ...patch },
          },
        },
    );
  }
  async function save() {
    if (!status) return;
    const parsed = enrichmentSettingsSchema.safeParse(draft);
    if (!parsed.success) {
      setMessage(parsed.error.issues[0]?.message ?? "Invalid settings.");
      return;
    }
    try {
      if (JSON.stringify(parsed.data) !== JSON.stringify(status.settings))
        await api("/metadata/enrichment/settings", {
          method: "PUT",
          body: JSON.stringify(parsed.data),
        });
      if (persistence !== savedPersistence)
        await api(
          `/metadata/settings/${persistenceModule}/metadata-persistence`,
          { method: "PATCH", body: JSON.stringify({ persistence }) },
        );
      await load(moduleId);
      setMessage("Metadata settings saved.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not save metadata settings.",
      );
    }
  }
  async function run() {
    try {
      await api("/metadata/enrichment/run", { method: "POST" });
      await load(moduleId);
      setMessage("Deferred enrichment task requested.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not start enrichment.",
      );
    }
  }
  const pending = status.counts
    .filter((entry) => entry.state === "pending")
    .reduce((sum, entry) => sum + entry.count, 0);
  return (
    <AdminPage
      title="Metadata general"
      description="Acquisition mode, bulk thresholds, deferred enrichment and file persistence. Provider credentials and budgets have their own settings."
    >
      <div className={styles.stack}>
        <section className={styles.panel}>
          <h3>Deferred enrichment</h3>
          <p className={styles.hint}>
            The randomized interval is fixed at 31–150 minutes. It cannot be
            changed here.
          </p>
          <p>Pending subjects: {pending}</p>
          <p>
            Next eligible run:{" "}
            {status.control?.next_eligible_at ?? "Not scheduled"}
          </p>
          <div className={styles.grid}>
            <label>
              <input
                type="checkbox"
                checked={draft.enabled}
                disabled={!canWrite}
                onChange={(event) =>
                  setDraft({ ...draft, enabled: event.target.checked })
                }
              />{" "}
              Enable deferred enrichment
            </label>
            <label>
              <input
                type="checkbox"
                checked={draft.paused}
                disabled={!canWrite}
                onChange={(event) =>
                  setDraft({ ...draft, paused: event.target.checked })
                }
              />{" "}
              Pause deferred enrichment
            </label>
          </div>
          <div className={styles.actions}>
            <button
              type="button"
              disabled={!canWrite}
              onClick={() => void run()}
            >
              Run eligible work now
            </button>
            <Link to="/admin/jobs">Task activity</Link>
          </div>
        </section>
        <section className={styles.panel}>
          <h3>Module acquisition</h3>
          <div className={styles.grid}>
            <label className={styles.field}>
              Module
              <select
                value={moduleId}
                onChange={(event) => {
                  const next = event.target.value as EnrichmentModule;
                  setModuleId(next);
                  const mapped =
                    next === "ttrpg"
                      ? "books"
                      : next === "podcasts"
                        ? "audiobooks"
                        : next === "movies" || next === "tv"
                          ? "video"
                          : next;
                  setPersistence(
                    modules.find((entry) => entry.moduleId === mapped)
                      ?.metadataPersistence ?? "neither",
                  );
                }}
              >
                {ENRICHMENT_MODULES.map((module) => (
                  <option key={module} value={module}>
                    {module}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Ordinary acquisition
              <select
                value={current.mode}
                disabled={!canWrite}
                onChange={(event) =>
                  updateModule({ mode: event.target.value as EnrichmentMode })
                }
              >
                {modes.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Bulk acquisition
              <select
                value={current.bulkMode}
                disabled={!canWrite}
                onChange={(event) =>
                  updateModule({
                    bulkMode: event.target.value as EnrichmentMode,
                  })
                }
              >
                {modes.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.field}>
              Bulk threshold
              <input
                type="number"
                min="1"
                max="1000000"
                value={current.bulkThreshold}
                disabled={!canWrite}
                onChange={(event) =>
                  updateModule({ bulkThreshold: Number(event.target.value) })
                }
              />
            </label>
            <label className={styles.field}>
              File metadata persistence
              <select
                value={persistence}
                disabled={!canWrite}
                onChange={(event) =>
                  setPersistence(event.target.value as MetadataPersistence)
                }
              >
                <option value="neither">Feylore database only</option>
                <option value="write_to_file">Write to supported files</option>
                <option value="write_to_sidecar">Write sidecar</option>
              </select>
            </label>
          </div>
          <p className={styles.hint}>
            Writeback remains subject to storage mount permissions and protected
            user fields. Local or embedded metadata remains usable during
            provider failures.
          </p>
          <div className={styles.actions}>
            <Link to="/admin/metadata/providers">Providers</Link>
            <Link to="/admin/metadata/aggregation">Priority & aggregation</Link>
            <Link to="/admin/metadata/cache">Cache & API limits</Link>
          </div>
        </section>
        <div className={styles.actions}>
          {canWrite && (
            <>
              <button
                type="button"
                disabled={!dirty}
                onClick={() => void save()}
              >
                Save
              </button>
              <button
                type="button"
                disabled={!dirty}
                onClick={() => {
                  setDraft(status.settings);
                  setPersistence(savedPersistence);
                  setMessage("");
                }}
              >
                Cancel
              </button>
            </>
          )}
        </div>
        {message && <p role="status">{message}</p>}
      </div>
    </AdminPage>
  );
}
