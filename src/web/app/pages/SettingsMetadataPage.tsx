import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { EditionFormatPreference } from "@shared/metadata-edition-preference";
import { EDITION_FORMAT_PREFERENCES } from "@shared/metadata-edition-preference";
import { PERMISSIONS } from "@shared/permissions";
import { api, formatApiError } from "../api";
import { usePermission } from "../auth-context";
import styles from "./pages.module.css";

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
    <div>
      <h2>{t("metadata")}</h2>
      <p className={styles.lead}>
        {t("metadataEditionPreferenceHelp")}{" "}
        {t("metadataPersonalScopeNote", {
          defaultValue:
            "This preference applies only to your account and does not change instance metadata providers or matching policies.",
        })}
      </p>
      {canConfigureMetadata && (
        <p className={styles.lead}>
          <Link to="/admin/metadata/general">
            {t("manageInstanceMetadataLink", {
              defaultValue: "Configure instance metadata providers in Administration",
            })}
          </Link>
        </p>
      )}
      <form className={styles.form}>
        <div className={styles.settingsField}>
          <label htmlFor="edition-format-preference">
            {t("editionFormatPreference")}
          </label>
          <select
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
          </select>
        </div>
      </form>
      {message && (
        <p
          className={styles.settingsMessage}
          role={message.isError ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
