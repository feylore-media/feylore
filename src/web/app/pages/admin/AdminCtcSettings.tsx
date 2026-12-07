import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ctcPolicySchema, type CtcPolicy } from "@shared/storyteller-ctc";
import { api } from "../../api";
import styles from "./admin-configuration.module.css";

export function AdminCtcSettings({
  value,
  onChange,
  disabled,
}: {
  value?: CtcPolicy;
  onChange: (next: CtcPolicy) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation("admin");
  const [probe, setProbe] = useState("");
  const [installation, setInstallation] = useState<{
    installed: boolean;
    serverUrl?: string;
    credentialConfigured: boolean;
    uploadAuthorized: boolean;
    localEnabled: boolean;
  }>();
  useEffect(() => {
    void api<{ data: NonNullable<typeof installation> }>(
      "/processing/ctc/status",
    )
      .then((result) => setInstallation(result.data))
      .catch(() => setProbe("unavailable"));
  }, []);
  const policy = value ?? ctcPolicySchema.parse({});
  function select(
    key:
      | "mode"
      | "model"
      | "precision"
      | "device"
      | "granularity"
      | "companion"
      | "failure",
    options: string[],
  ) {
    return (
      <label className={styles.field}>
        {t("ctc." + key)}
        <select
          value={policy[key]}
          onChange={(event) =>
            onChange({ ...policy, [key]: event.target.value })
          }
        >
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <fieldset disabled={disabled} className={styles.grid}>
      <legend>{t("ctc.title")}</legend>
      {installation && (
        <p role="status">
          {t(installation.installed ? "ctc.installed" : "ctc.uninstalled")}
        </p>
      )}
      {installation?.serverUrl && (
        <p>
          {t("ctc.endpoint")} {installation.serverUrl}
        </p>
      )}
      {select("mode", ["disabled", "remote", "local", "precomputed"])}
      {select("model", ["quartznet15x5", "mms"])}
      <label className={styles.field}>
        {t("ctc.language")}
        <input
          value={policy.language}
          onChange={(event) =>
            onChange({ ...policy, language: event.target.value })
          }
        />
      </label>
      {select("granularity", ["sentence", "word"])}
      {select("precision", ["fp32", "fp16"])}
      {policy.mode === "local" && (
        <>
          {select("device", ["cpu", "cuda", "webgpu"])}
          {(["batchSize", "decodingConcurrency"] as const).map((key) => (
            <label key={key} className={styles.field}>
              {t("ctc." + key)}
              <input
                type="number"
                min={1}
                max={key === "batchSize" ? 32 : 8}
                value={policy[key]}
                onChange={(event) =>
                  onChange({ ...policy, [key]: Number(event.target.value) })
                }
              />
            </label>
          ))}
        </>
      )}
      {select("companion", ["manual", "confirmed"])}
      {policy.companion === "confirmed" &&
        (["bookId", "audiobookRepresentationId"] as const).map((key) => (
          <label className={styles.field} key={key}>
            {t("ctc." + key)}
            <input
              value={policy.confirmedPair?.[key] ?? ""}
              onChange={(event) =>
                onChange({
                  ...policy,
                  confirmedPair: {
                    bookId: "",
                    audiobookRepresentationId: "",
                    ...policy.confirmedPair,
                    [key]: event.target.value,
                  },
                })
              }
            />
          </label>
        ))}
      {select("failure", ["defer", "review", "skip"])}
      {(["automatic", "retainEmissions"] as const).map((key) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={policy[key]}
            onChange={(event) =>
              onChange({ ...policy, [key]: event.target.checked })
            }
          />
          {t("ctc." + key)}
        </label>
      ))}
      {(policy.mode === "remote" || policy.mode === "local") && (
        <button
          type="button"
          onClick={async () => {
            setProbe("testing");
            try {
              const result = await api<{ data: { outcome: string } }>(
                "/processing/ctc/test",
                {
                  method: "POST",
                  body: JSON.stringify(policy),
                },
              );
              setProbe(
                result.data.outcome === "missing-model"
                  ? "missingModel"
                  : result.data.outcome === "available"
                    ? "available"
                    : "unavailable",
              );
            } catch {
              setProbe("unavailable");
            }
          }}
        >
          {t("ctc.test")}
        </button>
      )}
      {probe && <p role="status">{t("ctc." + probe)}</p>}
    </fieldset>
  );
}
