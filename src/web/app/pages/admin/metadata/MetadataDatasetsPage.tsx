import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api } from "../../../api";
import { usePermission } from "../../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import {
  datasetConfigSchema,
  type MetadataRetrievalPolicy,
} from "@shared/metadata-datasets";
import type { ProviderView } from "./useMetadataModuleSettings";
import { AdminPage } from "../AdminPage";
import styles from "../admin-configuration.module.css";
import { DatasetOperations, type DatasetVersion } from "./DatasetOperations";
import { useTranslation } from "react-i18next";

type Dataset = {
  id: string;
  name: string;
  license: string;
  documentation: string;
  configuration: ReturnType<typeof datasetConfigSchema.parse>;
  activeVersion: string | null;
  available: {
    version: string;
    url: string;
    sha256?: string;
    bytes?: number;
  } | null;
  capacity: { freeBytes: number; totalBytes: number } | null;
  updateAvailable: boolean;
  checkedAt: string | null;
  versions: DatasetVersion[];
};
type ProviderDatasets = {
  retrievalPolicy: MetadataRetrievalPolicy;
  datasets: Dataset[];
};

export function MetadataDatasetsPage() {
  const { t } = useTranslation("metadata");
  const canRead = usePermission(PERMISSIONS.METADATA_PROVIDERS_READ);
  const canWrite = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const [providers, setProviders] = useState<ProviderView[]>([]);
  const [providerKey, setProviderKey] = useState("");
  const [data, setData] = useState<ProviderDatasets | null>(null);
  const [draftMirrors, setDraftMirrors] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (canRead)
      void api<{ data: ProviderView[] }>("/metadata/providers")
        .then(({ data }) => {
          const supported = data.filter(
            (p) => p.implemented && p.datasets?.length,
          );
          setProviders(supported);
          setProviderKey(supported[0]?.key ?? "");
        })
        .catch(() => setMessage("Could not load providers."));
  }, [canRead]);
  async function load(key: string) {
    const result = await api<{ data: ProviderDatasets }>(
      `/metadata/providers/${encodeURIComponent(key)}/datasets`,
    );
    setData(result.data);
    setDraftMirrors(
      Object.fromEntries(
        result.data.datasets.map((dataset) => [
          dataset.id,
          dataset.configuration.mirror ?? "",
        ]),
      ),
    );
  }
  useEffect(() => {
    if (providerKey)
      void load(providerKey).catch(() =>
        setMessage("Could not load datasets."),
      );
  }, [providerKey]);
  if (!canRead) return <p>Metadata provider read permission required.</p>;
  async function action(id: string, kind: "check" | "import") {
    const dataset = data?.datasets.find((entry) => entry.id === id);
    if (!dataset) return;
    try {
      if (kind === "import" && !dataset.available) {
        setMessage("Check for an available version first.");
        return;
      }
      await api(
        `/metadata/providers/${encodeURIComponent(providerKey)}/datasets/${encodeURIComponent(id)}/${kind}`,
        {
          method: "POST",
          ...(kind === "import"
            ? {
                body: JSON.stringify({
                  version: dataset.available!.version,
                  source: { kind: "download" },
                  sha256: dataset.available!.sha256,
                }),
              }
            : {}),
        },
      );
      setMessage(
        `${kind === "check" ? "Dataset check" : "Dataset import"} queued. See Tasks & jobs for progress.`,
      );
      await load(providerKey);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Dataset action failed.",
      );
    }
  }
  async function saveMirror(dataset: Dataset) {
    try {
      const parsed = datasetConfigSchema.parse({
        ...dataset.configuration,
        mirror: draftMirrors[dataset.id] || undefined,
      });
      await api(
        `/metadata/providers/${encodeURIComponent(providerKey)}/datasets/${encodeURIComponent(dataset.id)}/configuration`,
        { method: "PUT", body: JSON.stringify(parsed) },
      );
      await load(providerKey);
      setMessage("Mirror configuration saved.");
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save mirror.",
      );
    }
  }
  return (
    <AdminPage
      title="Datasets & mirrors"
      description="Registered local metadata datasets. Checks and imports run as background tasks; failed versions leave the previous active version in place."
    >
      <div className={styles.stack}>
        <label className={styles.field}>
          Provider
          <select
            value={providerKey}
            onChange={(event) => {
              setProviderKey(event.target.value);
              setData(null);
            }}
          >
            {providers.map((provider) => (
              <option key={provider.key} value={provider.key}>
                {provider.name}
              </option>
            ))}
          </select>
        </label>
        {!data && <p role="status">Loading datasets…</p>}
        {data?.datasets.length === 0 && (
          <p>No dataset adapter is registered for this provider.</p>
        )}
        {data?.datasets.map((dataset) => (
          <section key={dataset.id} className={styles.panel}>
            <h3>{dataset.name}</h3>
            <p className={styles.hint}>
              License: {dataset.license}.{" "}
              <a href={dataset.documentation} target="_blank" rel="noreferrer">
                Documentation
              </a>
            </p>
            <p>
              Active version:{" "}
              {dataset.versions.find(
                (version) => version.id === dataset.activeVersion,
              )?.version ?? "None"}
              . Available: {dataset.available?.version ?? "Unknown"}
              {dataset.updateAvailable ? " (update available)" : ""}.
            </p>
            <p>Last check: {dataset.checkedAt ?? "Never"}</p>
            <p>
              {t("waveB.datasetCapacity", {
                download: dataset.available?.bytes ?? "—",
                free: dataset.capacity?.freeBytes ?? "—",
                total: dataset.capacity?.totalBytes ?? "—",
              })}
            </p>
            <p>
              {t("waveB.lastActivation")}:{" "}
              {dataset.versions.find(
                (version) => version.id === dataset.activeVersion,
              )?.updated_at ?? "—"}
            </p>
            {dataset.available && (
              <p>
                {t("waveB.datasetSource")}:{" "}
                <a
                  href={dataset.available.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {dataset.available.url}
                </a>
              </p>
            )}
            <label className={styles.field}>
              HTTPS mirror directory
              <input
                value={draftMirrors[dataset.id] ?? ""}
                disabled={!canWrite}
                onChange={(event) =>
                  setDraftMirrors({
                    ...draftMirrors,
                    [dataset.id]: event.target.value,
                  })
                }
              />
            </label>
            <div className={styles.actions}>
              {canWrite && (
                <>
                  <button
                    type="button"
                    disabled={
                      (draftMirrors[dataset.id] ?? "") ===
                      (dataset.configuration.mirror ?? "")
                    }
                    onClick={() => void saveMirror(dataset)}
                  >
                    Save mirror
                  </button>
                  <button
                    type="button"
                    onClick={() => void action(dataset.id, "check")}
                  >
                    Check available version
                  </button>
                  <button
                    type="button"
                    disabled={!dataset.available}
                    onClick={() => void action(dataset.id, "import")}
                  >
                    Import available version
                  </button>
                </>
              )}
              <Link to="/admin/jobs">Tasks & jobs</Link>
            </div>
            {dataset.versions.length > 0 && <p>{t("waveB.activationHelp")}</p>}
            <DatasetOperations
              key={JSON.stringify(dataset.configuration)}
              providerKey={providerKey}
              datasetId={dataset.id}
              configuration={dataset.configuration}
              versions={dataset.versions}
              reload={() => load(providerKey)}
            />
          </section>
        ))}
        {message && <p role="status">{message}</p>}
      </div>
    </AdminPage>
  );
}
