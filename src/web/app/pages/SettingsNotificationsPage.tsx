import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  NOTIFICATION_TYPE_LIST,
  type NotificationSettingsPublic,
} from "@shared/notifications";
import { PERMISSIONS } from "@shared/permissions";
import { useAnyPermission } from "../auth-context";
import { useModules } from "../modules-context";
import {
  fetchNotificationSettings,
  updateNotificationSettings,
} from "../notifications-api";
import {
  groupNotificationTypesByCategory,
  hasNotificationSettingsChanges,
  notificationCategoryLabel,
  notificationSettingsChanges,
  notificationTypeName,
} from "../../components/account/notification-display";
import { Button, Checkbox } from "../../components/primitives";
import { FormSection, Notice } from "../../components/ui";
import styles from "./pages.module.css";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsToggleRow,
} from "../../components/settings/SettingsScaffold";

export function SettingsNotificationsPage() {
  const { t } = useTranslation(["settings", "notifications"]);
  const { isModuleEnabled } = useModules();
  const challengesEnabled = isModuleEnabled("challenges");
  const canReceiveMaintenance = useAnyPermission([
    PERMISSIONS.SYSTEM_SETTINGS_READ,
    PERMISSIONS.JOBS_READ,
  ]);
  const [loaded, setLoaded] = useState<NotificationSettingsPublic | null>(null);
  const [draft, setDraft] = useState<NotificationSettingsPublic | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchNotificationSettings()
      .then((settings) => {
        if (cancelled) return;
        setLoaded(settings);
        setDraft(settings);
      })
      .catch((err) => {
        if (cancelled) return;
        setMessage(
          err instanceof Error ? err.message : t("notifications:loadError"),
        );
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  const togglePaused = useCallback(() => {
    setDraft((d) => (d ? { ...d, paused: !d.paused } : d));
    setMessage(null);
  }, []);

  const toggleType = useCallback(
    (key: string) => (field: "enabled" | "emailEnabled") => {
      setDraft((d) => {
        if (!d) return d;
        return {
          ...d,
          preferences: d.preferences.map((p) =>
            p.type === key ? { ...p, [field]: !p[field] } : p,
          ),
        };
      });
      setMessage(null);
    },
    [],
  );

  const save = useCallback(async () => {
    if (!loaded || !draft) return;
    const changes = notificationSettingsChanges(loaded, draft);
    if (changes.preferences === undefined && changes.paused === undefined)
      return;
    setSaving(true);
    setMessage(null);
    try {
      const settings = await updateNotificationSettings(changes);
      setLoaded(settings);
      setDraft(settings);
      setMessage(t("notifications:preferencesSaved"));
    } catch (err) {
      setMessage(
        err instanceof Error
          ? err.message
          : t("notifications:preferencesSaveError"),
      );
    } finally {
      setSaving(false);
    }
  }, [loaded, draft, t]);

  const visibleDefinitions = NOTIFICATION_TYPE_LIST.filter((def) => {
    if (def.key === "maintenance.report" && !canReceiveMaintenance) {
      return false;
    }
    if (def.key.startsWith("challenge.") && !challengesEnabled) {
      return false;
    }
    return true;
  });

  const groups = draft
    ? groupNotificationTypesByCategory(visibleDefinitions)
    : [];

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("notifications:title")}
        description={t("notifications:subtitle")}
      />

      {!draft && <p>{t("settings:loading")}</p>}

      {draft && (
        <form className={styles.settingsForm}>
          <FormSection
            title={t("notifications:pauseNotifications")}
            description={t("notifications:pauseNotificationsHelp")}
          >
            <SettingsToggleRow
              id="notifications-pause-all"
              label={t("notifications:pauseNotifications")}
              checked={draft.paused}
              disabled={saving}
              onChange={() => togglePaused()}
            />
          </FormSection>

          {!draft.emailAvailable && (
            <Notice
              tone="info"
              title={t("notifications:emailUnavailableTitle")}
            >
              {t("notifications:emailUnavailableHelp")}
            </Notice>
          )}

          {groups.map(([category, definitions]) => (
            <FormSection
              key={category}
              title={notificationCategoryLabel(category, t)}
            >
              <ul className={styles.settingsPreferenceList}>
                {definitions.map((def) => {
                  const pref = draft.preferences.find(
                    (p) => p.type === def.key,
                  );
                  return (
                    <li key={def.key} className={styles.settingsPreference}>
                      <div className={styles.settingsPreferenceBody}>
                        <span className={styles.settingsPreferenceName}>
                          {notificationTypeName(def.key, t)}
                        </span>
                        <span className={styles.settingsPreferenceDetail}>
                          {t(`notifications:descriptions.${def.key}`, {
                            defaultValue: def.description,
                          })}
                        </span>
                      </div>
                      <div className={styles.settingsPreferenceChannels}>
                        <Checkbox
                          isSelected={pref?.enabled ?? def.defaultEnabled}
                          isDisabled={saving}
                          onChange={() => toggleType(def.key)("enabled")}
                        >
                          {t("notifications:inApp")}
                        </Checkbox>
                        <Checkbox
                          isSelected={pref?.emailEnabled ?? false}
                          isDisabled={saving || !draft.emailAvailable}
                          onChange={() => toggleType(def.key)("emailEnabled")}
                        >
                          {t("notifications:email")}
                        </Checkbox>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </FormSection>
          ))}

          <Button
            type="button"
            variant="primary"
            disabled={
              saving ||
              !loaded ||
              !hasNotificationSettingsChanges(loaded, draft)
            }
            onClick={() => void save()}
          >
            {t("settings:save")}
          </Button>

          {message && <SettingsFeedbackBanner message={message} />}
        </form>
      )}
    </SettingsPageShell>
  );
}
