import { useEffect, useState, type FormEvent } from "react";
import { useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import type { LibrarySettings } from "@shared/settings";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../api";
import { usePermission } from "../auth-context";
import { Button, Select } from "../../components/primitives";
import { ChoiceCardGroup, FormSection } from "../../components/ui";
import { LoadingState } from "../../components/states";
import { PersonalMetadataSection } from "./SettingsMetadataPage";
import styles from "./pages.module.css";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsRow,
  SettingsToggleRow,
} from "../../components/settings/SettingsScaffold";

const DEFAULT_SETTINGS: LibrarySettings = {
  physicalMediaManagementEnabled: false,
  defaultMediaAvailability: "accessible-digital",
  libraryLayout: "grid",
  librarySort: "title",
};

export function SettingsLibraryPage() {
  const { t } = useTranslation("settings");
  const { hash } = useLocation();
  const canManagePhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (hash === "#metadata" && loaded) {
      document
        .getElementById("metadata")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [hash, loaded]);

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

  if (!loaded) {
    return (
      <SettingsPageShell>
        <SettingsPageHeader
          title={t("libraryPreferences", {
            defaultValue: "Library Preferences",
          })}
        />
        <LoadingState />
      </SettingsPageShell>
    );
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("libraryPreferences", {
          defaultValue: "Library Preferences",
        })}
        description={t("libraryViewHelp")}
      />
      <form onSubmit={(event) => void save(event)}>
        <FormSection
          title={t("libraryDefaultsHeading", {
            defaultValue: "Default presentation",
          })}
        >
          <ChoiceCardGroup
            label={t("libraryLayout")}
            value={settings.libraryLayout}
            columns={2}
            isDisabled={saving}
            onChange={(layout) =>
              setSettings((current) => ({
                ...current,
                libraryLayout: layout as "grid" | "list",
              }))
            }
            options={[
              {
                value: "grid",
                label: t("libraryLayoutGrid"),
                description: t("libraryLayoutGridHelp", {
                  defaultValue: "Cover-focused visual shelves.",
                }),
              },
              {
                value: "list",
                label: t("libraryLayoutList"),
                description: t("libraryLayoutListHelp", {
                  defaultValue: "Compact rows with metadata columns.",
                }),
              },
            ]}
          />

          <SettingsRow label={t("librarySort")} htmlFor="library-sort">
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
          </SettingsRow>

          <SettingsRow
            label={t("defaultMediaAvailability")}
            htmlFor="default-media-availability"
          >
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
          </SettingsRow>
        </FormSection>

        <FormSection
          title={t("physicalCollectionHeading", {
            defaultValue: "Physical collection",
          })}
          description={
            !canManagePhysical
              ? t("physicalManagementPermissionHelp")
              : undefined
          }
        >
          <SettingsToggleRow
            id="physical-media-management"
            label={t("physicalManagementEnabled")}
            checked={settings.physicalMediaManagementEnabled}
            disabled={saving || !canManagePhysical}
            onChange={(enabled) =>
              setSettings((current) => ({
                ...current,
                physicalMediaManagementEnabled: enabled,
              }))
            }
          />
        </FormSection>

        <div className={styles.settingsActionsRow}>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? t("loading") : t("save")}
          </Button>
        </div>
      </form>
      {error && <SettingsFeedbackBanner message={error} isError />}
      {message && <SettingsFeedbackBanner message={message} />}
      <PersonalMetadataSection />
    </SettingsPageShell>
  );
}
