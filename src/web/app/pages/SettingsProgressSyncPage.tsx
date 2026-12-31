import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import type { PlaybackSettings, ReaderSettings } from "@shared/settings";
import { api, formatApiError } from "../api";
import { Button, Select } from "../../components/primitives";
import { Disclosure, FormSection, Notice, Tag } from "../../components/ui";
import { LoadingState } from "../../components/states";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsRow,
  SettingsToggleRow,
} from "../../components/settings/SettingsScaffold";

interface SyncAdapterDescriptor {
  key: string;
  name: string;
  authMechanism: string;
  domains: string[];
  supportedDirections: string[];
  capabilities: string[];
  verificationTier: string;
  notes: string;
}

interface SyncPolicyRow {
  id: string;
  adapterKey: string;
  category: string;
  direction: string;
  lastSyncedAt: string | null;
  lastError: string | null;
}

interface SyncConflictRow {
  id: string;
  adapterKey: string;
  workType: string;
  workId: string;
  serverSnapshotJson?: Record<string, unknown> | null;
  externalSnapshotJson?: Record<string, unknown> | null;
  reason?: string;
  detectedAt: string;
}

function snapshotPercent(snap?: Record<string, unknown> | null): string {
  if (!snap) return "?";
  const loc = snap.locations as Record<string, unknown> | undefined;
  const tp =
    typeof snap.totalProgression === "number"
      ? snap.totalProgression
      : typeof loc?.totalProgression === "number"
        ? loc.totalProgression
        : null;
  return tp !== null ? String(Math.round(tp * 100)) : "?";
}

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
  const [adapters, setAdapters] = useState<SyncAdapterDescriptor[]>([]);
  const [policies, setPolicies] = useState<SyncPolicyRow[]>([]);
  const [conflicts, setConflicts] = useState<SyncConflictRow[]>([]);
  const [feedback, setFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      api<{ data: ReaderSettings }>("/settings/reader"),
      api<{ data: PlaybackSettings }>("/settings/playback"),
      api<{ data: SyncAdapterDescriptor[] }>("/progress-sync/adapters"),
      api<{ data: SyncPolicyRow[] }>("/progress-sync/policies"),
      api<{ data: SyncConflictRow[] }>("/progress-sync/conflicts"),
    ])
      .then(([readerRes, playbackRes, adapterRes, policyRes, conflictRes]) => {
        if (!active) return;
        setReaderSyncEnabled(readerRes.data.progressSyncEnabled);
        setPlaybackSyncEnabled(playbackRes.data.progressSyncEnabled);
        setAdapters(Array.isArray(adapterRes.data) ? adapterRes.data : []);
        setPolicies(Array.isArray(policyRes.data) ? policyRes.data : []);
        setConflicts(Array.isArray(conflictRes.data) ? conflictRes.data : []);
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

  async function updateAdapterDirection(adapterKey: string, direction: string) {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api<{ data: SyncPolicyRow }>(
        "/progress-sync/policies",
        {
          method: "PUT",
          body: JSON.stringify({
            adapterKey,
            category: "progress",
            direction,
          }),
        },
      );
      setPolicies((prev) => {
        const next = prev.filter(
          (p) => !(p.adapterKey === adapterKey && p.category === "progress"),
        );
        next.push(res.data);
        return next;
      });
      setFeedback({
        text: `Updated ${adapterKey} synchronization policy to ${direction}.`,
        isError: false,
      });
    } catch (err) {
      setFeedback({
        text: formatApiError(err, "Could not update adapter policy."),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  async function resolveConflict(
    conflictId: string,
    resolution: "resolved_server" | "resolved_external",
  ) {
    setSaving(true);
    setFeedback(null);
    try {
      await api(`/progress-sync/conflicts/${conflictId}/resolve`, {
        method: "POST",
        body: JSON.stringify({ resolution }),
      });
      setConflicts((prev) => prev.filter((c) => c.id !== conflictId));
      setFeedback({ text: "Conflict resolved.", isError: false });
    } catch (err) {
      setFeedback({
        text: formatApiError(err, "Could not resolve conflict."),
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
            "Per-integration sync policies (disabled, import only, export only, or two-way) are managed separately from native progress recording. Revocable app credentials for KOReader, OPDS, and gPodder are managed under Connections.",
        })}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "flex-end",
            marginBottom: "var(--space-2)",
          }}
        >
          <Link to="/settings/connections">Manage app credentials &rarr;</Link>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-3)",
          }}
        >
          {adapters.map((adapter) => {
            const policy = policies.find(
              (p) => p.adapterKey === adapter.key && p.category === "progress",
            );
            const currentDir =
              policy?.direction ??
              (adapter.supportedDirections.includes("bidirectional")
                ? "bidirectional"
                : (adapter.supportedDirections[0] ?? "disabled"));
            const isUnimplemented =
              adapter.verificationTier === "unimplemented";

            return (
              <SettingsRow
                key={adapter.key}
                label={adapter.name}
                description={adapter.notes}
              >
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "var(--space-2)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "var(--space-2)",
                      flexWrap: "wrap",
                    }}
                  >
                    <Tag role={isUnimplemented ? "warning" : "neutral"}>
                      {adapter.verificationTier.replaceAll("_", " ")}
                    </Tag>
                    {adapter.supportedDirections.length > 1 &&
                    !isUnimplemented ? (
                      <Select
                        aria-label={`${adapter.name} sync direction`}
                        value={currentDir}
                        disabled={saving}
                        onChange={(e) =>
                          void updateAdapterDirection(
                            adapter.key,
                            e.target.value,
                          )
                        }
                      >
                        {adapter.supportedDirections.map((dir) => (
                          <option key={dir} value={dir}>
                            {dir.replaceAll("_", " ")}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Tag role="neutral">
                        {currentDir.replaceAll("_", " ")}
                      </Tag>
                    )}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      gap: "var(--space-2)",
                      flexWrap: "wrap",
                      fontSize: "var(--font-size-xs)",
                      color: "var(--color-text-muted)",
                    }}
                  >
                    <span>Domains: {adapter.domains.join(", ")}</span>
                    {adapter.capabilities.length > 0 ? (
                      <span>Categories: {adapter.capabilities.join(", ")}</span>
                    ) : null}
                    {policy?.lastSyncedAt ? (
                      <span>
                        Last sync:{" "}
                        {new Date(policy.lastSyncedAt).toLocaleString()}
                      </span>
                    ) : null}
                    {policy?.lastError ? (
                      <span style={{ color: "var(--color-danger)" }}>
                        Error: {policy.lastError}
                      </span>
                    ) : null}
                  </div>
                </div>
              </SettingsRow>
            );
          })}
        </div>

        {conflicts.length > 0 ? (
          <div
            style={{
              marginTop: "var(--space-4)",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-2)",
            }}
          >
            <strong>Pending sync conflicts ({conflicts.length})</strong>
            {conflicts.map((c) => (
              <Notice key={c.id} tone="warning">
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "var(--space-2)",
                    flexWrap: "wrap",
                  }}
                >
                  <span>
                    {c.adapterKey} · {c.workType} {c.workId} — Local:{" "}
                    {snapshotPercent(c.serverSnapshotJson)}% vs Remote:{" "}
                    {snapshotPercent(c.externalSnapshotJson)}%
                  </span>
                  <div style={{ display: "flex", gap: "var(--space-2)" }}>
                    <Button
                      size="sm"
                      variant="default"
                      disabled={saving}
                      onClick={() =>
                        void resolveConflict(c.id, "resolved_server")
                      }
                    >
                      Keep local
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={saving}
                      onClick={() =>
                        void resolveConflict(c.id, "resolved_external")
                      }
                    >
                      Accept remote
                    </Button>
                  </div>
                </div>
              </Notice>
            ))}
          </div>
        ) : null}

        <div style={{ marginTop: "var(--space-3)" }}>
          <Disclosure title="Advanced locator & synchronization diagnostics">
            <p
              style={{
                margin: 0,
                fontSize: "var(--font-size-xs)",
                color: "var(--color-text-muted)",
              }}
            >
              Feylore stores canonical Readium Locators and Storyteller URI
              fragments per representation. External adapters (KOReader
              XPointer, OPDS Progression, gPodder temporal actions) translate at
              the adapter boundary without overwriting exact native positions
              when mapping quality is approximate.
            </p>
          </Disclosure>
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
