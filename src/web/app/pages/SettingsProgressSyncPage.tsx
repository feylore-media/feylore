import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PlaybackSettings, ReaderSettings } from "@shared/settings";
import { api, formatApiError } from "../api";
import { FormSection, Notice } from "../../components/ui";
import { LoadingState } from "../../components/states";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsToggleRow,
} from "../../components/settings/SettingsScaffold";

/**
 * Dedicated Progress Sync destination under Media & Sync.
 *
 * Keeps native Feylore cross-device progress synchronization distinct from
 * Reader presentation and Playback controls, while preserving existing
 * `/settings/reader` and `/settings/playback` preference contracts.
 */
export function SettingsProgressSyncPage() {
  const { t } = useTranslation("settings");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [readerSyncEnabled, setReaderSyncEnabled] = useState(true);
  const [playbackSyncEnabled, setPlaybackSyncEnabled] = useState(true);
  const [feedback, setFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      api<{ data: ReaderSettings }>("/settings/reader"),
      api<{ data: PlaybackSettings }>("/settings/playback"),
    ])
      .then(([readerRes, playbackRes]) => {
        if (!active) return;
        setReaderSyncEnabled(readerRes.data.progressSyncEnabled);
        setPlaybackSyncEnabled(playbackRes.data.progressSyncEnabled);
      })
      .catch((err) => {
        if (!active) return;
        setFeedback({
          text: formatApiError(
            err,
            t("progressSyncLoadError", {
              defaultValue: "Could not load progress synchronization settings.",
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

  async function updateReaderSync(next: boolean) {
    const previous = readerSyncEnabled;
    setReaderSyncEnabled(next);
    setSaving(true);
    setFeedback(null);
    try {
      await api("/settings/reader", {
        method: "PATCH",
        body: JSON.stringify({ progressSyncEnabled: next }),
      });
      setFeedback({
        text: t("progressSyncSaved", {
          defaultValue: "Progress synchronization preferences saved.",
        }),
        isError: false,
      });
    } catch (err) {
      setReaderSyncEnabled(previous);
      setFeedback({
        text: formatApiError(
          err,
          t("progressSyncSaveError", {
            defaultValue: "Could not save progress synchronization settings.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  async function updatePlaybackSync(next: boolean) {
    const previous = playbackSyncEnabled;
    setPlaybackSyncEnabled(next);
    setSaving(true);
    setFeedback(null);
    try {
      await api("/settings/playback", {
        method: "PATCH",
        body: JSON.stringify({ progressSyncEnabled: next }),
      });
      setFeedback({
        text: t("progressSyncSaved", {
          defaultValue: "Progress synchronization preferences saved.",
        }),
        isError: false,
      });
    } catch (err) {
      setPlaybackSyncEnabled(previous);
      setFeedback({
        text: formatApiError(
          err,
          t("progressSyncSaveError", {
            defaultValue: "Could not save progress synchronization settings.",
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
          title={t("progressSyncNav", { defaultValue: "Progress Sync" })}
        />
        <LoadingState />
      </SettingsPageShell>
    );
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("progressSyncNav", { defaultValue: "Progress Sync" })}
        description={t("progressSyncPageDescription", {
          defaultValue:
            "Control how Feylore synchronizes your native reading, listening, and watching positions across your signed-in devices.",
        })}
      />

      <FormSection
        title={t("nativeProgressSyncTitle", {
          defaultValue: "Feylore native progress",
        })}
        description={t("nativeProgressSyncHelp", {
          defaultValue:
            "Changes save automatically. Native progress recording is stored per representation on your Feylore server independently of any external sync adapters.",
        })}
      >
        <SettingsToggleRow
          id="sync-reading-progress"
          label={t("progressSync", {
            defaultValue: "Sync reading progress across devices",
          })}
          description={t("readerProgressSyncDetail", {
            defaultValue:
              "Synchronizes ebook Readium locators and reading resume positions across your signed-in devices. Turning this off also pauses server-side reading progress, activity, and session recording.",
          })}
          checked={readerSyncEnabled}
          disabled={saving}
          onChange={(checked) => void updateReaderSync(checked)}
        />
        <SettingsToggleRow
          id="sync-playback-progress"
          label={t("playbackProgressSync", {
            defaultValue: "Sync listening and watching progress across devices",
          })}
          description={t("playbackProgressSyncDetail", {
            defaultValue:
              "Synchronizes audiobook, podcast, movie, and television playback positions across your signed-in devices. Turning this off pauses server-side playback progress updates.",
          })}
          checked={playbackSyncEnabled}
          disabled={saving}
          onChange={(checked) => void updatePlaybackSync(checked)}
        />
      </FormSection>

      <FormSection
        title={t("externalSyncAdaptersTitle", {
          defaultValue: "External sync adapters",
        })}
        description={t("externalSyncAdaptersHelp", {
          defaultValue:
            "Per-integration sync policies (disabled, import only, export only, or two-way) are managed separately from native progress recording.",
        })}
      >
        <Notice
          tone="info"
          title={t("noExternalSyncAdaptersTitle", {
            defaultValue: "No external sync adapters configured",
          })}
        >
          {t("noExternalSyncAdaptersBody", {
            defaultValue:
              "Your reading and playback progress is recorded locally on Feylore. External device and service adapters will appear here once supported and authorized.",
          })}
        </Notice>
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
