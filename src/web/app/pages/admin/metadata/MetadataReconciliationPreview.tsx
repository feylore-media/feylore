import { useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../../api";
import styles from "../admin-configuration.module.css";
import { usePermission } from "../../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { MediaModuleId } from "@shared/media-modules";
import { ComparisonView, Disclosure } from "../../../../components/ui";

type Preview = {
  values: Record<string, unknown>;
  selectedValues: Record<string, unknown>;
  outcomes?: unknown;
  evidence: Record<
    string,
    {
      strategy: string;
      sources: string[];
      score: number;
      alternatives: number;
      tie?: boolean;
      tieResolution?: string;
    }
  >;
  candidates: Record<
    string,
    {
      source: string;
      upstream: string;
      raw: unknown;
      normalized: string;
      status: string;
      weight: number;
    }[]
  >;
  preview: { existing: Record<string, unknown>; protectedFields: string[] };
  matchingRules: {
    updatePolicy?: string;
    fieldUpdatePolicies?: Record<string, string>;
    preserveArtwork?: boolean;
  };
  raw: Record<string, unknown>;
};
const display = (value: unknown) =>
  value === undefined ? "—" : JSON.stringify(value);
export function MetadataReconciliationPreview({
  moduleId,
}: {
  moduleId: MediaModuleId;
}) {
  const { t } = useTranslation("metadata");
  const canCompare = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const subjectType =
    moduleId === "audiobooks"
      ? "audiobook"
      : moduleId === "music"
        ? "album"
        : moduleId === "video"
          ? "movie"
          : "book";
  const [bookRef, setBookRef] = useState("");
  const [manifestationId, setManifestationId] = useState("");
  const [data, setData] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function preview(remoteComparison = false) {
    setBusy(true);
    setError("");
    setData(null);
    try {
      setData(
        (
          await api<{ data: Preview }>("/metadata/reconciliation/preview", {
            method: "POST",
            body: JSON.stringify({
              subjectRef: bookRef,
              subjectType,
              remoteComparison,
              ...(manifestationId ? { manifestationId } : {}),
            }),
          })
        ).data,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : t("saveError"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.stack}>
      <h3>{t("waveB.preview")}</h3>
      <p>{t("waveB.previewHelp")}</p>
      <label className={styles.field}>
        {t("waveB.subjectRef", { type: subjectType })}
        <input
          value={bookRef}
          onChange={(e) => {
            setBookRef(e.target.value);
            setData(null);
          }}
        />
      </label>
      <label className={styles.field}>
        {t("waveB.editionId")}
        <input
          value={manifestationId}
          onChange={(e) => {
            setManifestationId(e.target.value);
            setData(null);
          }}
        />
      </label>
      <button
        type="button"
        disabled={busy || !bookRef.trim()}
        onClick={() => void preview()}
      >
        {t("waveB.preview")}
      </button>
      <p>{t("waveB.comparisonHelp")}</p>
      <button
        type="button"
        disabled={!canCompare || busy || !bookRef.trim()}
        onClick={() => void preview(true)}
      >
        {t("waveB.remoteComparison")}
      </button>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <p>{t("waveB.tieHelp")}</p>
          {[
            ...new Set([
              ...Object.keys(data.candidates),
              ...data.preview.protectedFields,
            ]),
          ].map((field) => {
            const protectedField = data.preview.protectedFields.includes(field);
            const evidence = data.evidence[field];
            const existingValue = display(data.preview.existing?.[field]);
            const selectedValue = display(data.selectedValues[field]);
            const finalValue = display(
              Object.hasOwn(data.values, field)
                ? data.values[field]
                : data.preview.existing?.[field],
            );
            return (
              <Disclosure
                key={field}
                title={`${field}${protectedField ? ` · ${t("waveB.protected")}` : ""}`}
              >
                <ComparisonView
                  leftTitle={t("waveB.existing")}
                  rightTitle={t("waveB.selectedValue")}
                  left={<p>{existingValue}</p>}
                  right={<p>{selectedValue}</p>}
                  differences={
                    existingValue === selectedValue
                      ? undefined
                      : [
                          {
                            label: field,
                            left: existingValue,
                            right: selectedValue,
                          },
                        ]
                  }
                />
                <dl>
                  <dt>{t("waveB.updatePolicy")}</dt>
                  <dd>
                    {data.matchingRules.fieldUpdatePolicies?.[field] ??
                      data.matchingRules.updatePolicy ??
                      "replace"}
                  </dd>
                  <dt>{t("waveB.selected")}</dt>
                  <dd>
                    {evidence
                      ? `${evidence.sources.join(", ")} · ${evidence.strategy} · ${evidence.score} · ${evidence.alternatives} alternatives`
                      : "—"}
                  </dd>
                  <dt>{t("waveB.tieResolution")}</dt>
                  <dd>{evidence?.tieResolution ?? "—"}</dd>
                  {(field === "cover" || field === "photo") && (
                    <>
                      <dt>{t("waveB.preserveArtwork")}</dt>
                      <dd>
                        {String(data.matchingRules.preserveArtwork ?? false)}
                      </dd>
                    </>
                  )}
                  <dt>{t("waveB.final")}</dt>
                  <dd>{finalValue}</dd>
                </dl>
                <div className={styles.tableWrap}>
                  <table>
                    <thead>
                      <tr>
                        {[
                          "source",
                          "upstream",
                          "raw",
                          "normalized",
                          "status",
                          "weight",
                        ].map((key) => (
                          <th key={key}>{t(`waveB.${key}`)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.candidates[field]?.map((c) => (
                        <tr key={c.source}>
                          <td>{c.source}</td>
                          <td>{c.upstream}</td>
                          <td>{display(c.raw)}</td>
                          <td>{c.normalized}</td>
                          <td>{c.status}</td>
                          <td>{c.weight}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Disclosure>
            );
          })}
          <Disclosure title={t("waveB.rawEvidence")}>
            <pre className={styles.code}>
              {JSON.stringify(data.raw, null, 2)}
            </pre>
          </Disclosure>
          {data.outcomes && (
            <pre className={styles.code}>
              {JSON.stringify(data.outcomes, null, 2)}
            </pre>
          )}
        </>
      )}
    </section>
  );
}
