import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../../api";
import { usePermission } from "../../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import styles from "../admin-configuration.module.css";
type Subject = {
  subject_type: string;
  subject_id: string;
  module: string;
  state: string;
  attempts: number;
  eligible_at: string | null;
  reason: string | null;
};
export function MetadataEnrichmentSubjects() {
  const { t } = useTranslation("metadata");
  const canWrite = usePermission(PERMISSIONS.METADATA_PROVIDERS_WRITE);
  const [rows, setRows] = useState<Subject[]>([]);
  const [after, setAfter] = useState("");
  const [state, setState] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api<{ data: Subject[] }>(
      `/metadata/enrichment/subjects?limit=25&after=${encodeURIComponent(after)}${state ? `&state=${state}` : ""}`,
    )
      .then(({ data }) => {
        if (active) setRows(data);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [after, state]);
  async function retry(row: Subject) {
    try {
      await api(
        `/metadata/enrichment/subjects/${row.subject_type}/${encodeURIComponent(row.subject_id)}/retry`,
        { method: "POST" },
      );
      setRows((previous) =>
        previous.map((s) =>
          s === row ? { ...s, state: "pending", reason: null } : s,
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : t("saveError"));
    }
  }
  return (
    <section className={styles.panel}>
      <h3>{t("waveB.subjects")}</h3>
      <label className={styles.field}>
        {t("waveB.status")}
        <select
          value={state}
          onChange={(e) => {
            setAfter("");
            setState(e.target.value);
          }}
        >
          <option value="">{t("waveB.allStates")}</option>
          {[
            "pending",
            "failed",
            "processing",
            "completed",
            "disabled",
            "not_required",
          ].map((key) => (
            <option key={key}>{key}</option>
          ))}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      <ul className={styles.list}>
        {rows.map((row) => (
          <li key={`${row.subject_type}:${row.subject_id}`}>
            <p>
              {row.module} · {row.subject_type} · {row.subject_id}
            </p>
            <p>
              {row.state} · {row.attempts} · {row.eligible_at ?? "—"} ·{" "}
              {row.reason ?? "—"}
            </p>
            {canWrite && row.state === "failed" && (
              <button type="button" onClick={() => void retry(row)}>
                {t("waveB.retry")}
              </button>
            )}
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        <button type="button" disabled={!after} onClick={() => setAfter("")}>
          {t("waveB.first")}
        </button>
        <button
          type="button"
          disabled={rows.length < 25}
          onClick={() => {
            const last = rows.at(-1)!;
            setAfter(`${last.subject_type}:${last.subject_id}`);
          }}
        >
          {t("waveB.next")}
        </button>
        <Link to="/admin/jobs">{t("waveB.tasks")}</Link>
      </div>
    </section>
  );
}
