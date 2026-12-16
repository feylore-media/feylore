import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { EditionFormatPreference } from "@shared/metadata-edition-preference";
import { EDITION_FORMAT_PREFERENCES } from "@shared/metadata-edition-preference";
import { PERMISSIONS } from "@shared/permissions";
import { api, formatApiError } from "../api";
import { usePermission } from "../auth-context";
import styles from "./pages.module.css";
import { FormField, FormSection } from "../../components/ui";
import { Select } from "../../components/primitives";
import {
  SettingsFeedbackBanner,
  SettingsInheritanceRow,
  SettingsPageHeader,
  SettingsPageShell,
} from "../../components/settings/SettingsScaffold";

type MetadataSettingsResponse = {
  editionFormatPreference: EditionFormatPreference | null;
};

export function SettingsMetadataPage() {
  const { t } = useTranslation("settings");
  const canConfigureMetadata = usePermission(
    PERMISSIONS.METADATA_PROVIDERS_READ,
  );
  const [preference, setPreference] = useState<EditionFormatPreference | "">(
    "",
  );
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    void api<{ data: MetadataSettingsResponse }>("/settings/metadata")
      .then((response) => {
        setPreference(response.data.editionFormatPreference ?? "");
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);

  async function savePreference(next: EditionFormatPreference | "") {
    const previous = preference;
    setPreference(next);
    setMessage(null);
    try {
      await api("/settings/metadata", {
        method: "PATCH",
        body: JSON.stringify({
          editionFormatPreference: next === "" ? null : next,
        }),
      });
      setMessage({
        text: t("metadataSaved", { defaultValue: "Metadata settings saved." }),
        isError: false,
      });
    } catch (err) {
      setPreference(previous);
      setMessage({
        text: formatApiError(
          err,
          t("metadataSaveError", {
            defaultValue: "Could not save metadata settings.",
          }),
        ),
        isError: true,
      });
    }
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("metadata")}
        description={`${t("metadataEditionPreferenceHelp")} ${t(
          "metadataPersonalScopeNote",
          {
            defaultValue:
              "This preference applies only to your account and does not change instance metadata providers or matching policies.",
          },
        )}`}
        actions={
          canConfigureMetadata ? (
            <Link to="/admin/metadata/general">
              {t("manageInstanceMetadataLink", {
                defaultValue: "Configure instance metadata in Administration",
              })}
            </Link>
          ) : undefined
        }
      />
      <FormSection title={t("editionFormatPreference")}>
        <SettingsInheritanceRow
          isOverridden={preference !== ""}
          disabled={!loaded}
          onReset={() => void savePreference("")}
        />
        <form className={styles.form}>
          <FormField
            label={t("editionFormatPreference")}
            htmlFor="edition-format-preference"
          >
            <Select
              id="edition-format-preference"
              disabled={!loaded}
              value={preference}
              onChange={(e) =>
                void savePreference(
                  e.target.value as EditionFormatPreference | "",
                )
              }
            >
              <option value="">
                {t("editionFormatPreferenceDomainDefault")}
              </option>
              {EDITION_FORMAT_PREFERENCES.map((value) => (
                <option key={value} value={value}>
                  {t(`editionFormatPreference_${value}`)}
                </option>
              ))}
            </Select>
          </FormField>
        </form>
      </FormSection>
      {message && (
        <SettingsFeedbackBanner
          message={message.text}
          isError={message.isError}
        />
      )}
    </SettingsPageShell>
  );
}
