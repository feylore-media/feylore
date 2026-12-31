import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PlaybackSettings } from "@shared/settings";
import { api, formatApiError } from "../api";
import { useAuth } from "../auth-context";
import { saveSpokenSpeed, spokenSpeeds } from "../../playback/speed";
import { writeStoredVolume } from "../../playback/volume";
import { ButtonLink, Select } from "../../components/primitives";
import { FormSection, Slider } from "../../components/ui";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsRow,
  SettingsToggleRow,
} from "../../components/settings/SettingsScaffold";

const CAPTION_LANGUAGES = [
  { value: "", label: "Default (browser / media default)" },
  { value: "en", label: "English (en)" },
  { value: "en-GB", label: "English UK (en-GB)" },
  { value: "fr", label: "French (fr)" },
  { value: "de", label: "German (de)" },
  { value: "es", label: "Spanish (es)" },
  { value: "ja", label: "Japanese (ja)" },
] as const;

interface Feedback {
  text: string;
  isError: boolean;
}

const DEFAULT_PLAYBACK_SETTINGS: PlaybackSettings = {
  progressSyncEnabled: true,
  defaultSpokenSpeed: 1,
  skipBackwardSeconds: 15,
  skipForwardSeconds: 30,
  silenceSkippingEnabled: false,
  defaultVolume: 1,
  gaplessPlayback: true,
  replayGainMode: "off",
  replayGainPreampDb: 0,
  crossfadeSeconds: 0,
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
        actions={
          <ButtonLink to="/settings/progress-sync">
            {t("progressSyncNav", { defaultValue: "Progress Sync" })}
          </ButtonLink>
        }
      />

      <FormSection title={t("playbackAudioHeading", { defaultValue: "Audio" })}>
        <SettingsRow
          label={t("defaultSpokenSpeed", {
            defaultValue: "Default audiobook & podcast speed",
          })}
          htmlFor="playback-spoken-speed"
        >
          <Select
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
          </Select>
        </SettingsRow>

        <SettingsRow
          label={t("skipBackwardSeconds", {
            defaultValue: "Spoken skip back interval",
          })}
          htmlFor="playback-skip-back"
        >
          <Select
            id="playback-skip-back"
            value={String(settings.skipBackwardSeconds)}
            disabled={saving}
            onChange={(e) =>
              void patchPlayback({
                skipBackwardSeconds: Number(e.target.value),
              })
            }
          >
            {[5, 10, 15, 20, 30, 45, 60].map((sec) => (
              <option key={sec} value={String(sec)}>
                −{sec}s
              </option>
            ))}
          </Select>
        </SettingsRow>

        <SettingsRow
          label={t("skipForwardSeconds", {
            defaultValue: "Spoken skip forward interval",
          })}
          htmlFor="playback-skip-forward"
        >
          <Select
            id="playback-skip-forward"
            value={String(settings.skipForwardSeconds)}
            disabled={saving}
            onChange={(e) =>
              void patchPlayback({
                skipForwardSeconds: Number(e.target.value),
              })
            }
          >
            {[10, 15, 30, 45, 60, 90].map((sec) => (
              <option key={sec} value={String(sec)}>
                +{sec}s
              </option>
            ))}
          </Select>
        </SettingsRow>

        <SettingsToggleRow
          id="playback-silence-skip"
          label={t("silenceSkippingEnabled", {
            defaultValue:
              "Skip silences during podcast & audiobook playback (streaming)",
          })}
          checked={settings.silenceSkippingEnabled}
          disabled={saving}
          onChange={(checked) =>
            void patchPlayback({ silenceSkippingEnabled: checked })
          }
        />

        <Slider
          id="playback-default-volume"
          label={t("defaultVolume", { defaultValue: "Default volume" })}
          minValue={0}
          maxValue={100}
          step={5}
          value={Math.round(settings.defaultVolume * 100)}
          isDisabled={saving}
          formatValue={(v) => `${v}%`}
          onChange={(value) => {
            const nextVol = value / 100;
            setSettings((prev) => ({ ...prev, defaultVolume: nextVol }));
          }}
          onChangeEnd={(value) => {
            void patchPlayback({ defaultVolume: value / 100 });
          }}
        />

        <SettingsToggleRow
          id="playback-gapless"
          label={t("gaplessPlayback", {
            defaultValue: "Enable gapless playback for music albums",
          })}
          checked={settings.gaplessPlayback}
          disabled={saving}
          onChange={(checked) =>
            void patchPlayback({ gaplessPlayback: checked })
          }
        />

        <SettingsRow
          label={t("replayGainMode", {
            defaultValue: "ReplayGain volume normalization",
          })}
          htmlFor="playback-replaygain-mode"
        >
          <Select
            id="playback-replaygain-mode"
            value={settings.replayGainMode}
            disabled={saving}
            onChange={(e) =>
              void patchPlayback({
                replayGainMode: e.target
                  .value as PlaybackSettings["replayGainMode"],
              })
            }
          >
            <option value="off">
              {t("replayGainOff", { defaultValue: "Off" })}
            </option>
            <option value="track">
              {t("replayGainTrack", {
                defaultValue: "Track gain (playlists & mixes)",
              })}
            </option>
            <option value="album">
              {t("replayGainAlbum", {
                defaultValue: "Album gain (preserve album dynamics)",
              })}
            </option>
          </Select>
        </SettingsRow>

        {settings.replayGainMode !== "off" && (
          <Slider
            id="playback-replaygain-preamp"
            label={t("replayGainPreamp", {
              defaultValue: "ReplayGain preamp",
            })}
            minValue={-12}
            maxValue={12}
            step={1}
            value={Math.round(settings.replayGainPreampDb)}
            isDisabled={saving}
            formatValue={(v) => `${v > 0 ? `+${v}` : v} dB`}
            onChange={(value) => {
              setSettings((prev) => ({ ...prev, replayGainPreampDb: value }));
            }}
            onChangeEnd={(value) => {
              void patchPlayback({ replayGainPreampDb: value });
            }}
          />
        )}

        <Slider
          id="playback-crossfade"
          label={t("crossfadeSeconds", {
            defaultValue: "Track crossfade",
          })}
          minValue={0}
          maxValue={12}
          step={1}
          value={Math.round(settings.crossfadeSeconds)}
          isDisabled={saving}
          formatValue={(v) =>
            v === 0 ? t("crossfadeOff", { defaultValue: "Off" }) : `${v}s`
          }
          onChange={(value) => {
            setSettings((prev) => ({ ...prev, crossfadeSeconds: value }));
          }}
          onChangeEnd={(value) => {
            void patchPlayback({ crossfadeSeconds: value });
          }}
        />
      </FormSection>

      <FormSection
        title={t("playbackVideoHeading", { defaultValue: "Video & TV" })}
      >
        <SettingsToggleRow
          id="playback-autoplay-next"
          label={t("autoplayNextEpisode", {
            defaultValue: "Automatically play the next TV episode",
          })}
          checked={settings.autoplayNextEpisode}
          disabled={saving}
          onChange={(checked) =>
            void patchPlayback({ autoplayNextEpisode: checked })
          }
        />

        <SettingsToggleRow
          id="playback-captions-default"
          label={t("captionsByDefault", {
            defaultValue:
              "Enable subtitles / captions by default when available",
          })}
          checked={settings.captionsEnabledByDefault}
          disabled={saving}
          onChange={(checked) =>
            void patchPlayback({ captionsEnabledByDefault: checked })
          }
        />

        <SettingsRow
          label={t("preferredCaptionLanguage", {
            defaultValue: "Preferred subtitle language",
          })}
          htmlFor="playback-caption-lang"
        >
          <Select
            id="playback-caption-lang"
            value={settings.preferredCaptionLanguage ?? ""}
            disabled={saving}
            onChange={(e) =>
              void patchPlayback({
                preferredCaptionLanguage: e.target.value || null,
              })
            }
          >
            {CAPTION_LANGUAGES.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
            {settings.preferredCaptionLanguage &&
              !CAPTION_LANGUAGES.some(
                (o) => o.value === settings.preferredCaptionLanguage,
              ) && (
                <option value={settings.preferredCaptionLanguage}>
                  {settings.preferredCaptionLanguage}
                </option>
              )}
          </Select>
        </SettingsRow>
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
