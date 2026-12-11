import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import type { FontFamilyResponse, FontPolicy } from "@shared/fonts";
import styles from "../pages.module.css";

interface FamilyImpact {
  applicationSettingsCount: number;
  readerPrefsCount: number;
  workPrefsCount: number;
  isDefaultApplicationFont: boolean;
}

export function AdminFontsPage() {
  const { t } = useTranslation("fonts");
  const canManage = usePermission(PERMISSIONS.FONTS_MANAGE);
  const [fonts, setFonts] = useState<FontFamilyResponse[] | null>(null);
  const [policy, setPolicy] = useState<FontPolicy | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadFonts = useCallback(async () => {
    try {
      const { data } = await api<{ data: FontFamilyResponse[] }>(
        "/admin/fonts",
      );
      setFonts(data);
    } catch {
      setFonts([]);
    }
  }, []);

  const loadPolicy = useCallback(async () => {
    try {
      const { data } = await api<{ data: FontPolicy }>("/admin/fonts/policy");
      setPolicy(data);
    } catch {
      setPolicy(null);
    }
  }, []);

  useEffect(() => {
    void loadFonts();
    void loadPolicy();
  }, [loadFonts, loadPolicy]);

  async function savePolicy(patch: Partial<FontPolicy>) {
    if (!canManage || !policy) return;
    setSaving(true);
    setMessage(null);
    try {
      const { data } = await api<{ data: FontPolicy }>("/admin/fonts/policy", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setPolicy(data);
      setMessage(t("policySaved"));
    } catch {
      setMessage(t("policySaveError"));
    } finally {
      setSaving(false);
    }
  }

  async function uploadFonts(files: FileList) {
    if (!canManage) return;
    setSaving(true);
    setMessage(null);
    try {
      const form = new FormData();
      for (const file of files) {
        form.append("files", file);
      }
      await api("/fonts/uploads", { method: "POST", body: form });
      setMessage(t("uploadSuccess"));
      await loadFonts();
    } catch {
      setMessage(t("uploadError"));
    } finally {
      setSaving(false);
    }
  }

  async function toggleFont(fontId: string, enable: boolean) {
    if (!canManage) return;
    if (!enable) {
      try {
        const { data: impact } = await api<{ data: FamilyImpact }>(
          `/admin/fonts/families/${fontId}/impact`,
        );
        const total =
          impact.applicationSettingsCount +
          impact.readerPrefsCount +
          impact.workPrefsCount +
          (impact.isDefaultApplicationFont ? 1 : 0);
        if (total > 0) {
          const ok = window.confirm(t("impactWarning", { count: total }));
          if (!ok) return;
        }
      } catch {
        // Proceed without impact if the call fails
      }
    }
    setSaving(true);
    setMessage(null);
    try {
      await api(`/admin/fonts/families/${fontId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: enable ? "active" : "disabled" }),
      });
      setMessage(enable ? t("fontEnabled") : t("fontDisabled"));
      await loadFonts();
    } catch {
      setMessage(t("policySaveError"));
    } finally {
      setSaving(false);
    }
  }

  async function removeFont(fontId: string) {
    if (!canManage) return;
    try {
      const { data: impact } = await api<{ data: FamilyImpact }>(
        `/admin/fonts/families/${fontId}/impact`,
      );
      const total =
        impact.applicationSettingsCount +
        impact.readerPrefsCount +
        impact.workPrefsCount +
        (impact.isDefaultApplicationFont ? 1 : 0);
      const ok = window.confirm(
        total > 0
          ? t("impactWarning", { count: total })
          : t("removeFontConfirm"),
      );
      if (!ok) return;
    } catch {
      if (!window.confirm(t("removeFontConfirm"))) return;
    }
    setSaving(true);
    setMessage(null);
    try {
      await api(`/admin/fonts/families/${fontId}`, { method: "DELETE" });
      setMessage(t("fontRemoved"));
      await loadFonts();
    } catch {
      setMessage(t("policySaveError"));
    } finally {
      setSaving(false);
    }
  }

  if (!canManage) {
    return <p>{t("permissionDenied")}</p>;
  }

  return (
    <div>
      <h2 className={styles.adminPageTitle}>{t("adminTitle")}</h2>
      <p className={styles.adminPageDescription}>{t("adminDescription")}</p>

      {policy && (
        <section className={styles.settingsSection}>
          <h3>{t("policyTitle")}</h3>
          <div className={styles.settingsField}>
            <label>
              <input
                type="checkbox"
                checked={policy.userUploadsEnabled}
                disabled={saving}
                onChange={(e) =>
                  void savePolicy({ userUploadsEnabled: e.target.checked })
                }
              />{" "}
              {t("policyUploadsEnabled")}
            </label>
          </div>
          <div className={styles.settingsField}>
            <label htmlFor="maxFileBytes">{t("policyMaxFileSize")}</label>
            <input
              id="maxFileBytes"
              type="number"
              value={policy.maxFileBytes}
              disabled={saving}
              onChange={(e) =>
                void savePolicy({ maxFileBytes: Number(e.target.value) })
              }
            />
          </div>
          <div className={styles.settingsField}>
            <label htmlFor="defaultAppFont">
              {t("applicationFont")}
            </label>
            <select
              id="defaultAppFont"
              value={policy.defaultApplicationFontFamilyId ?? ""}
              disabled={saving || fonts === null}
              onChange={(e) =>
                void savePolicy({
                  defaultApplicationFontFamilyId: e.target.value || null,
                })
              }
            >
              <option value="">{t("defaultFont")}</option>
              {(fonts ?? []).map((font) => (
                <option key={font.id} value={font.id}>
                  {font.displayLabel}
                </option>
              ))}
            </select>
          </div>
        </section>
      )}

      <section className={styles.settingsSection}>
        <h3>{t("uploadPanel")}</h3>
        <p className={styles.lead}>{t("licensingGuidance")}</p>
        <input
          ref={fileInputRef}
          type="file"
          accept=".woff2,.woff,.ttf,.otf"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void uploadFonts(e.target.files);
            e.target.value = "";
          }}
        />
        <Button
          type="button"
          variant="primary"
          disabled={saving}
          onClick={() => fileInputRef.current?.click()}
        >
          {t("uploadFont")}
        </Button>
        <p className={styles.lead}>{t("acceptedFormats")}</p>
      </section>

      <section className={styles.settingsSection}>
        <h3>{t("title")}</h3>
        {fonts === null ? (
          <p>{t("loading")}</p>
        ) : fonts.length === 0 ? (
          <p>{t("noFonts")}</p>
        ) : (
          <table className={styles.adminTable}>
            <thead>
              <tr>
                <th>{t("title")}</th>
                <th>{t("category")}</th>
                <th>{t("source")}</th>
                <th>{t("status")}</th>
                <th>{t("faces")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {fonts.map((font) => (
                <tr key={font.id}>
                  <td style={{ fontFamily: `"${font.cssFamily}", system-ui` }}>
                    {font.displayLabel}
                  </td>
                  <td>{font.category}</td>
                  <td>
                    {font.source === "built_in" ? t("builtIn") : t("uploaded")}
                  </td>
                  <td>
                    {font.status === "active" ? t("active") : t("disabled")}
                  </td>
                  <td>{font.faces?.length ?? 0}</td>
                  <td>
                    <div style={{ display: "flex", gap: "0.25rem" }}>
                      <Button
                        type="button"
                        disabled={saving}
                        onClick={() =>
                          void toggleFont(font.id, font.status !== "active")
                        }
                      >
                        {font.status === "active" ? t("disable") : t("enable")}
                      </Button>
                      {font.source !== "built_in" && (
                        <Button
                          type="button"
                          disabled={saving}
                          onClick={() => void removeFont(font.id)}
                        >
                          {t("removeFont")}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {message && (
        <p className={styles.settingsMessage} role="status">
          {message}
        </p>
      )}
    </div>
  );
}
