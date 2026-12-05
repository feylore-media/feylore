import { useEffect, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { LibrarySettings } from "@shared/settings";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../api";
import { usePermission } from "../auth-context";
import { Button, Select } from "../../components/primitives";
import styles from "./pages.module.css";

const DEFAULT_SETTINGS: LibrarySettings = {
  physicalMediaManagementEnabled: false,
  defaultMediaAvailability: "accessible-digital",
  libraryLayout: "grid",
  librarySort: "title",
};

export function SettingsLibraryPage() {
  const { t } = useTranslation("settings");
  const canManagePhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api<{ data: LibrarySettings }>("/settings/library")
      .then(({ data }) => {
        if (active) setSettings(data);
      })
      .catch((cause: Error) => {
        if (active) setError(cause.message || t("librarySettingsLoadError"));
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [t]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const { data } = await api<{ data: LibrarySettings }>(
        "/settings/library",
        {
          method: "PATCH",
          body: JSON.stringify(settings),
        },
      );
      setSettings(data);
      setMessage(t("librarySettingsSaved"));
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("librarySettingsSaveError"),
      );
    } finally {
      setSaving(false);
    }
  }

  if (!loaded) return <p>{t("loading")}</p>;

  return (
    <div>
      <h2>{t("libraryView")}</h2>
      <p className={styles.lead}>{t("libraryViewHelp")}</p>
      <form className={styles.form} onSubmit={(event) => void save(event)}>
        <div className={styles.formField}>
          <label htmlFor="library-layout">{t("libraryLayout")}</label>
          <Select
            id="library-layout"
            value={settings.libraryLayout}
            disabled={saving}
            onChange={(event) =>
              setSettings((current) => ({
                ...current,
                libraryLayout: event.target.value as "grid" | "list",
              }))
            }
          >
            <option value="grid">{t("libraryLayoutGrid")}</option>
            <option value="list">{t("libraryLayoutList")}</option>
          </Select>
        </div>

        <div className={styles.formField}>
          <label htmlFor="library-sort">{t("librarySort")}</label>
          <Select
            id="library-sort"
            value={settings.librarySort}
            disabled={saving}
            onChange={(event) =>
              setSettings((current) => ({
                ...current,
                librarySort: event.target
                  .value as LibrarySettings["librarySort"],
              }))
            }
          >
            <option value="title">{t("librarySortTitle")}</option>
            <option value="addedAt">{t("librarySortAdded")}</option>
            <option value="updatedAt">{t("librarySortUpdated")}</option>
          </Select>
        </div>

        <div className={styles.formField}>
          <label>
            <input
              type="checkbox"
              checked={settings.physicalMediaManagementEnabled}
              disabled={saving || !canManagePhysical}
              onChange={(event) =>
                setSettings((current) => ({
                  ...current,
                  physicalMediaManagementEnabled: event.target.checked,
                }))
              }
            />{" "}
            {t("physicalManagementEnabled")}
          </label>
        </div>
        {!canManagePhysical && (
          <p className={styles.lead}>{t("physicalManagementPermissionHelp")}</p>
        )}

        <div className={styles.formField}>
          <label htmlFor="default-media-availability">
            {t("defaultMediaAvailability")}
          </label>
          <Select
            id="default-media-availability"
            value={settings.defaultMediaAvailability}
            disabled={saving}
            onChange={(event) =>
              setSettings((current) => ({
                ...current,
                defaultMediaAvailability: event.target
                  .value as LibrarySettings["defaultMediaAvailability"],
              }))
            }
          >
            <option value="accessible-digital">
              {t("availabilityAccessibleDigital")}
            </option>
            <option value="accessible-digital-and-physical">
              {t("availabilityDigitalAndPhysical")}
            </option>
            <option value="physical-only">
              {t("availabilityPhysicalOnly")}
            </option>
            <option value="all">{t("availabilityAllKnown")}</option>
          </Select>
        </div>

        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? t("loading") : t("save")}
        </Button>
      </form>
      {error && (
        <p className={styles.settingsMessage} role="alert">
          {error}
        </p>
      )}
      {message && (
        <p className={styles.settingsMessage} role="status">
          {message}
        </p>
      )}
    </div>
  );
}
