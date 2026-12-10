import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../../api";
import styles from "../admin-configuration.module.css";
import { usePermission } from "../../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { MetadataRetrievalPolicy } from "@shared/metadata-datasets";
export type InfrastructureStatus = {
  state: {
    window_requests: number;
    day_requests: number;
    failures: number;
    next_request_at: string | null;
    retry_at: string | null;
    circuit_until: string | null;
  } | null;
  usage: {
    cache: {
      state: string;
      entries: number;
      bytes: string;
      oldest: string | null;
      newest: string | null;
      fresh: number;
    }[];
    requests: { state: string; priority: string; count: number }[];
    hitRate: null;
    lastFailure?: {
      at: string;
      reason: string;
      requiresConfiguration?: boolean;
    } | null;
  };
};
export function ProviderStatus({ data }: { data: InfrastructureStatus }) {
  const { t } = useTranslation("metadata");
  return (
    <div className={styles.stack}>
      <dl>
        {Object.entries(data.state ?? {}).map(([key, value]) => (
          <div key={key}>
            <dt>{t(`waveB.${key}`)}</dt>
            <dd>{String(value ?? "—")}</dd>
          </div>
        ))}
      </dl>
      <p>{t("waveB.cacheSemantics")}</p>
      {data.usage.lastFailure?.requiresConfiguration && (
        <p role="status">{t("authenticationPaused")}</p>
      )}
      <p>
        {t("waveB.lastFailure")}:{" "}
        {data.usage.lastFailure
          ? `${data.usage.lastFailure.at} · ${data.usage.lastFailure.reason}`
          : "—"}
      </p>
      <ul>
        {data.usage.cache.map((row) => (
          <li key={row.state}>
            {row.state}: {t("waveB.cacheUsage", { ...row })}
          </li>
        ))}
      </ul>
      <ul>
        {data.usage.requests.map((row) => (
          <li key={`${row.state}:${row.priority}`}>
            {row.state} · {row.priority} · {row.count}
          </li>
        ))}
      </ul>
      <p>{t("waveB.unmeasured")}</p>
    </div>
  );
}
export function ProviderOperationalDetails({
  providerKey,
}: {
  providerKey: string;
}) {
  const { t } = useTranslation("metadata");
  const canWrite = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const [retrievalPolicy, setRetrievalPolicy] =
    useState<MetadataRetrievalPolicy | null>(null);
  const [draft, setDraft] = useState<MetadataRetrievalPolicy | null>(null);
  const [data, setData] = useState<InfrastructureStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api<{ data: InfrastructureStatus }>(
      `/metadata/providers/${encodeURIComponent(providerKey)}/infrastructure`,
    )
      .then(({ data }) => {
        if (active) setData(data);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [providerKey]);
  useEffect(() => {
    let active = true;
    void api<{ data: { retrievalPolicy: MetadataRetrievalPolicy } }>(
      `/metadata/providers/${encodeURIComponent(providerKey)}/datasets`,
    )
      .then(({ data }) => {
        if (active) {
          setRetrievalPolicy(data.retrievalPolicy);
          setDraft(data.retrievalPolicy);
        }
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [providerKey]);
  async function save() {
    try {
      await api(`/metadata/providers/${encodeURIComponent(providerKey)}`, {
        method: "PATCH",
        body: JSON.stringify({ retrievalPolicy: draft }),
      });
      setRetrievalPolicy(draft);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("saveError"));
    }
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {draft && (
        <label className={styles.field}>
          {t("waveB.providerAcquisition")}
          <select
            value={draft}
            disabled={!canWrite}
            onChange={(e) =>
              setDraft(e.target.value as MetadataRetrievalPolicy)
            }
          >
            {[
              "embedded-only",
              "local-only",
              "local-cache",
              "local-cache-remote",
            ].map((key) => (
              <option key={key}>{key}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={!canWrite || draft === retrievalPolicy}
            onClick={() => void save()}
          >
            {t("save")}
          </button>
        </label>
      )}
      {data && <ProviderStatus data={data} />}
    </>
  );
}
