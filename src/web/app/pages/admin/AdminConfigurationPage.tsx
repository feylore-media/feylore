import { useAdminDraftGuard } from "./useAdminDraftGuard";
import { AdminInstanceControls } from "./AdminInstanceControls";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../auth-context";
import { useRefreshInstance } from "../../instance-context";
import { PERMISSIONS } from "@shared/permissions";
import type { ApplicationGeneral } from "@shared/application-config";
import { api } from "../../api";
import { Button, Select } from "../../../components/primitives";
import { getThemesForAppearance, themeRegistry } from "../../../theme/registry";
import { MOTION_PROFILES, type MotionProfile } from "../../../motion/registry";
import styles from "../pages.module.css";
import { AdminPresetsSection } from "./AdminPresetsSection";

const LOCALE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "en-GB", label: "English (UK)" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
] as const;

const THEME_OPTIONS = [
  { value: "light", labelKey: "configurationThemeLight" },
  { value: "dark", labelKey: "configurationThemeDark" },
  { value: "system", labelKey: "configurationThemeSystem" },
] as const;

interface AuthMethods {
  internal: boolean;
  oidc: boolean;
  recovery: boolean;
  passwordReset?: boolean;
  oidcLabel?: string;
}

interface OidcDiagnostics {
  providerKey: string;
  issuerUrl: string;
  clientId: string;
  callbackUrl: string;
  scopes: string[];
  autoProvision: boolean;
  allowPrivateIssuer: boolean;
  hasClientSecret: boolean;
  displayName: string | null;
}

interface AdminAuthDiagnostics {
  methods: AuthMethods;
  oidc: OidcDiagnostics | null;
  smtpConfigured: boolean;
}

interface UploadLimits {
  maxUploadBytes: number;
  maxUploadFiles: number;
}

interface PresencePolicy {
  enabled: boolean;
  readingRecencyHours: number;
  playbackDisconnectMinutes: number;
  pausedPlaybackGraceMinutes: number;
}

export function AdminConfigurationPage() {
  const { t } = useTranslation("admin");
  const canRead = usePermission(PERMISSIONS.SYSTEM_SETTINGS_READ);
  const canWrite = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const refreshInstance = useRefreshInstance();
  const [config, setConfig] = useState<ApplicationGeneral | null>(null);
  const [presence, setPresence] = useState<PresencePolicy | null>(null);
  const [authMethods, setAuthMethods] = useState<AuthMethods | null>(null);
  const [oidcDiagnostics, setOidcDiagnostics] =
    useState<OidcDiagnostics | null>(null);
  const [uploadLimits, setUploadLimits] = useState<UploadLimits | null>(null);
  const [savedGeneral, setSavedGeneral] = useState<ApplicationGeneral | null>(
      null,
    ),
    [token, setToken] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!canRead) return;
    void Promise.all([
      api<{ data: ApplicationGeneral; token: string }>(
        "/admin/system/configuration",
      ),
      api<{ data: AdminAuthDiagnostics }>("/admin/system/auth").catch(() =>
        api<{ data: AuthMethods }>("/auth/methods").then((r) => ({
          data: {
            methods: r.data,
            oidc: null,
            smtpConfigured: Boolean(r.data.passwordReset),
          },
        })),
      ),
      api<{ data: UploadLimits }>("/ingest/upload-limits").catch(() => ({
        data: null as UploadLimits | null,
      })),
      api<{ data: PresencePolicy }>("/admin/system/presence").catch(() => ({
        data: null as PresencePolicy | null,
      })),
    ])
      .then(([configRes, authRes, limitsRes, presenceRes]) => {
        setConfig(configRes.data);
        setSavedGeneral(configRes.data);
        setToken(configRes.token);
        setAuthMethods(authRes.data.methods);
        setOidcDiagnostics(authRes.data.oidc);
        setUploadLimits(limitsRes.data);
        setPresence(presenceRes.data);
      })
      .catch(() => setConfig(null));
  }, [canRead]);

  async function save() {
    if (!config || !canWrite) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await api<{ data: ApplicationGeneral; token: string }>(
        "/admin/system/configuration",
        {
          method: "PATCH",
          body: JSON.stringify({ ...config, expectedToken: token }),
        },
      );
      setConfig(res.data);
      setSavedGeneral(res.data);
      setToken(res.token);
      await refreshInstance();
      setMessage(t("configurationSaved"));
    } catch {
      setMessage(t("configurationSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function savePresence() {
    if (!presence || !canWrite) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await api<{ data: PresencePolicy }>(
        "/admin/system/presence",
        {
          method: "PATCH",
          body: JSON.stringify(presence),
        },
      );
      setPresence(res.data);
      setMessage(t("configurationSaved"));
    } catch {
      setMessage(t("configurationSaveFailed"));
    } finally {
      setSaving(false);
    }
  }

  useAdminDraftGuard(JSON.stringify(config) !== JSON.stringify(savedGeneral));
  if (!canRead) {
    return <p>{t("configurationPermissionDenied")}</p>;
  }

  if (!config) return <p>{t("configurationLoading")}</p>;

  return (
    <div>
      <h2 className={styles.adminPageTitle}>{t("configurationTitle")}</h2>
      <p className={styles.adminPageDescription}>
        {t("configurationDescription")}
      </p>

      <AdminPresetsSection />
      <AdminInstanceControls />

      <section className={styles.settingsSection}>
        <h3>{t("configurationGeneralTitle")}</h3>
        <div className={styles.formField}>
          <label htmlFor="displayName">{t("configurationDisplayName")}</label>
          <input
            id="displayName"
            type="text"
            value={config.displayName}
            disabled={!canWrite}
            onChange={(e) =>
              setConfig((prev) =>
                prev ? { ...prev, displayName: e.target.value } : prev,
              )
            }
          />
        </div>
        <div className={styles.formField}>
          <label htmlFor="shelf-nesting-limit">
            {t("configurationShelfNestingLimit", {
              defaultValue: "Maximum Shelf nesting depth (edges)",
            })}
          </label>
          <p className={styles.lead}>
            {t("configurationShelfNestingLimitHelp", {
              defaultValue:
                "Existing relationships are preserved when this limit is lowered.",
            })}
          </p>
          <input
            id="shelf-nesting-limit"
            type="number"
            min={1}
            max={4}
            step={1}
            value={config.shelfNestingLimit}
            disabled={!canWrite}
            onChange={(e) =>
              setConfig((prev) =>
                prev
                  ? { ...prev, shelfNestingLimit: Number(e.target.value) }
                  : prev,
              )
            }
          />
        </div>
        <div className={styles.formField}>
          <label htmlFor="defaultLocale">
            {t("configurationDefaultLocale")}
          </label>
          <select
            id="defaultLocale"
            value={config.defaultLocale}
            disabled={!canWrite}
            onChange={(e) =>
              setConfig((prev) =>
                prev
                  ? {
                      ...prev,
                      defaultLocale: e.target
                        .value as ApplicationGeneral["defaultLocale"],
                    }
                  : prev,
              )
            }
          >
            {LOCALE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className={styles.formField}>
          <label htmlFor="defaultThemeId">
            {t("configurationVisualTheme")}
          </label>
          <Select
            id="defaultThemeId"
            value={config.defaultThemeId}
            disabled={!canWrite}
            onChange={(e) =>
              setConfig((prev) =>
                prev
                  ? {
                      ...prev,
                      defaultThemeId: e.target
                        .value as ApplicationGeneral["defaultThemeId"],
                    }
                  : prev,
              )
            }
          >
            {themeRegistry.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </Select>
        </div>
        <div className={styles.formField}>
          <label htmlFor="defaultDarkThemeId">
            {t("configurationDefaultDarkTheme", {
              defaultValue: "Default dark theme",
            })}
          </label>
          <Select
            id="defaultDarkThemeId"
            value={config.defaultDarkThemeId}
            disabled={!canWrite}
            onChange={(e) =>
              setConfig((prev) =>
                prev
                  ? {
                      ...prev,
                      defaultDarkThemeId: e.target
                        .value as ApplicationGeneral["defaultDarkThemeId"],
                    }
                  : prev,
              )
            }
          >
            {getThemesForAppearance("dark").map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </Select>
        </div>
        <div className={styles.formField}>
          <label htmlFor="defaultLightThemeId">
            {t("configurationDefaultLightTheme", {
              defaultValue: "Default light theme",
            })}
          </label>
          <Select
            id="defaultLightThemeId"
            value={config.defaultLightThemeId}
            disabled={!canWrite}
            onChange={(e) =>
              setConfig((prev) =>
                prev
                  ? {
                      ...prev,
                      defaultLightThemeId: e.target
                        .value as ApplicationGeneral["defaultLightThemeId"],
                    }
                  : prev,
              )
            }
          >
            {getThemesForAppearance("light").map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </Select>
        </div>
        <div className={styles.formField}>
          <label htmlFor="defaultMotionProfile">
            {t("configurationDefaultMotionProfile", {
              defaultValue: "Default motion profile",
            })}
          </label>
          <Select
            id="defaultMotionProfile"
            value={config.defaultMotionProfile}
            disabled={!canWrite}
            onChange={(e) =>
              setConfig((prev) =>
                prev
                  ? {
                      ...prev,
                      defaultMotionProfile: e.target.value as MotionProfile,
                    }
                  : prev,
              )
            }
          >
            {MOTION_PROFILES.map((profile) => (
              <option key={profile} value={profile}>
                {profile.charAt(0).toUpperCase() + profile.slice(1)}
              </option>
            ))}
          </Select>
        </div>
        <div className={styles.formField}>
          <label htmlFor="defaultTheme">{t("configurationDefaultTheme")}</label>
          <Select
            id="defaultTheme"
            value={config.defaultTheme}
            disabled={!canWrite}
            onChange={(e) =>
              setConfig((prev) =>
                prev
                  ? {
                      ...prev,
                      defaultTheme: e.target
                        .value as ApplicationGeneral["defaultTheme"],
                    }
                  : prev,
              )
            }
          >
            {THEME_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.labelKey)}
              </option>
            ))}
          </Select>
        </div>
        {canWrite && (
          <>
            <Button
              type="button"
              variant="primary"
              disabled={saving}
              onClick={() => void save()}
            >
              {t("configurationSave")}
            </Button>
            <Button
              disabled={JSON.stringify(config) === JSON.stringify(savedGeneral)}
              onClick={() => {
                setConfig(savedGeneral);
                setMessage(null);
              }}
            >
              {t("waveA.cancel")}
            </Button>
          </>
        )}
        {message && <p role="status">{message}</p>}
      </section>

      <section className={styles.settingsSection}>
        <h3>{t("presenceTitle", { defaultValue: "Presence" })}</h3>
        <p className={styles.lead}>
          {t("presenceDescription", {
            defaultValue:
              "Native reader/player presence. Reading recency defaults to 48 hours.",
          })}
        </p>
        {presence && (
          <>
            <div className={styles.formField}>
              <label>
                <input
                  type="checkbox"
                  checked={presence.enabled}
                  disabled={!canWrite}
                  onChange={(e) =>
                    setPresence((prev) =>
                      prev ? { ...prev, enabled: e.target.checked } : prev,
                    )
                  }
                />{" "}
                {t("presenceEnabled", { defaultValue: "Presence enabled" })}
              </label>
            </div>
            <div className={styles.formField}>
              <label htmlFor="presence-reading-recency">
                {t("presenceReadingRecency", {
                  defaultValue: "Reading recency (hours)",
                })}
              </label>
              <input
                id="presence-reading-recency"
                type="number"
                min={1}
                max={720}
                value={presence.readingRecencyHours}
                disabled={!canWrite}
                onChange={(e) =>
                  setPresence((prev) =>
                    prev
                      ? { ...prev, readingRecencyHours: Number(e.target.value) }
                      : prev,
                  )
                }
              />
            </div>
            <div className={styles.formField}>
              <label htmlFor="presence-disconnect">
                {t("presenceDisconnect", {
                  defaultValue: "Playback disconnect timeout (minutes)",
                })}
              </label>
              <input
                id="presence-disconnect"
                type="number"
                min={1}
                max={60}
                value={presence.playbackDisconnectMinutes}
                disabled={!canWrite}
                onChange={(e) =>
                  setPresence((prev) =>
                    prev
                      ? {
                          ...prev,
                          playbackDisconnectMinutes: Number(e.target.value),
                        }
                      : prev,
                  )
                }
              />
            </div>
            <div className={styles.formField}>
              <label htmlFor="presence-paused-grace">
                {t("presencePausedGrace", {
                  defaultValue: "Paused playback grace (minutes)",
                })}
              </label>
              <input
                id="presence-paused-grace"
                type="number"
                min={1}
                max={120}
                value={presence.pausedPlaybackGraceMinutes}
                disabled={!canWrite}
                onChange={(e) =>
                  setPresence((prev) =>
                    prev
                      ? {
                          ...prev,
                          pausedPlaybackGraceMinutes: Number(e.target.value),
                        }
                      : prev,
                  )
                }
              />
            </div>
            {canWrite && (
              <Button
                type="button"
                variant="primary"
                disabled={saving}
                onClick={() => void savePresence()}
              >
                {t("configurationSave")}
              </Button>
            )}
          </>
        )}
      </section>

      <section className={styles.settingsSection}>
        <h3>{t("configurationEnvironmentTitle")}</h3>
        <p className={styles.lead}>{t("configurationEnvironmentHelp")}</p>
        <ul className={styles.list}>
          <li className={styles.listItem}>
            {t("configurationAuthInternal")}:{" "}
            {authMethods?.internal
              ? t("configurationEnabled")
              : t("configurationDisabled")}
          </li>
          <li className={styles.listItem}>
            {t("configurationAuthOidc")}:{" "}
            {authMethods?.oidc
              ? (authMethods.oidcLabel ?? t("configurationEnabled"))
              : t("configurationDisabled")}
          </li>
          {oidcDiagnostics && (
            <>
              <li className={styles.listItem}>
                {t("configurationOidcIssuer", { defaultValue: "OIDC issuer" })}:{" "}
                <code>{oidcDiagnostics.issuerUrl}</code>
              </li>
              <li className={styles.listItem}>
                {t("configurationOidcCallback", {
                  defaultValue: "OIDC callback URL",
                })}
                : <code>{oidcDiagnostics.callbackUrl}</code>
              </li>
              <li className={styles.listItem}>
                {t("configurationOidcClientId", {
                  defaultValue: "OIDC client ID",
                })}
                : <code>{oidcDiagnostics.clientId}</code> (
                {oidcDiagnostics.hasClientSecret
                  ? t("configurationOidcConfidential", {
                      defaultValue: "client secret set",
                    })
                  : t("configurationOidcPublic", {
                      defaultValue: "PKCE public client",
                    })}
                )
              </li>
              <li className={styles.listItem}>
                {t("configurationOidcScopes", { defaultValue: "OIDC scopes" })}:{" "}
                <code>{oidcDiagnostics.scopes.join(" ")}</code> ·{" "}
                {t("configurationOidcAutoProvision", {
                  defaultValue: "Auto-provision",
                })}
                :{" "}
                {oidcDiagnostics.autoProvision
                  ? t("configurationEnabled")
                  : t("configurationDisabled")}
              </li>
            </>
          )}
          <li className={styles.listItem}>
            {t("configurationAuthRecovery")}:{" "}
            {authMethods?.recovery
              ? t("configurationEnabled")
              : t("configurationDisabled")}
          </li>
          <li className={styles.listItem}>
            {t("configurationAuthPasswordReset")}:{" "}
            {authMethods?.passwordReset
              ? t("configurationEnabled")
              : t("configurationDisabled")}
          </li>
          {uploadLimits && (
            <li className={styles.listItem}>
              {t("configurationUploadLimits", {
                maxBytes: Math.round(
                  uploadLimits.maxUploadBytes / (1024 * 1024),
                ),
                maxFiles: uploadLimits.maxUploadFiles,
              })}
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
