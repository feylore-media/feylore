import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, formatApiError } from "../api";
import { Button, Input, Select } from "../../components/primitives";
import { FormField, FormSection, StatusIndicator } from "../../components/ui";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsToggleRow,
} from "../../components/settings/SettingsScaffold";
import styles from "./pages.module.css";

type ActivityLevel = "private" | "friends" | "public";
type AvailabilityMode = "auto" | "online" | "idle" | "dnd" | "invisible";

interface PresenceStatusResponse {
  availabilityMode?: AvailabilityMode;
  customStatus?: { text: string; emoji?: string | null } | null;
}

export function SettingsActivityStatusPage() {
  const { t } = useTranslation("settings");
  const queryClient = useQueryClient();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [availabilityMode, setAvailabilityMode] =
    useState<AvailabilityMode>("auto");
  const [customStatusText, setCustomStatusText] = useState("");
  const [customStatusEmoji, setCustomStatusEmoji] = useState("");

  const [presenceEnabled, setPresenceEnabled] = useState(true);
  const [instancePresenceEnabled, setInstancePresenceEnabled] = useState(true);
  const [presenceVisibility, setPresenceVisibility] =
    useState<ActivityLevel>("private");
  const [readerEnabled, setReaderEnabled] = useState(true);
  const [playerEnabled, setPlayerEnabled] = useState(true);

  const [message, setMessage] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      api<{
        data: {
          enabled: boolean;
          visibility: ActivityLevel;
          readerEnabled: boolean;
          playerEnabled: boolean;
          instanceEnabled?: boolean;
        };
      }>("/settings/presence"),
      api<{ data: PresenceStatusResponse }>("/presence/me").catch(() => ({
        data: {} as PresenceStatusResponse,
      })),
    ])
      .then(([presenceRes, meRes]) => {
        if (!active) return;
        setPresenceEnabled(presenceRes.data.enabled);
        setPresenceVisibility(presenceRes.data.visibility);
        setReaderEnabled(presenceRes.data.readerEnabled);
        setPlayerEnabled(presenceRes.data.playerEnabled);
        setInstancePresenceEnabled(presenceRes.data.instanceEnabled ?? true);
        if (meRes.data.availabilityMode) {
          setAvailabilityMode(meRes.data.availabilityMode);
        }
        if (meRes.data.customStatus) {
          setCustomStatusText(meRes.data.customStatus.text ?? "");
          setCustomStatusEmoji(meRes.data.customStatus.emoji ?? "");
        }
      })
      .catch((err) => {
        if (!active) return;
        setMessage({
          text: formatApiError(
            err,
            t("presenceLoadError", {
              defaultValue: "Could not load activity and status settings.",
            }),
          ),
          isError: true,
        });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [t]);

  async function savePresence(
    patch: {
      enabled?: boolean;
      visibility?: ActivityLevel;
      readerEnabled?: boolean;
      playerEnabled?: boolean;
    },
    rollback: () => void,
  ) {
    setSaving(true);
    setMessage(null);
    try {
      await api("/settings/presence", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      void queryClient.invalidateQueries();
      setMessage({
        text: t("activityStatusSaved", {
          defaultValue: "Activity and status settings saved.",
        }),
        isError: false,
      });
    } catch (err) {
      rollback();
      setMessage({
        text: formatApiError(
          err,
          t("activityStatusSaveError", {
            defaultValue: "Could not save activity and status settings.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  async function saveAvailability(
    nextMode: AvailabilityMode,
    rollback: () => void,
  ) {
    setSaving(true);
    setMessage(null);
    try {
      await api("/presence/status", {
        method: "PATCH",
        body: JSON.stringify({ availabilityMode: nextMode }),
      });
      void queryClient.invalidateQueries();
      setMessage({
        text: t("activityStatusSaved", {
          defaultValue: "Activity and status settings saved.",
        }),
        isError: false,
      });
    } catch (err) {
      rollback();
      setMessage({
        text: formatApiError(
          err,
          t("activityStatusSaveError", {
            defaultValue: "Could not save activity and status settings.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  async function saveCustomStatus(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    const trimmedText = customStatusText.trim();
    const trimmedEmoji = customStatusEmoji.trim();
    try {
      await api("/presence/status", {
        method: "PATCH",
        body: JSON.stringify({
          customStatus: trimmedText
            ? {
                text: trimmedText,
                ...(trimmedEmoji ? { emoji: trimmedEmoji } : {}),
              }
            : null,
        }),
      });
      void queryClient.invalidateQueries();
      setMessage({
        text: t("activityStatusSaved", {
          defaultValue: "Activity and status settings saved.",
        }),
        isError: false,
      });
    } catch (err) {
      setMessage({
        text: formatApiError(
          err,
          t("activityStatusSaveError", {
            defaultValue: "Could not save activity and status settings.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <SettingsPageShell>
        <SettingsPageHeader
          title={t("activityStatus", { defaultValue: "Activity & Status" })}
        />
        <p>{t("loading", { defaultValue: "Loading…" })}</p>
      </SettingsPageShell>
    );
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("activityStatus", { defaultValue: "Activity & Status" })}
        description={t("activityStatusHelp", {
          defaultValue:
            "Control your online availability, custom status, and whether live reading or playback activity appears to others.",
        })}
      />

      {!instancePresenceEnabled && (
        <div className={styles.settingsActionsRow}>
          <StatusIndicator
            role="warning"
            label={t("presenceDisabledByAdmin", {
              defaultValue:
                "Live media presence is currently disabled instance-wide by an administrator.",
            })}
          />
        </div>
      )}

      <FormSection
        title={t("availabilityHeading", {
          defaultValue: "Availability & Status",
        })}
        description={t("availabilityHelp", {
          defaultValue:
            "Invisible hides your online status, custom status, and live media activity from other users.",
        })}
      >
        <FormField
          label={t("availabilityMode", { defaultValue: "Availability" })}
          htmlFor="availability-mode"
        >
          <Select
            id="availability-mode"
            value={availabilityMode}
            disabled={saving}
            onChange={(e) => {
              const prev = availabilityMode;
              const next = e.target.value as AvailabilityMode;
              setAvailabilityMode(next);
              void saveAvailability(next, () => setAvailabilityMode(prev));
            }}
          >
            <option value="auto">
              {t("availabilityAuto", { defaultValue: "Automatic" })}
            </option>
            <option value="online">
              {t("availabilityOnline", { defaultValue: "Online" })}
            </option>
            <option value="idle">
              {t("availabilityIdle", { defaultValue: "Idle" })}
            </option>
            <option value="dnd">
              {t("availabilityDnd", { defaultValue: "Do not disturb" })}
            </option>
            <option value="invisible">
              {t("availabilityInvisible", { defaultValue: "Invisible" })}
            </option>
          </Select>
        </FormField>

        <form onSubmit={(e) => void saveCustomStatus(e)}>
          <div className={styles.settingsControlsRow}>
            <FormField
              label={t("customStatusEmoji", { defaultValue: "Emoji" })}
              htmlFor="custom-status-emoji"
            >
              <Input
                id="custom-status-emoji"
                value={customStatusEmoji}
                maxLength={16}
                placeholder="📖"
                disabled={saving}
                onChange={(e) => setCustomStatusEmoji(e.target.value)}
              />
            </FormField>
            <FormField
              label={t("customStatusText", { defaultValue: "Custom status" })}
              htmlFor="custom-status-text"
            >
              <Input
                id="custom-status-text"
                value={customStatusText}
                maxLength={120}
                placeholder={t("customStatusPlaceholder", {
                  defaultValue: "What are you reading or listening to?",
                })}
                disabled={saving}
                onChange={(e) => setCustomStatusText(e.target.value)}
              />
            </FormField>
          </div>
          <div className={styles.settingsActionsRow}>
            <Button type="submit" variant="primary" disabled={saving}>
              {t("saveStatus", { defaultValue: "Save status" })}
            </Button>
            {(customStatusText || customStatusEmoji) && (
              <Button
                type="button"
                disabled={saving}
                onClick={() => {
                  setCustomStatusText("");
                  setCustomStatusEmoji("");
                  void api("/presence/status", {
                    method: "PATCH",
                    body: JSON.stringify({ customStatus: null }),
                  }).then(() => {
                    void queryClient.invalidateQueries();
                    setMessage({
                      text: t("activityStatusSaved", {
                        defaultValue: "Activity and status settings saved.",
                      }),
                      isError: false,
                    });
                  });
                }}
              >
                {t("clearStatus", { defaultValue: "Clear status" })}
              </Button>
            )}
          </div>
        </form>
      </FormSection>

      <FormSection
        title={t("presenceTitle", { defaultValue: "Live media activity" })}
        description={t("presenceHelp", {
          defaultValue:
            "Show what you are reading, listening to, or watching on your profile. Enforced server-side.",
        })}
      >
        <SettingsToggleRow
          id="presence-enabled"
          label={t("presenceEnabled", {
            defaultValue: "Show my media activity",
          })}
          checked={presenceEnabled}
          disabled={saving || !instancePresenceEnabled}
          onChange={(next) => {
            const prev = presenceEnabled;
            setPresenceEnabled(next);
            void savePresence({ enabled: next }, () =>
              setPresenceEnabled(prev),
            );
          }}
        />
        <FormField
          label={t("presenceVisibility", {
            defaultValue: "Who can see live media activity",
          })}
          htmlFor="presence-visibility"
        >
          <Select
            id="presence-visibility"
            value={presenceVisibility}
            disabled={saving || !presenceEnabled || !instancePresenceEnabled}
            onChange={(e) => {
              const prev = presenceVisibility;
              const next = e.target.value as ActivityLevel;
              setPresenceVisibility(next);
              void savePresence({ visibility: next }, () =>
                setPresenceVisibility(prev),
              );
            }}
          >
            <option value="private">
              {t("visibilityPrivate", { defaultValue: "Only me (Private)" })}
            </option>
            <option value="friends">
              {t("visibilityMembers", { defaultValue: "Club members only" })}
            </option>
            <option value="public">
              {t("visibilityPublic", {
                defaultValue: "Signed-in Feylore users (Public)",
              })}
            </option>
          </Select>
        </FormField>
        <SettingsToggleRow
          id="presence-reader"
          label={t("presenceReader", { defaultValue: "Feylore Reader" })}
          checked={readerEnabled}
          disabled={saving || !presenceEnabled || !instancePresenceEnabled}
          onChange={(next) => {
            const prev = readerEnabled;
            setReaderEnabled(next);
            void savePresence({ readerEnabled: next }, () =>
              setReaderEnabled(prev),
            );
          }}
        />
        <SettingsToggleRow
          id="presence-player"
          label={t("presencePlayer", { defaultValue: "Feylore Player" })}
          checked={playerEnabled}
          disabled={saving || !presenceEnabled || !instancePresenceEnabled}
          onChange={(next) => {
            const prev = playerEnabled;
            setPlayerEnabled(next);
            void savePresence({ playerEnabled: next }, () =>
              setPlayerEnabled(prev),
            );
          }}
        />
        <p className={styles.lead}>
          {t("privacyCrossLink", {
            defaultValue:
              "Profile, statistics, ratings, and history audience settings are managed under ",
          })}
          <Link to="/settings/privacy">{t("privacy")}</Link>.
        </p>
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
