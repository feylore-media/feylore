import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CapabilityDescriptor } from "@shared/ingestion-capabilities";
import type {
  ModuleProcessingPolicy,
  OperationSelections,
  ProcessingModuleId,
} from "@shared/processing-policy";
import { capabilityFormat } from "@shared/media-formats";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { Button } from "../../../components/primitives";
import { useAdminDraftGuard } from "./useAdminDraftGuard";
import styles from "./admin-configuration.module.css";
export function AdminOperationEditor({
  moduleId,
  format,
  stage,
  capabilities,
  profile,
}: {
  moduleId: ProcessingModuleId;
  format: string;
  stage: string;
  capabilities: CapabilityDescriptor[];
  profile?: {
    value: OperationSelections | undefined;
    onChange: (value: OperationSelections) => void;
  };
}) {
  const { t } = useTranslation("admin");
  const write = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [policy, setPolicy] = useState<ModuleProcessingPolicy>(),
    [token, setToken] = useState<string>(),
    [draft, setDraft] = useState<OperationSelections>({}),
    [saved, setSaved] = useState<OperationSelections>({}),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const editingProfile = profile !== undefined;
  const profileValue = profile?.value;
  useEffect(() => {
    let active = true;
    void api<{
      data: {
        moduleId: string;
        policy: ModuleProcessingPolicy;
        token: string;
      }[];
    }>("/processing/policies")
      .then((r) => {
        if (!active) return;
        const current = r.data.find((p) => p.moduleId === moduleId);
        setPolicy(current?.policy);
        setToken(current?.token);
        setSaved(
          editingProfile
            ? (profileValue ?? {})
            : (current?.policy.operationSelections ?? {}),
        );
        setDraft(
          editingProfile
            ? (profileValue ?? {})
            : (current?.policy.operationSelections ?? {}),
        );
      })
      .catch((e) => setMessage(e.message));
    return () => {
      active = false;
    };
  }, [moduleId, stage, format, editingProfile, profileValue]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  useAdminDraftGuard(dirty);
  const matching = capabilities.filter(
    (c) =>
      c.stage === stage &&
      c.modules.includes(moduleId) &&
      c.formats.includes(capabilityFormat(moduleId, format)),
  );
  const operations = [...new Set(matching.map((c) => c.operation))];
  const editable = stage === "extraction" || stage === "conversion";
  function update(
    operation: string,
    patch: Partial<OperationSelections[string]>,
  ) {
    const primary =
      matching.find(
        (c) => c.operation === operation && c.positions.includes("primary"),
      )?.id ?? "";
    setDraft({
      ...draft,
      [operation]: {
        ...(draft[operation] ?? { primary, before: [], after: [] }),
        ...patch,
      },
    });
  }
  if (!policy) return <p role="status">{message || t("waveA.loading")}</p>;
  return (
    <section>
      <h3>{t("waveA.hooks")}</h3>
      {!operations.length && <p>{t("waveA.noOperations")}</p>}
      {operations.map((operation) => {
        const entries = matching.filter((c) => c.operation === operation),
          selection = draft[operation],
          primary = entries.find((c) => c.id === selection?.primary);
        return (
          <fieldset key={operation} disabled={!write || !editable || busy}>
            <legend>
              {operation} /{" "}
              {selection ? t("waveA.explicit") : t("waveA.inherit")}
            </legend>
            {!editable ? (
              <p>{t("waveA.noReplacement")}</p>
            ) : (
              <>
                <label className={styles.field}>
                  {t("waveA.primary")}
                  <select
                    value={selection?.primary ?? ""}
                    onChange={(e) =>
                      update(operation, { primary: e.target.value })
                    }
                  >
                    <option value="" disabled>
                      {t("waveA.inherit")}
                    </option>
                    {entries
                      .filter((c) => c.positions.includes("primary"))
                      .map((c) => (
                        <option key={c.id} value={c.id} disabled={!c.available}>
                          {c.id} / {c.implementationVersion}
                          {!c.available
                            ? " / " +
                              (c.unavailableReason ?? t("waveA.unavailable"))
                            : ""}
                        </option>
                      ))}
                  </select>
                </label>
                {(["before", "after"] as const).map((position) => {
                  const hooks = selection?.[position] ?? [],
                    compatible = entries.filter((c) =>
                      c.positions.includes(position),
                    );
                  return (
                    <div key={position}>
                      <h4>{t("waveA." + position)}</h4>
                      {!compatible.length && <p>{t("waveA.noHooks")}</p>}
                      <ol>
                        {hooks.map((hook, index) => (
                          <li key={hook}>
                            {hook}
                            <Button
                              aria-label={t("waveA.up") + " " + hook}
                              disabled={index === 0}
                              onClick={() => {
                                const next = [...hooks];
                                [next[index - 1], next[index]] = [
                                  next[index]!,
                                  next[index - 1]!,
                                ];
                                update(operation, { [position]: next });
                              }}
                            >
                              {t("waveA.up")}
                            </Button>
                            <Button
                              aria-label={t("waveA.down") + " " + hook}
                              disabled={index === hooks.length - 1}
                              onClick={() => {
                                const next = [...hooks];
                                [next[index + 1], next[index]] = [
                                  next[index]!,
                                  next[index + 1]!,
                                ];
                                update(operation, { [position]: next });
                              }}
                            >
                              {t("waveA.down")}
                            </Button>
                            <Button
                              onClick={() =>
                                update(operation, {
                                  [position]: hooks.filter((id) => id !== hook),
                                })
                              }
                            >
                              {t("waveA.removeHook")}
                            </Button>
                          </li>
                        ))}
                      </ol>
                      {!!compatible.length && (
                        <label>
                          {t("waveA.addHook")}
                          <select
                            value=""
                            onChange={(e) =>
                              update(operation, {
                                [position]: [...hooks, e.target.value],
                              })
                            }
                          >
                            <option value="" disabled>
                              {t("waveA.addHook")}
                            </option>
                            {compatible
                              .filter(
                                (c) => c.available && !hooks.includes(c.id),
                              )
                              .map((c) => (
                                <option key={c.id}>{c.id}</option>
                              ))}
                          </select>
                        </label>
                      )}
                    </div>
                  );
                })}
                {primary && Object.keys(primary.configuration).length > 0 && (
                  <SchemaFields
                    descriptor={primary}
                    value={
                      (selection?.configuration?.[primary.id] ??
                        primary.configuration) as Record<string, unknown>
                    }
                    onChange={(value) =>
                      update(operation, {
                        configuration: {
                          ...selection?.configuration,
                          [primary.id]: value,
                        },
                      })
                    }
                  />
                )}
                <Button
                  disabled={!selection}
                  onClick={() => {
                    const next = { ...draft };
                    delete next[operation];
                    setDraft(next);
                  }}
                >
                  {t("waveA.reset")}
                </Button>
              </>
            )}
          </fieldset>
        );
      })}
      <div className={styles.actions}>
        <Button
          disabled={!write || !dirty || busy}
          onClick={() => {
            if (profile) {
              profile.onChange(draft);
              setSaved(draft);
              return;
            }
            setBusy(true);
            void api<{ data: ModuleProcessingPolicy; token: string }>(
              `/processing/policies/${moduleId}`,
              {
                method: "PATCH",
                body: JSON.stringify({
                  operationSelections: draft,
                  expectedToken: token,
                }),
              },
            )
              .then((r) => {
                setPolicy(r.data);
                setToken(r.token);
                setSaved(r.data.operationSelections ?? {});
                setDraft(r.data.operationSelections ?? {});
                setMessage(t("waveA.saved"));
              })
              .catch((e) => setMessage(e.message))
              .finally(() => setBusy(false));
          }}
        >
          {t(profile ? "waveA.applyToProfile" : "waveA.save")}
        </Button>
        <Button disabled={!dirty || busy} onClick={() => setDraft(saved)}>
          {t("waveA.cancel")}
        </Button>
      </div>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
type FieldSchema = {
  type?: string;
  enum?: unknown[];
  title?: string;
  description?: string;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  default?: unknown;
  readOnly?: boolean;
};
function SchemaFields({
  descriptor,
  value,
  onChange,
}: {
  descriptor: CapabilityDescriptor;
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation("admin");
  const properties = (descriptor.configurationSchema?.properties ??
    {}) as Record<string, FieldSchema>;
  const keys = [
    ...new Set([...Object.keys(properties), ...Object.keys(value)]),
  ];
  return (
    <fieldset>
      <legend>{t("waveA.configuration")}</legend>
      {keys.map((key) => {
        const field = properties[key] ?? {},
          current = value[key] ?? field.default,
          label = field.title ?? key;
        if (field.enum)
          return (
            <label key={key} className={styles.field}>
              {label}
              <select
                disabled={field.readOnly}
                value={String(current ?? "")}
                onChange={(e) =>
                  onChange({
                    ...value,
                    [key]: field.enum!.find(
                      (v) => String(v) === e.target.value,
                    ),
                  })
                }
              >
                {field.enum.map((v) => (
                  <option key={String(v)} value={String(v)}>
                    {String(v)}
                  </option>
                ))}
              </select>
            </label>
          );
        if (field.type === "boolean" || typeof current === "boolean")
          return (
            <label key={key}>
              <input
                disabled={field.readOnly}
                type="checkbox"
                checked={current === true}
                onChange={(e) =>
                  onChange({ ...value, [key]: e.target.checked })
                }
              />
              {label}
            </label>
          );
        const numeric =
          field.type === "number" ||
          field.type === "integer" ||
          typeof current === "number";
        if (numeric || field.type === "string" || typeof current === "string")
          return (
            <label key={key} className={styles.field}>
              {label}
              <input
                disabled={field.readOnly}
                type={numeric ? "number" : "text"}
                min={field.minimum}
                max={field.maximum}
                step={field.type === "integer" ? 1 : "any"}
                pattern={field.pattern}
                value={String(current ?? "")}
                onChange={(e) =>
                  onChange({
                    ...value,
                    [key]: numeric ? Number(e.target.value) : e.target.value,
                  })
                }
              />
              {field.description && (
                <span className={styles.hint}>{field.description}</span>
              )}
            </label>
          );
        return (
          <p key={key}>
            {label}: {t("waveA.noReplacement")}
          </p>
        );
      })}
      <span className={styles.hint}>
        {descriptor.id} / {descriptor.configurationVersion ?? 1}
      </span>
    </fieldset>
  );
}
