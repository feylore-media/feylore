import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../../../api";
import { usePermission } from "../../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import {
  metadataProviderPolicySchema,
  type MetadataProviderPolicy,
} from "@shared/metadata-provider-policy";
import type { ProviderView } from "./useMetadataModuleSettings";
import { AdminPage } from "../AdminPage";
import {
  ProviderStatus,
  type InfrastructureStatus,
} from "./ProviderOperationalDetails";
import { MetadataMaintenanceActions } from "./MetadataMaintenanceActions";
import styles from "../admin-configuration.module.css";

type Infrastructure = { policy: MetadataProviderPolicy } & InfrastructureStatus;
const fields: Array<[keyof MetadataProviderPolicy, string, number]> = [
  ["concurrency", "Concurrent provider requests", 16],
  ["interactiveReserve", "Interactive reservation", 16],
  ["requestsPerWindow", "Requests per window", 100000],
  ["dailyBudget", "Daily request budget", 1000000],
  ["windowMs", "Request window (ms)", 86400000],
  ["minIntervalMs", "Minimum request interval (ms)", 60000],
  ["failureThreshold", "Circuit failure threshold", 100],
  ["circuitMs", "Circuit recovery delay (ms)", 86400000],
  ["positiveTtlMs", "Positive cache lifetime (ms)", 31536000000],
  ["negativeTtlMs", "Negative cache lifetime (ms)", 604800000],
  ["maxEntries", "Maximum cached entries", 100000],
  ["maxBytes", "Maximum cache bytes", 1073741824],
];

export function MetadataCachePage() {
  const canRead = usePermission(PERMISSIONS.METADATA_PROVIDERS_READ);
  const canWrite = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState<MetadataProviderPolicy | null>(null);
  const [draft, setDraft] = useState<MetadataProviderPolicy | null>(null);
  const [state, setState] = useState<InfrastructureStatus | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (canRead)
      void api<{ data: ProviderView[] }>("/metadata/providers")
        .then(({ data }) => {
          const implemented = data.filter(
            (p) => p.implemented && p.sourceCategory === "provider",
          );
          setProviders(implemented);
          setKey(implemented[0]?.key ?? "");
        })
        .catch(() => setMessage("Could not load providers."));
  }, [canRead]);
  useEffect(() => {
    if (!key) return;
    let active = true;
    setDraft(null);
    setState(null);
    void api<{ data: Infrastructure }>(
      `/metadata/providers/${encodeURIComponent(key)}/infrastructure`,
    )
      .then(({ data }) => {
        if (!active) return;
        setSaved(data.policy);
        setDraft(data.policy);
        setState(data);
      })
      .catch(() => setMessage("Could not load provider limits."));
    return () => {
      active = false;
    };
  }, [key]);
  if (!canRead) return <p>Metadata provider read permission required.</p>;
  async function save() {
    const parsed = metadataProviderPolicySchema.safeParse(draft);
    if (!parsed.success) {
      setMessage(parsed.error.issues[0]?.message ?? "Invalid provider limits.");
      return;
    }
    try {
      await api(`/metadata/providers/${encodeURIComponent(key)}`, {
        method: "PATCH",
        body: JSON.stringify({ infrastructure: parsed.data }),
      });
      setSaved(parsed.data);
      setDraft(parsed.data);
      setMessage("Provider limits saved.");
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Could not save provider limits.",
      );
    }
  }
  return (
    <AdminPage
      title="Cache & API limits"
      description="Provider specific cache capacity and shared request budgets. Provider hard limits still constrain these values."
    >
      <div className={styles.stack}>
        <label className={styles.field}>
          Provider
          <select value={key} onChange={(event) => setKey(event.target.value)}>
            {providers.map((provider) => (
              <option key={provider.key} value={provider.key}>
                {provider.name}
              </option>
            ))}
          </select>
        </label>
        {draft ? (
          <section className={styles.panel}>
            <h3>Request and cache policy</h3>
            <div className={styles.grid}>
              {fields.map(([field, label, max]) => (
                <label className={styles.field} key={field}>
                  {label}
                  <input
                    type="number"
                    min={
                      field === "positiveTtlMs" ||
                      field === "negativeTtlMs" ||
                      field === "minIntervalMs"
                        ? 0
                        : 1
                    }
                    max={max}
                    value={draft[field]}
                    disabled={!canWrite}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        [field]: Number(event.target.value),
                      })
                    }
                  />
                </label>
              ))}
            </div>
            {state && <ProviderStatus data={state} />}
            <div className={styles.actions}>
              {canWrite && (
                <>
                  <button
                    type="button"
                    disabled={JSON.stringify(draft) === JSON.stringify(saved)}
                    onClick={() => void save()}
                  >
                    Save limits
                  </button>
                  <button
                    type="button"
                    disabled={JSON.stringify(draft) === JSON.stringify(saved)}
                    onClick={() => setDraft(saved)}
                  >
                    Cancel
                  </button>
                </>
              )}
              <Link to="/admin/metadata/providers">Provider configuration</Link>
              <Link to="/admin/metadata/datasets">Datasets & mirrors</Link>
            </div>
          </section>
        ) : (
          <p role="status">Loading provider limits…</p>
        )}
        {message && <p role="status">{message}</p>}
        <MetadataMaintenanceActions
          tasks={["metadata.cache.cleanup", "maintenance.metadata"]}
        />
      </div>
    </AdminPage>
  );
}
