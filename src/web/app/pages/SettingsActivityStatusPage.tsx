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
import settingsUiStyles from "../../components/settings/settings.module.css";
import styles from "./pages.module.css";

type ActivityLevel = "private" | "friends" | "public";
type AvailabilityMode = "auto" | "online" | "idle" | "dnd" | "invisible";

interface PresenceStatusResponse {
  availabilityMode?: AvailabilityMode;
  customStatus?: {
    text: string;
    emoji?: string | null;
    expiresAt?: string | null;
  } | null;
}

const AVAILABILITY_OPTIONS: ReadonlyArray<{
  value: AvailabilityMode;
  role: "neutral" | "success" | "warning" | "danger";
  defaultLabel: string;
}> = [
  { value: "auto", role: "success", defaultLabel: "Automatic" },
  { value: "online", role: "success", defaultLabel: "Online" },
  { value: "idle", role: "warning", defaultLabel: "Idle" },
  { value: "dnd", role: "danger", defaultLabel: "Do not disturb" },
  { value: "invisible", role: "neutral", defaultLabel: "Invisible" },
];

const EMOJI_PRESETS = ["📖", "🎧", "🎵", "🎬", "☕"] as const;

export function SettingsActivityStatusPage() {
  const { t } = useTranslation("settings");
  const queryClient = useQueryClient();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [availabilityMode, setAvailabilityMode] =
    useState<AvailabilityMode>("auto");
  const [customStatusText, setCustomStatusText] = useState("");
  const [customStatusEmoji, setCustomStatusEmoji] = useState("");
  const [expiresInMinutes, setExpiresInMinutes] = useState<string>("");

  const [presenceEnabled, setPresenceEnabled] = useState(true);
  const [instancePresenceEnabled, setInstancePresenceEnabled] = useState(true);
  const [presenceVisibility, setPresenceVisibility] =
    useState<ActivityLevel>("private");
  const [readerEnabled, setReaderEnabled] = useState(true);
  const [playerEnabled, setPlayerEnabled] = useState(true);
  const [clubEnabled, setClubEnabled] = useState(true);
  const [showMediaTitle, setShowMediaTitle] = useState(true);
  const [showArtwork, setShowArtwork] = useState(true);
  const [showProgress, setShowProgress] = useState(true);
  const [showChapterDetail, setShowChapterDetail] = useState(true);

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
          clubEnabled?: boolean;
          showMediaTitle?: boolean;
          showArtwork?: boolean;
          showProgress?: boolean;
          showChapterDetail?: boolean;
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
        setClubEnabled(presenceRes.data.clubEnabled ?? true);
        setShowMediaTitle(presenceRes.data.showMediaTitle ?? true);
        setShowArtwork(presenceRes.data.showArtwork ?? true);
        setShowProgress(presenceRes.data.showProgress ?? true);
        setShowChapterDetail(presenceRes.data.showChapterDetail ?? true);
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
      clubEnabled?: boolean;
      showMediaTitle?: boolean;
      showArtwork?: boolean;
      showProgress?: boolean;
      showChapterDetail?: boolean;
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
    const mins = expiresInMinutes ? Number(expiresInMinutes) : undefined;
    try {
      await api("/presence/status", {
        method: "PATCH",
        body: JSON.stringify({
          customStatus: trimmedText
            ? {
                text: trimmedText,
                ...(trimmedEmoji ? { emoji: trimmedEmoji } : {}),
                ...(mins ? { expiresInMinutes: mins } : {}),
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

  const currentAvailability =
    AVAILABILITY_OPTIONS.find((o) => o.value === availabilityMode) ??
    AVAILABILITY_OPTIONS[0]!;

  const effectiveMediaActive =
    instancePresenceEnabled &&
    presenceEnabled &&
    availabilityMode !== "invisible" &&
    presenceVisibility !== "private";

  const effectiveAudienceSummary = !instancePresenceEnabled
    ? t("presencePreviewAdminDisabled", {
        defaultValue:
          "Live media activity is disabled instance-wide by an administrator.",
      })
    : availabilityMode === "invisible"
      ? t("presencePreviewInvisible", {
          defaultValue:
            "Invisible mode hides your availability, custom status, and live media activity from everyone else.",
        })
      : !presenceEnabled || presenceVisibility === "private"
        ? t("presencePreviewPrivate", {
            defaultValue:
              "Live media activity is currently visible only to you.",
          })
        : presenceVisibility === "friends"
          ? t("presencePreviewMembers", {
              defaultValue:
                "Shared club members can see what you are reading or playing.",
            })
          : t("presencePreviewInstance", {
              defaultValue:
                "Signed-in instance members can see what you are reading or playing.",
            });

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("activityStatus", { defaultValue: "Activity & Status" })}
        description={t("activityStatusHelp", {
          defaultValue:
            "Choose your online availability, custom status note, and whether live reading or playback activity is shared.",
        })}
      />

      {!instancePresenceEnabled && (
        <StatusIndicator
          role="warning"
          label={t("presenceDisabledByAdmin", {
            defaultValue:
              "Live media presence is currently disabled instance-wide by an administrator.",
          })}
        />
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
        <div
          className={settingsUiStyles.choiceGrid}
          role="group"
          aria-label={t("availabilityMode", { defaultValue: "Availability" })}
        >
          {AVAILABILITY_OPTIONS.map((opt) => {
            const selected = availabilityMode === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                data-availability={opt.value}
                aria-pressed={selected}
                disabled={saving}
                className={`${settingsUiStyles.choiceCard} ${
                  selected ? settingsUiStyles.choiceCardSelected : ""
                }`}
                onClick={() => {
                  const prev = availabilityMode;
                  setAvailabilityMode(opt.value);
                  void saveAvailability(opt.value, () =>
                    setAvailabilityMode(prev),
                  );
                }}
              >
                <StatusIndicator
                  role={opt.role}
                  variant="dot"
                  label={t(`availability_${opt.value}`, {
                    defaultValue: opt.defaultLabel,
                  })}
                />
              </button>
            );
          })}
        </div>

        <form onSubmit={(e) => void saveCustomStatus(e)}>
          <div className={styles.settingsControlsRow}>
            <FormField
              label={t("customStatusEmoji", { defaultValue: "Emoji" })}
              htmlFor="custom-status-emoji"
            >
              <Input
                id="custom-status-emoji"
                className={settingsUiStyles.emojiInput}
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
                className={settingsUiStyles.statusTextInput}
                value={customStatusText}
                maxLength={120}
                placeholder={t("customStatusPlaceholder", {
                  defaultValue: "What are you reading or listening to?",
                })}
                disabled={saving}
                onChange={(e) => setCustomStatusText(e.target.value)}
              />
            </FormField>
            <FormField
              label={t("customStatusExpiration", {
                defaultValue: "Clear after",
              })}
              htmlFor="custom-status-expiration"
            >
              <Select
                id="custom-status-expiration"
                value={expiresInMinutes}
                disabled={saving}
                onChange={(e) => setExpiresInMinutes(e.target.value)}
              >
                <option value="">
                  {t("expiresNever", {
                    defaultValue: "Don't clear automatically",
                  })}
                </option>
                <option value="30">
                  {t("expires30m", { defaultValue: "30 minutes" })}
                </option>
                <option value="60">
                  {t("expires1h", { defaultValue: "1 hour" })}
                </option>
                <option value="240">
                  {t("expires4h", { defaultValue: "4 hours" })}
                </option>
                <option value="1440">
                  {t("expires24h", { defaultValue: "24 hours" })}
                </option>
              </Select>
            </FormField>
          </div>
          <div className={styles.settingsCompactRow}>
            {EMOJI_PRESETS.map((emoji) => (
              <Button
                key={emoji}
                type="button"
                disabled={saving}
                onClick={() => setCustomStatusEmoji(emoji)}
              >
                {emoji}
              </Button>
            ))}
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
        title={t("presencePreviewTitle", { defaultValue: "Effective preview" })}
        description={effectiveAudienceSummary}
      >
        <div className={settingsUiStyles.presencePreview}>
          <div className={styles.settingsCompactRow}>
            <StatusIndicator
              role="neutral"
              variant="soft"
              label={t("availabilityConfigured", {
                defaultValue: "Configured: {{mode}}",
                mode: t(`availability_${currentAvailability.value}`, {
                  defaultValue: currentAvailability.defaultLabel,
                }),
              })}
            />
            <StatusIndicator
              role={
                availabilityMode === "invisible"
                  ? "neutral"
                  : currentAvailability.role
              }
              variant="dot"
              label={
                availabilityMode === "invisible"
                  ? t("availability_offline_preview", {
                      defaultValue: "Effective: Appears offline to others",
                    })
                  : availabilityMode === "auto"
                    ? t("availability_effective_online", {
                        defaultValue: "Effective: Online while active",
                      })
                    : t("availability_effective_manual", {
                        defaultValue: "Effective: {{mode}}",
                        mode: t(`availability_${currentAvailability.value}`, {
                          defaultValue: currentAvailability.defaultLabel,
                        }),
                      })
              }
            />
          </div>
          {availabilityMode !== "invisible" && customStatusText.trim() && (
            <p className={styles.lead}>
              {customStatusEmoji ? `${customStatusEmoji} ` : ""}
              {customStatusText.trim()}
            </p>
          )}
          <p className={styles.lead}>
            {effectiveMediaActive
              ? t("presencePreviewSourcesActive", {
                  defaultValue: `Active sources: ${
                    [
                      readerEnabled ? "Feylore Ebook Reader" : null,
                      playerEnabled ? "Feylore Audio & Video Player" : null,
                      clubEnabled ? "Clubs" : null,
                    ]
                      .filter(Boolean)
                      .join(", ") || "None"
                  }`,
                })
              : t("presencePreviewSourcesHidden", {
                  defaultValue:
                    "No live media activity shown to other members.",
                })}
          </p>
        </div>
      </FormSection>

      <FormSection
        title={t("presenceTitle", { defaultValue: "Live media activity" })}
        description={t("presenceHelp", {
          defaultValue:
            "Share what you are reading, listening to, or watching. Both this master switch and the audience setting below control what others can see.",
        })}
      >
        <SettingsToggleRow
          id="presence-enabled"
          label={t("presenceEnabled", {
            defaultValue: "Share live media activity",
          })}
          description={t("presenceEnabledHelp", {
            defaultValue:
              "Turn this off to pause all live reading and playback sharing immediately.",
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
              {t("audienceOnlyMe", { defaultValue: "Only me" })}
            </option>
            <option value="friends">
              {t("audienceSharedClubs", {
                defaultValue: "Shared club members",
              })}
            </option>
            <option value="public">
              {t("audienceInstanceMembers", {
                defaultValue: "Instance members",
              })}
            </option>
          </Select>
        </FormField>
        <SettingsToggleRow
          id="presence-reader"
          label={t("presenceReader", { defaultValue: "Feylore Ebook Reader" })}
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
          label={t("presencePlayer", {
            defaultValue: "Feylore Audio & Video Player",
          })}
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
        <SettingsToggleRow
          id="presence-club"
          label={t("presenceClub", {
            defaultValue: "Club reading rooms & social sessions",
          })}
          checked={clubEnabled}
          disabled={saving || !presenceEnabled || !instancePresenceEnabled}
          onChange={(next) => {
            const prev = clubEnabled;
            setClubEnabled(next);
            void savePresence({ clubEnabled: next }, () =>
              setClubEnabled(prev),
            );
          }}
        />
        <SettingsToggleRow
          id="presence-show-title"
          label={t("presenceShowTitle", {
            defaultValue: "Share media title and link",
          })}
          description={t("presenceShowTitleHelp", {
            defaultValue:
              "When off, viewers only see that you are reading, listening, or watching without identifying the work.",
          })}
          checked={showMediaTitle}
          disabled={saving || !presenceEnabled || !instancePresenceEnabled}
          onChange={(next) => {
            const prev = showMediaTitle;
            setShowMediaTitle(next);
            void savePresence({ showMediaTitle: next }, () =>
              setShowMediaTitle(prev),
            );
          }}
        />
        <SettingsToggleRow
          id="presence-show-artwork"
          label={t("presenceShowArtwork", {
            defaultValue: "Share cover artwork",
          })}
          checked={showArtwork && showMediaTitle}
          disabled={
            saving ||
            !presenceEnabled ||
            !instancePresenceEnabled ||
            !showMediaTitle
          }
          onChange={(next) => {
            const prev = showArtwork;
            setShowArtwork(next);
            void savePresence({ showArtwork: next }, () =>
              setShowArtwork(prev),
            );
          }}
        />
        <SettingsToggleRow
          id="presence-show-progress"
          label={t("presenceShowProgress", {
            defaultValue: "Share completion progress",
          })}
          checked={showProgress}
          disabled={saving || !presenceEnabled || !instancePresenceEnabled}
          onChange={(next) => {
            const prev = showProgress;
            setShowProgress(next);
            void savePresence({ showProgress: next }, () =>
              setShowProgress(prev),
            );
          }}
        />
        <SettingsToggleRow
          id="presence-show-chapter"
          label={t("presenceShowChapter", {
            defaultValue: "Share chapter or episode detail",
          })}
          checked={showChapterDetail && showMediaTitle}
          disabled={
            saving ||
            !presenceEnabled ||
            !instancePresenceEnabled ||
            !showMediaTitle
          }
          onChange={(next) => {
            const prev = showChapterDetail;
            setShowChapterDetail(next);
            void savePresence({ showChapterDetail: next }, () =>
              setShowChapterDetail(prev),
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
