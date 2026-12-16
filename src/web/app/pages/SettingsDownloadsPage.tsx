import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth, usePermission } from "../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { Button } from "../../components/primitives";
import {
  deviceEnabled,
  downloadAccount,
  offlineDownloads,
  setDeviceAccess,
} from "../../downloads/offlineSession";
import { DownloadManager } from "../../downloads/manager";
import styles from "./pages.module.css";
import { ConfirmDialog, FormSection, Notice } from "../../components/ui";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsToggleRow,
} from "../../components/settings/SettingsScaffold";

interface StorageSummary {
  usageBytes: number | null;
  quotaBytes: number | null;
  cachedDownloadsCount: number;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function SettingsDownloadsPage() {
  const { t } = useTranslation("settings");
  const { user } = useAuth();
  const canDownload = usePermission(PERMISSIONS.DOWNLOADS_MANAGE);
  const marker = downloadAccount(user?.id);
  const [offlineAllowed, setOfflineAllowed] = useState(() =>
    deviceEnabled(marker),
  );
  const [storage, setStorage] = useState<StorageSummary>({
    usageBytes: null,
    quotaBytes: null,
    cachedDownloadsCount: 0,
  });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  const loadStorage = useCallback(async () => {
    let usageBytes: number | null = null;
    let quotaBytes: number | null = null;
    try {
      if (navigator.storage?.estimate) {
        const estimate = await navigator.storage.estimate();
        usageBytes = estimate.usage ?? null;
        quotaBytes = estimate.quota ?? null;
      }
    } catch {
      // Storage estimate may be restricted.
    }

    let cachedDownloadsCount = offlineDownloads().length;
    try {
      const manager = new DownloadManager();
      const records = await manager.listDownloads();
      cachedDownloadsCount = records.length;
    } catch {
      // IndexedDB may be unavailable.
    }

    setStorage({ usageBytes, quotaBytes, cachedDownloadsCount });
    setOfflineAllowed(deviceEnabled(downloadAccount(user?.id)));
  }, [user?.id]);

  useEffect(() => {
    void loadStorage();
  }, [loadStorage]);

  function toggleOfflineAccess(enabled: boolean) {
    setMessage(null);
    const updated = setDeviceAccess(downloadAccount(user?.id), enabled);
    if (!updated && enabled) {
      setMessage({
        text: t("downloadsOfflineRequiresDownload", {
          defaultValue:
            "Download at least one item on this device before enabling persistent offline access.",
        }),
        isError: true,
      });
      return;
    }
    setOfflineAllowed(enabled);
    setMessage({
      text: enabled
        ? t("downloadsOfflineEnabled", {
            defaultValue: "Offline playback enabled for this browser.",
          })
        : t("downloadsOfflineDisabled", {
            defaultValue:
              "Persistent offline playback disabled for this browser.",
          }),
      isError: false,
    });
  }

  const [confirmClearOpen, setConfirmClearOpen] = useState(false);

  async function clearLocalCache() {
    setConfirmClearOpen(false);
    setBusy(true);
    setMessage(null);
    try {
      const manager = new DownloadManager();
      const records = await manager.listDownloads();
      for (const record of records) {
        await manager.removeDownload(record.id);
      }
      if (typeof caches !== "undefined") {
        await caches.delete("feylore-downloads").catch(() => {});
      }
      setDeviceAccess(downloadAccount(user?.id), false);
      await loadStorage();
      setMessage({
        text: t("downloadsCacheCleared", {
          defaultValue:
            "Local download cache cleared. Source media on the server was not modified.",
        }),
        isError: false,
      });
    } catch {
      setMessage({
        text: t("downloadsCacheClearError", {
          defaultValue: "Could not clear local download cache.",
        }),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("downloads", { defaultValue: "Downloads & Offline" })}
        description={t("downloadsSettingsHelp", {
          defaultValue:
            "Offline availability and cache settings apply only to this browser on this device. Removing local copies never deletes source files from your library.",
        })}
      />

      {!canDownload && (
        <Notice tone="info">
          {t("downloadsPermissionNotice", {
            defaultValue:
              "Your account does not currently have download management permissions.",
          })}
        </Notice>
      )}

      <FormSection
        title={t("downloadsOfflineAccessHeading", {
          defaultValue: "This device offline access",
        })}
      >
        <SettingsToggleRow
          id="downloads-offline-allowed"
          label={t("downloadsAllowOfflineAfterClose", {
            defaultValue: "Allow offline playback after closing this tab",
          })}
          description={t("downloadsAllowOfflineHelp", {
            defaultValue:
              "Only enable this on personal devices. Signing out automatically clears local offline session markers.",
          })}
          checked={offlineAllowed}
          disabled={!canDownload || busy}
          onChange={(checked) => toggleOfflineAccess(checked)}
        />
      </FormSection>

      <FormSection
        title={t("downloadsLocalStorageHeading", {
          defaultValue: "Local cache & storage",
        })}
        description={t("downloadsOriginStorageNote", {
          defaultValue:
            "Browser-origin storage is an estimate across offline downloads, cached artwork, fonts, and app state on this device.",
        })}
      >
        <ul className={styles.list}>
          <li className={styles.listItem}>
            {t("downloadsCachedItemsCount", {
              defaultValue: "Downloaded offline media items: {{count}}",
              count: storage.cachedDownloadsCount,
            })}
          </li>
          <li className={styles.listItem}>
            {t("downloadsEstimatedUsage", {
              defaultValue:
                "Estimated browser-origin storage: {{used}} of {{quota}}",
              used: formatBytes(storage.usageBytes),
              quota: formatBytes(storage.quotaBytes),
            })}
          </li>
        </ul>
        <div className={styles.settingsActionsRow}>
          <Button
            type="button"
            disabled={busy || storage.cachedDownloadsCount === 0}
            onClick={() => setConfirmClearOpen(true)}
          >
            {t("downloadsClearLocalCache", {
              defaultValue: "Clear local download cache",
            })}
          </Button>
          <Link to="/downloads">
            {t("downloadsOpenQueue", { defaultValue: "Open Downloads" })}
          </Link>
          <Link to="/settings/devices">
            {t("downloadsManageDevices", {
              defaultValue: "Manage registered devices",
            })}
          </Link>
        </div>
      </FormSection>

      <FormSection
        title={t("downloadsPodcastPoliciesHeading", {
          defaultValue: "Podcast auto-download policies",
        })}
      >
        <p className={styles.lead}>
          {t("downloadsPodcastPoliciesHelp", {
            defaultValue:
              "Per-show podcast episode retention limits are configured on each podcast show page and apply to this device.",
          })}
        </p>
      </FormSection>

      {message && (
        <SettingsFeedbackBanner
          message={message.text}
          isError={message.isError}
        />
      )}
      <ConfirmDialog
        open={confirmClearOpen}
        onOpenChange={setConfirmClearOpen}
        title={t("downloadsClearCache", {
          defaultValue: "Clear local download cache",
        })}
        description={t("downloadsClearCacheConfirm", {
          defaultValue:
            "Remove all locally cached offline copies from this browser? Your library files on the server will not be affected.",
        })}
        confirmLabel={t("downloadsClearCache", {
          defaultValue: "Clear local download cache",
        })}
        tone="danger"
        busy={busy}
        onConfirm={clearLocalCache}
      />
    </SettingsPageShell>
  );
}
