import { useEffect, useState } from "react";
import type { ConversionSettings } from "@shared/media-processing";
import type { IntakePreset } from "@shared/intake";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { Button, Switch, TextField } from "../../../components/primitives";
import { FormSection, StatusIndicator } from "../../../components/ui";
import { ForbiddenPage } from "../../../components/StatusPage";
import { AdminPage } from "./AdminPage";
import styles from "./admin-configuration.module.css";

interface ProcessingSettingsResponse {
  settings: ConversionSettings;
  epubcheckAvailable: boolean;
  ctc: {
    installed: boolean;
    serverUrl?: string;
    credentialConfigured: boolean;
    localEnabled: boolean;
  };
}

export function AdminConversionSettings() {
  const canRead = usePermission(PERMISSIONS.SYSTEM_SETTINGS_READ);
  const canWrite = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [data, setData] = useState<ProcessingSettingsResponse | null>(null);
  const [presets, setPresets] = useState<IntakePreset[]>([]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!canRead) return;
    let active = true;
    void Promise.all([
      api<{ data: ProcessingSettingsResponse }>("/processing/settings"),
      api<{ data: IntakePreset[] }>("/intake/presets"),
    ])
      .then(([procRes, presetRes]) => {
        if (!active) return;
        setData(procRes.data);
        setPresets(presetRes.data);
      })
      .catch((err) => {
        if (active)
          setMessage(err instanceof Error ? err.message : "Failed to load");
      });
    return () => {
      active = false;
    };
  }, [canRead]);

  if (!canRead) {
    return <ForbiddenPage detail="Settings read permission required." />;
  }

  async function handleSave() {
    if (!data) return;
    setSaving(true);
    setMessage(null);
    try {
      await api("/processing/settings", {
        method: "PUT",
        body: JSON.stringify(data.settings),
      });
      setMessage("Processing settings saved.");
    } catch (err) {
      setMessage(
        err instanceof Error ? err.message : "Failed to save settings",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminPage
      title="Media Processing & Presets"
      description="Configure optional format conversion, Storyteller CTC alignment, managed file destination templates, and intake presets."
    >
      {message && <p role="status">{message}</p>}

      {data && (
        <>
          <FormSection
            title="Conversion & Validation"
            description="Optional EPUB conversion and conformance checks run on demand or when explicitly requested at import."
          >
            <div className={styles.row}>
              <span>EPUBCheck Standalone:</span>
              <StatusIndicator
                role={data.epubcheckAvailable ? "success" : "neutral"}
                label={data.epubcheckAvailable ? "Available" : "Unavailable"}
              />
            </div>
            <Switch
              isSelected={data.settings.epubcheckEnabled}
              isDisabled={!canWrite || !data.epubcheckAvailable}
              onChange={(epubcheckEnabled) =>
                setData({
                  ...data,
                  settings: { ...data.settings, epubcheckEnabled },
                })
              }
            >
              Validate converted EPUBs with EPUBCheck by default
            </Switch>
          </FormSection>

          <FormSection
            title="Storyteller CTC Alignment"
            description="Independent Media Overlay alignment linking a registered Book EPUB with an Audiobook."
          >
            <div className={styles.row}>
              <span>Processor status:</span>
              <StatusIndicator
                role={data.ctc.installed ? "success" : "neutral"}
                label={
                  data.ctc.installed ? "Installed" : "Not installed on host"
                }
              />
            </div>
          </FormSection>

          <FormSection
            title="Default Organization Templates"
            description="Relative path templates used when organizing managed files."
          >
            {(
              Object.entries(
                data.settings.defaultDestinationTemplates,
              ) as Array<
                [
                  keyof ConversionSettings["defaultDestinationTemplates"],
                  string,
                ]
              >
            ).map(([mod, tpl]) => (
              <TextField
                key={mod}
                id={`template-${mod}`}
                label={`${mod.charAt(0).toUpperCase() + mod.slice(1)} template`}
                value={tpl}
                disabled={!canWrite}
                onChange={(e) =>
                  setData({
                    ...data,
                    settings: {
                      ...data.settings,
                      defaultDestinationTemplates: {
                        ...data.settings.defaultDestinationTemplates,
                        [mod]: e.target.value,
                      },
                    },
                  })
                }
              />
            ))}
            {canWrite && (
              <div className={styles.actions}>
                <Button
                  variant="primary"
                  isDisabled={saving}
                  onPress={() => void handleSave()}
                >
                  {saving ? "Saving..." : "Save settings"}
                </Button>
              </div>
            )}
          </FormSection>

          <FormSection
            title="Intake Presets"
            description="Reusable option presets available in Add Media and folder scans."
          >
            <ul className={styles.list}>
              {presets.map((p) => (
                <li key={p.id}>
                  <strong>{p.name}</strong> ({p.builtIn ? "Built-in" : "Custom"}
                  ) —{" "}
                  {p.description ??
                    `${p.options.storageMode}, ${p.options.metadataMode}`}
                </li>
              ))}
            </ul>
          </FormSection>
        </>
      )}
    </AdminPage>
  );
}
