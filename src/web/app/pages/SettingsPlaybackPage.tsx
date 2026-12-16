import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PlaybackSettings } from "@shared/settings";
import { api, formatApiError } from "../api";
import { useAuth } from "../auth-context";
import { saveSpokenSpeed, spokenSpeeds } from "../../playback/speed";
import { writeStoredVolume } from "../../playback/volume";
import styles from "./pages.module.css";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
} from "../../components/settings/SettingsScaffold";

interface Feedback {
  text: string;
  isError: boolean;
}

const DEFAULT_PLAYBACK_SETTINGS: PlaybackSettings = {
  progressSyncEnabled: true,
  defaultSpokenSpeed: 1,
  defaultVolume: 1,
  gaplessPlayback: true,
  autoplayNextEpisode: true,
  captionsEnabledByDefault: false,
  preferredCaptionLanguage: null,
};

export function SettingsPlaybackPage() {
  const { t } = useTranslation("settings");
  const { user } = useAuth();
  const [settings, setSettings] = useState<PlaybackSettings>(
    DEFAULT_PLAYBACK_SETTINGS,
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  useEffect(() => {
    let active = true;
    void api<{ data: PlaybackSettings }>("/settings/playback")
      .then((res) => {
        if (!active) return;
        setSettings({ ...DEFAULT_PLAYBACK_SETTINGS, ...res.data });
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          text: formatApiError(
            err,
            t("playbackLoadError", {
              defaultValue: "Could not load playback settings.",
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

  async function patchPlayback(patch: Partial<PlaybackSettings>) {
    const previous = settings;
    const optimistic = { ...settings, ...patch };
    setSettings(optimistic);
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api<{ data: PlaybackSettings }>("/settings/playback", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      const saved = { ...DEFAULT_PLAYBACK_SETTINGS, ...res.data };
      setSettings(saved);
      if (patch.defaultSpokenSpeed !== undefined) {
        saveSpokenSpeed(saved.defaultSpokenSpeed, user?.id);
      }
      if (patch.defaultVolume !== undefined) {
        writeStoredVolume(saved.defaultVolume, user?.id);
      }
      window.dispatchEvent(
        new CustomEvent("feylore:playback-settings-changed"),
      );
      setFeedback({
        text: t("playbackSaved", { defaultValue: "Playback settings saved." }),
        isError: false,
      });
    } catch (err) {
      setSettings(previous);
      setFeedback({
        text: formatApiError(
          err,
          t("playbackSaveError", {
            defaultValue: "Could not save playback settings.",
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
          title={t("playback", { defaultValue: "Playback" })}
        />
        <p>{t("loading", { defaultValue: "Loading…" })}</p>
      </SettingsPageShell>
    );
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("playback", { defaultValue: "Playback" })}
        description={t("playbackHelp", {
          defaultValue:
            "Personal playback preferences apply to audiobooks, podcasts, music, movies, and television across your signed-in sessions.",
        })}
      />

      <section className={styles.settingsSection}>
        <h3>{t("playbackSyncHeading", { defaultValue: "Progress sync" })}</h3>
        <div className={styles.settingsField}>
          <label>
            <input
              type="checkbox"
              checked={settings.progressSyncEnabled}
              disabled={saving}
              onChange={(e) =>
                void patchPlayback({ progressSyncEnabled: e.target.checked })
              }
            />{" "}
            {t("playbackProgressSync", {
              defaultValue:
                "Sync listening and watching progress across devices",
            })}
          </label>
          <p className={styles.lead}>
            {t("playbackProgressSyncHelp", {
              defaultValue:
                "Independent from ebook reading progress sync under Reader settings.",
            })}
          </p>
        </div>
      </section>

      <section className={styles.settingsSection}>
        <h3>{t("playbackAudioHeading", { defaultValue: "Audio" })}</h3>
        <div className={styles.settingsField}>
          <label htmlFor="playback-spoken-speed">
            {t("defaultSpokenSpeed", {
              defaultValue: "Default audiobook & podcast speed",
            })}
          </label>
          <select
            id="playback-spoken-speed"
            value={String(settings.defaultSpokenSpeed)}
            disabled={saving}
            onChange={(e) =>
              void patchPlayback({ defaultSpokenSpeed: Number(e.target.value) })
            }
          >
            {spokenSpeeds.map((speed) => (
              <option key={speed} value={String(speed)}>
                {speed}×
              </option>
            ))}
          </select>
        </div>

        <div className={styles.settingsField}>
          <label htmlFor="playback-default-volume">
            {t("defaultVolume", { defaultValue: "Default volume" })}:{" "}
            {Math.round(settings.defaultVolume * 100)}%
          </label>
          <input
            id="playback-default-volume"
            type="range"
            min={0}
            max={100}
            step={5}
            value={Math.round(settings.defaultVolume * 100)}
            disabled={saving}
            onChange={(e) => {
              const nextVol = Number(e.target.value) / 100;
              setSettings((prev) => ({ ...prev, defaultVolume: nextVol }));
            }}
            onMouseUp={() =>
              void patchPlayback({ defaultVolume: settings.defaultVolume })
            }
            onTouchEnd={() =>
              void patchPlayback({ defaultVolume: settings.defaultVolume })
            }
            onKeyUp={() =>
              void patchPlayback({ defaultVolume: settings.defaultVolume })
            }
          />
        </div>

        <div className={styles.settingsField}>
          <label>
            <input
              type="checkbox"
              checked={settings.gaplessPlayback}
              disabled={saving}
              onChange={(e) =>
                void patchPlayback({ gaplessPlayback: e.target.checked })
              }
            />{" "}
            {t("gaplessPlayback", {
              defaultValue: "Enable gapless playback for music albums",
            })}
          </label>
        </div>
      </section>

      <section className={styles.settingsSection}>
        <h3>{t("playbackVideoHeading", { defaultValue: "Video & TV" })}</h3>
        <div className={styles.settingsField}>
          <label>
            <input
              type="checkbox"
              checked={settings.autoplayNextEpisode}
              disabled={saving}
              onChange={(e) =>
                void patchPlayback({ autoplayNextEpisode: e.target.checked })
              }
            />{" "}
            {t("autoplayNextEpisode", {
              defaultValue: "Automatically play the next TV episode",
            })}
          </label>
        </div>

        <div className={styles.settingsField}>
          <label>
            <input
              type="checkbox"
              checked={settings.captionsEnabledByDefault}
              disabled={saving}
              onChange={(e) =>
                void patchPlayback({
                  captionsEnabledByDefault: e.target.checked,
                })
              }
            />{" "}
            {t("captionsByDefault", {
              defaultValue:
                "Enable subtitles / captions by default when available",
            })}
          </label>
        </div>

        <div className={styles.settingsField}>
          <label htmlFor="playback-caption-lang">
            {t("preferredCaptionLanguage", {
              defaultValue: "Preferred subtitle language code",
            })}
          </label>
          <input
            id="playback-caption-lang"
            value={settings.preferredCaptionLanguage ?? ""}
            maxLength={16}
            placeholder="en"
            disabled={saving}
            onChange={(e) =>
              setSettings((prev) => ({
                ...prev,
                preferredCaptionLanguage: e.target.value || null,
              }))
            }
            onBlur={() =>
              void patchPlayback({
                preferredCaptionLanguage:
                  settings.preferredCaptionLanguage?.trim() || null,
              })
            }
          />
        </div>
      </section>

      {feedback && (
        <SettingsFeedbackBanner
          message={feedback.text}
          isError={feedback.isError}
        />
      )}
    </SettingsPageShell>
  );
}
