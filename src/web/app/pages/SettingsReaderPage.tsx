import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ReaderSettings } from "@shared/settings";
import { api, formatApiError } from "../api";
import { useAuth } from "../auth-context";
import { Button, Select } from "../../components/primitives";
import { FormField, FormSection } from "../../components/ui";
import { FontPicker } from "../../fonts/FontPicker";
import type { FontSelection } from "../../fonts/types";
import settingsUiStyles from "../../components/settings/settings.module.css";
import styles from "./pages.module.css";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsToggleRow,
} from "../../components/settings/SettingsScaffold";
import {
  loadTypographyPreferences,
  saveTypographyPreferences,
  syncTypographyFromServer,
  saveTypographyToServerNow,
  DEFAULT_TYPOGRAPHY,
} from "../../reader/preferences/readerPreferences";
import type { TypographyPreferences } from "../../reader/adapter/types";

export function SettingsReaderPage() {
  const { t } = useTranslation("settings");
  const { user } = useAuth();
  const [typography, setTypography] = useState<TypographyPreferences>(() =>
    loadTypographyPreferences(user?.id),
  );
  const [progressSyncEnabled, setProgressSyncEnabled] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      api<{ data: ReaderSettings }>("/settings/reader").catch(() => null),
      syncTypographyFromServer(user?.id).catch(() =>
        loadTypographyPreferences(user?.id),
      ),
    ]).then(([readerRes, syncedTypography]) => {
      if (!active) return;
      if (readerRes) {
        setProgressSyncEnabled(readerRes.data.progressSyncEnabled);
      }
      setTypography(syncedTypography);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, [user?.id]);

  async function saveProgressSync(enabled: boolean) {
    const previous = progressSyncEnabled;
    setProgressSyncEnabled(enabled);
    setFeedback(null);
    try {
      await api("/settings/reader", {
        method: "PATCH",
        body: JSON.stringify({ progressSyncEnabled: enabled }),
      });
      setFeedback({
        text: t("readerSettingsSaved", {
          defaultValue: "Reader preferences saved.",
        }),
        isError: false,
      });
    } catch (err) {
      setProgressSyncEnabled(previous);
      setFeedback({
        text: formatApiError(
          err,
          t("readerSettingsSaveError", {
            defaultValue: "Could not save reader preferences.",
          }),
        ),
        isError: true,
      });
    }
  }

  async function saveTypography(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    saveTypographyPreferences(typography, user?.id);
    try {
      const synced = await saveTypographyToServerNow(typography, user?.id);
      setTypography(synced);
      setFeedback({
        text: t("readerSettingsSaved", {
          defaultValue: "Reader preferences saved and synced to your account.",
        }),
        isError: false,
      });
    } catch (err) {
      setFeedback({
        text: formatApiError(
          err,
          t("readerSettingsSaveError", {
            defaultValue: "Could not sync reader preferences to server.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("reader")}
        description={t("readerTypographySyncedHelp", {
          defaultValue:
            "Reader typography preferences sync across your signed-in devices and stay independent from your application font.",
        })}
      />
      {loaded && (
        <FormSection
          title={t("progressSyncHeading", { defaultValue: "Progress sync" })}
        >
          <SettingsToggleRow
            id="reader-progress-sync"
            label={t("progressSync")}
            checked={progressSyncEnabled}
            disabled={saving}
            onChange={(checked) => void saveProgressSync(checked)}
          />
        </FormSection>
      )}
      <FormSection
        title={t("readerTypographyHeading", {
          defaultValue: "Typography & page style",
        })}
      >
        <form onSubmit={(e) => void saveTypography(e)}>
          <FormField label={t("fontFamily")} htmlFor="readerFontMode">
            <Select
              id="readerFontMode"
              value={typography.fontMode ?? "default"}
              disabled={saving}
              onChange={(e) => {
                const mode = e.target
                  .value as TypographyPreferences["fontMode"];
                if (mode === "publisher") {
                  setTypography((p) => ({
                    ...p,
                    fontMode: "publisher",
                    fontFamily: undefined,
                    fontFamilyId: null,
                  }));
                } else if (mode === "default") {
                  setTypography((p) => ({
                    ...p,
                    fontMode: "default",
                    fontFamily: DEFAULT_TYPOGRAPHY.fontFamily,
                    fontFamilyId: null,
                  }));
                } else {
                  setTypography((p) => ({ ...p, fontMode: "family" }));
                }
              }}
            >
              <option value="default">
                {t("readerDefault", { defaultValue: "Application default" })}
              </option>
              <option value="publisher">
                {t("publisherDefault", { defaultValue: "Publisher default" })}
              </option>
              <option value="family">
                {t("chooseFont", { defaultValue: "Choose font…" })}
              </option>
            </Select>
          </FormField>
          {typography.fontMode === "family" && (
            <FormField
              label={t("fonts:applicationFont", { defaultValue: "Font" })}
              htmlFor="readerFont"
            >
              <FontPicker
                id="readerFont"
                value={typography.fontFamilyId ?? null}
                disabled={saving}
                onChange={(sel: FontSelection) => {
                  setTypography((p) => ({
                    ...p,
                    fontFamilyId: sel.familyId,
                    fontFamily: sel.cssFamily
                      ? `"${sel.cssFamily}", Georgia, serif`
                      : DEFAULT_TYPOGRAPHY.fontFamily,
                  }));
                }}
              />
            </FormField>
          )}
          <FormField
            label={`${t("fontSize")}: ${typography.fontSize ?? DEFAULT_TYPOGRAPHY.fontSize}%`}
            htmlFor="readerFontSize"
          >
            <input
              id="readerFontSize"
              type="range"
              min={80}
              max={200}
              step={5}
              disabled={saving}
              value={typography.fontSize ?? DEFAULT_TYPOGRAPHY.fontSize}
              onChange={(e) =>
                setTypography((p) => ({
                  ...p,
                  fontSize: Number(e.target.value),
                }))
              }
            />
          </FormField>
          <FormField
            label={`${t("lineHeight", { defaultValue: "Line height" })}: ${(
              typography.lineHeight ?? DEFAULT_TYPOGRAPHY.lineHeight
            ).toFixed(1)}`}
            htmlFor="readerLineHeight"
          >
            <input
              id="readerLineHeight"
              type="range"
              min={1.1}
              max={2.4}
              step={0.1}
              disabled={saving}
              value={typography.lineHeight ?? DEFAULT_TYPOGRAPHY.lineHeight}
              onChange={(e) =>
                setTypography((p) => ({
                  ...p,
                  lineHeight: Number(e.target.value),
                }))
              }
            />
          </FormField>
          <FormField
            label={`${t("readingMargins", { defaultValue: "Page margins" })}: ${typography.margins ?? DEFAULT_TYPOGRAPHY.margins}px`}
            htmlFor="readerMargins"
          >
            <input
              id="readerMargins"
              type="range"
              min={0}
              max={80}
              step={5}
              disabled={saving}
              value={typography.margins ?? DEFAULT_TYPOGRAPHY.margins}
              onChange={(e) =>
                setTypography((p) => ({
                  ...p,
                  margins: Number(e.target.value),
                }))
              }
            />
          </FormField>
          <FormField label={t("theme")} htmlFor="readerTheme">
            <Select
              id="readerTheme"
              disabled={saving}
              value={typography.theme ?? DEFAULT_TYPOGRAPHY.theme}
              onChange={(e) =>
                setTypography((p) => ({
                  ...p,
                  theme: e.target.value as TypographyPreferences["theme"],
                }))
              }
            >
              <option value="light">{t("themeLight")}</option>
              <option value="dark">{t("themeDark")}</option>
              <option value="sepia">{t("themeSepia")}</option>
            </Select>
          </FormField>
          <div className={styles.settingsActionsRow}>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? t("saving", { defaultValue: "Saving…" }) : t("save")}
            </Button>
            <Button
              type="button"
              disabled={saving}
              onClick={() => setTypography({ ...DEFAULT_TYPOGRAPHY })}
            >
              {t("resetDefaults", { defaultValue: "Reset defaults" })}
            </Button>
          </div>
        </form>
      </FormSection>

      <FormSection
        title={t("readerPreviewHeading", { defaultValue: "Reading preview" })}
      >
        <div
          className={settingsUiStyles.readerPreview}
          style={{
            background:
              typography.theme === "light"
                ? "#f8f6f2"
                : typography.theme === "sepia"
                  ? "#f4ecd8"
                  : "#1a131b",
            color: typography.theme === "dark" ? "#f1dce4" : "#221d1a",
            fontFamily: typography.fontFamily ?? "var(--font-reading)",
            fontSize: `${typography.fontSize ?? DEFAULT_TYPOGRAPHY.fontSize}%`,
            lineHeight: typography.lineHeight ?? DEFAULT_TYPOGRAPHY.lineHeight,
            paddingInline: `${Math.min(typography.margins ?? DEFAULT_TYPOGRAPHY.margins, 48)}px`,
          }}
        >
          <p style={{ margin: 0 }}>
            {t("readerPreviewSample", {
              defaultValue:
                "The library lamps burned low along the gallery, casting warm pools of light over bound folios and quiet reading desks.",
            })}
          </p>
        </div>
      </FormSection>

      {feedback && (
        <SettingsFeedbackBanner
          message={feedback.text}
          isError={feedback.isError}
        />
      )}
    </SettingsPageShell>
  );
}
