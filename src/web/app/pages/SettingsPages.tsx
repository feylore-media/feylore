import { Navigate, NavLink, Outlet, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useThemeContext } from "../../theme/ThemeProvider";
import { themeRegistry, resolveThemeIdentity } from "../../theme/registry";
import {
  clearCachedVisualThemeId,
  setCachedVisualThemeId,
} from "../../theme/appearanceCache";
import { notifyApplicationFontChanged } from "../../fonts/font-events";
import { useInstance } from "../instance-context";
import { useEffect, useState, useCallback } from "react";
import {
  api,
  fetchSelfProfile,
  formatApiError,
  type SelfUserProfile,
} from "../api";
import { Link } from "react-router";
import { userProfilePath } from "../../routes/paths";
import { Button, Input, Select, TextArea } from "../../components/primitives";
import { EmptyState } from "../../components/states";
import {
  ConfirmDialog,
  Disclosure,
  FileTriggerButton,
  FormField,
  FormSection,
  StatusIndicator,
} from "../../components/ui";
import { SETTINGS_NAV_GROUPS } from "../../components/settings/settings-nav";
import {
  SettingsDirectory,
  SettingsFeedbackBanner,
  SettingsInheritanceRow,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsRow,
} from "../../components/settings/SettingsScaffold";
import { AvatarCropDialog, UserAvatar } from "../../components/users";
import { FontPicker } from "../../fonts/FontPicker";
import type { FontSelection } from "../../fonts/types";
import styles from "./pages.module.css";
import settingsUiStyles from "../../components/settings/settings.module.css";
import { useAuth, useAnyPermission, usePermission } from "../auth-context";
import { ADMIN_AREA_PERMISSIONS, PERMISSIONS } from "@shared/permissions";
import { normalizeUsername, validateUsername } from "@shared/username";
import { useAnimationPolicy } from "../../animation/useAnimationPolicy";
import type { AnimationPreference } from "@shared/settings";
import {
  clearStoredDeviceId,
  getStoredDeviceId,
  setStoredDeviceId,
} from "../device-storage";

export function SettingsIndexRoute() {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 767px)").matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const onChange = () => setIsMobile(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  if (isMobile) {
    return <SettingsDirectory />;
  }
  return <Navigate to="/settings/account" replace />;
}

export function SettingsLayout() {
  const { t } = useTranslation(["settings", "common"]);

  return (
    <div className={styles.settingsShell}>
      <nav className={styles.settingsSidebar} aria-label={t("common:settings")}>
        <div className={styles.settingsSidebarTitle}>
          {t("common:settings")}
        </div>
        {SETTINGS_NAV_GROUPS.map((group) => (
          <div key={group.key} className={styles.settingsNavGroup}>
            <h3 className={styles.settingsNavGroupTitle}>
              {t(`settings:${group.key}`, { defaultValue: group.defaultLabel })}
            </h3>
            {group.items.map((item) => (
              <NavLink
                key={item.key}
                to={item.to}
                end
                className={({ isActive }) =>
                  isActive ? styles.settingsNavActive : undefined
                }
              >
                {t(`settings:${item.key}`, { defaultValue: item.defaultLabel })}
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <div className={styles.settingsContent}>
        <Outlet />
      </div>
    </div>
  );
}

export function SettingsAppearancePage() {
  const { t } = useTranslation(["settings", "fonts"]);
  const { preference, setPreference, setThemeId } = useThemeContext();
  const { animationPreference, animationPreferenceLoaded, setUserPreference } =
    useAnimationPolicy();
  const { defaultThemeId, defaultTheme, animationsEnabled } = useInstance();
  const [identity, setIdentity] = useState<string | null>(null);
  const [identityLoading, setIdentityLoading] = useState(true);
  const { user, refresh } = useAuth();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);
  const [fontFamilyId, setFontFamilyId] = useState<string | null>(null);
  const [fontMessage, setFontMessage] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void api<{
      data: { themeId: string | null; applicationFontFamilyId?: string | null };
    }>("/settings/appearance")
      .then(({ data }) => {
        if (active) {
          setIdentity(data.themeId);
          setFontFamilyId(data.applicationFontFamilyId ?? null);
        }
      })
      .catch(() => {
        if (active) {
          setMessage({
            text: t("settings:appearanceSaveError"),
            isError: true,
          });
        }
      })
      .finally(() => {
        if (active) setIdentityLoading(false);
      });
    return () => {
      active = false;
    };
  }, [t]);

  async function onIdentityChange(next: string | null) {
    setSaving(true);
    setMessage(null);
    try {
      const result = await api<{ data: { themeId: string | null } }>(
        "/settings/appearance",
        { method: "PATCH", body: JSON.stringify({ themeId: next }) },
      );
      setIdentity(result.data.themeId);
      if (user) {
        if (result.data.themeId) {
          setCachedVisualThemeId(user.id, result.data.themeId);
        } else {
          clearCachedVisualThemeId(user.id);
        }
      }
      setThemeId(resolveThemeIdentity(result.data.themeId, defaultThemeId).id);
      setMessage({ text: t("appearanceSaved"), isError: false });
    } catch (err) {
      setMessage({
        text: formatApiError(err, t("appearanceSaveError")),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  async function onThemeChange(next: "light" | "dark" | "system") {
    const previous = preference;
    setPreference(next);
    setSaving(true);
    setMessage(null);
    try {
      await api("/settings/appearance", {
        method: "PATCH",
        body: JSON.stringify({ theme: next }),
      });
      await refresh();
      setMessage({
        text: t("appearanceSaved", { defaultValue: "Appearance saved." }),
        isError: false,
      });
    } catch (err) {
      setPreference(previous);
      setMessage({
        text: formatApiError(
          err,
          t("appearanceSaveError", {
            defaultValue: "Could not save appearance.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  async function onAnimationPreferenceChange(next: AnimationPreference) {
    setSaving(true);
    setMessage(null);
    try {
      const result = await api<{
        data: { animationPreference: AnimationPreference };
      }>("/settings/appearance", {
        method: "PATCH",
        body: JSON.stringify({ animationPreference: next }),
      });
      setUserPreference(result.data.animationPreference);
      setMessage({ text: t("appearanceSaved"), isError: false });
    } catch (err) {
      setMessage({
        text: formatApiError(err, t("appearanceSaveError")),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  async function onFontChange(selection: FontSelection) {
    const previous = fontFamilyId;
    setFontFamilyId(selection.familyId);
    setSaving(true);
    setFontMessage(null);
    try {
      await api("/settings/appearance", {
        method: "PATCH",
        body: JSON.stringify({
          applicationFontFamilyId: selection.familyId,
        }),
      });
      notifyApplicationFontChanged();
      setFontMessage({ text: t("fonts:fontSaved"), isError: false });
    } catch (err) {
      setFontFamilyId(previous);
      setFontMessage({
        text: formatApiError(err, t("fonts:fontSaveError")),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  const resolvedInstanceThemeId = resolveThemeIdentity(null, defaultThemeId).id;
  const instanceThemeName =
    themeRegistry.find((entry) => entry.id === resolvedInstanceThemeId)?.name ??
    resolvedInstanceThemeId;

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("settings:appearance")}
        description={t("appearancePersonalScope", {
          defaultValue:
            "These appearance settings apply only to your account. Instance defaults are configured by an administrator ({{theme}}, {{mode}}).",
          theme: instanceThemeName,
          mode: defaultTheme,
        })}
      />
      <FormSection
        title={t("colorModeTitle", { defaultValue: "Color mode" })}
        description={t("colorModeHelp", {
          defaultValue:
            "Choose light, dark, or match your device. Color mode applies independently of your visual theme.",
        })}
      >
        <div
          className={settingsUiStyles.choiceGrid}
          role="group"
          aria-label={t("theme")}
        >
          {(
            [
              {
                value: "system",
                label: t("themeSystem"),
                meta: t("colorModeSystemMeta", {
                  defaultValue: "Matches OS",
                }),
                swatchClass: settingsUiStyles.previewModeSystem,
              },
              {
                value: "light",
                label: t("themeLight"),
                meta: t("colorModeLightMeta", { defaultValue: "Paper light" }),
                swatchClass: settingsUiStyles.previewModeLight,
              },
              {
                value: "dark",
                label: t("themeDark"),
                meta: t("colorModeDarkMeta", { defaultValue: "Dark-first" }),
                swatchClass: settingsUiStyles.previewModeDark,
              },
            ] as const
          ).map((opt) => {
            const selected = preference === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                data-color-mode={opt.value}
                aria-pressed={selected}
                disabled={saving}
                className={`${settingsUiStyles.choiceCard} ${
                  selected ? settingsUiStyles.choiceCardSelected : ""
                }`}
                onClick={() => void onThemeChange(opt.value)}
              >
                <div
                  className={`${settingsUiStyles.themeSwatch} ${opt.swatchClass}`}
                  aria-hidden="true"
                >
                  <span style={{ fontSize: "0.875rem", fontWeight: 600 }}>
                    Aa
                  </span>
                  <span
                    className={settingsUiStyles.themeSwatchAccent}
                    style={{
                      background: "var(--preview-accent, var(--color-accent))",
                    }}
                  />
                </div>
                <span className={settingsUiStyles.choiceLabel}>
                  {opt.label}
                </span>
                <span className={settingsUiStyles.choiceMeta}>{opt.meta}</span>
              </button>
            );
          })}
        </div>
      </FormSection>

      <FormSection
        title={t("visualTheme")}
        description={t("visualThemeHelp", {
          defaultValue:
            "Select a visual theme or follow your instance default ({{theme}}).",
          theme: instanceThemeName,
        })}
      >
        <SettingsInheritanceRow
          isOverridden={identity !== null && identity !== ""}
          disabled={saving || identityLoading}
          onReset={() => void onIdentityChange(null)}
        />
        <div
          className={settingsUiStyles.choiceGrid}
          role="group"
          aria-label={t("visualTheme")}
        >
          <button
            type="button"
            data-visual-theme-id=""
            aria-pressed={!identity}
            disabled={saving || identityLoading}
            className={`${settingsUiStyles.choiceCard} ${
              !identity ? settingsUiStyles.choiceCardSelected : ""
            }`}
            onClick={() => void onIdentityChange(null)}
          >
            <div
              className={settingsUiStyles.themeSwatch}
              style={{
                background: "var(--color-surface-muted)",
                color: "var(--color-ink)",
              }}
              aria-hidden="true"
            >
              <span className={settingsUiStyles.choiceMeta}>
                {instanceThemeName}
              </span>
              <span
                className={settingsUiStyles.themeSwatchAccent}
                style={{ background: "var(--color-accent)" }}
              />
            </div>
            <span className={settingsUiStyles.choiceLabel}>
              {t("followInstanceTheme")}
            </span>
            <span className={settingsUiStyles.choiceMeta}>
              {instanceThemeName}
            </span>
          </button>
          {themeRegistry.map((entry) => {
            const selected = identity === entry.id;
            const paper = entry.tokens["--color-paper"] ?? "var(--color-paper)";
            const text = entry.tokens["--color-text"] ?? "var(--color-ink)";
            const accent =
              entry.tokens["--color-accent"] ?? "var(--color-accent)";
            return (
              <button
                key={entry.id}
                type="button"
                data-visual-theme-id={entry.id}
                aria-pressed={selected}
                disabled={saving || identityLoading}
                className={`${settingsUiStyles.choiceCard} ${
                  selected ? settingsUiStyles.choiceCardSelected : ""
                }`}
                onClick={() => void onIdentityChange(entry.id)}
              >
                <div
                  className={settingsUiStyles.themeSwatch}
                  style={{ background: paper, color: text }}
                  aria-hidden="true"
                >
                  <span style={{ fontSize: "0.875rem", fontWeight: 600 }}>
                    Aa
                  </span>
                  <span
                    className={settingsUiStyles.themeSwatchAccent}
                    style={{ background: accent }}
                  />
                </div>
                <span className={settingsUiStyles.choiceLabel}>
                  {entry.name}
                </span>
              </button>
            );
          })}
        </div>
      </FormSection>

      <FormSection
        title={t("motionAndInterfaceTitle", {
          defaultValue: "Motion & interface",
        })}
        description={t("motionAndInterfaceHelp", {
          defaultValue:
            "Animation preference inherits from the instance and your system reduced-motion setting.",
        })}
      >
        <SettingsInheritanceRow
          isOverridden={animationPreference === "reduced"}
          inheritedLabel={t("followingInstancePolicy", {
            defaultValue: "Following instance policy",
          })}
          overrideLabel={t("reducedMotionOverride", {
            defaultValue: "Reduced animations",
          })}
          disabled={saving || !animationPreferenceLoaded}
          onReset={() => void onAnimationPreferenceChange("follow-instance")}
        />
        <FormField
          label={t("animationPreference")}
          htmlFor="animation-preference"
          description={`${t("settings:animationPreferenceHelp")}${
            !animationsEnabled
              ? ` ${t("instanceAnimationsDisabledNote", {
                  defaultValue:
                    "Decorative animations are currently disabled instance-wide by an administrator.",
                })}`
              : ""
          }`}
        >
          <Select
            id="animation-preference"
            value={animationPreference}
            disabled={saving || !animationPreferenceLoaded}
            onChange={(e) => {
              const value = e.target.value;
              if (value === "follow-instance" || value === "reduced") {
                void onAnimationPreferenceChange(value);
              }
            }}
          >
            <option value="follow-instance">
              {t("animationPreferenceFollowInstance")}
            </option>
            <option value="reduced">{t("animationPreferenceReduced")}</option>
          </Select>
        </FormField>
        <p className={styles.lead}>
          {t("libraryViewCrossLink", {
            defaultValue:
              "Library grid/list density and default sort order are under ",
          })}
          <Link to="/settings/library">{t("libraryView")}</Link>.
        </p>
        {message && (
          <SettingsFeedbackBanner
            message={message.text}
            isError={message.isError}
          />
        )}
      </FormSection>

      <FormSection
        title={t("fonts:fontSection")}
        description={t("fonts:fontSectionHelp")}
      >
        <SettingsInheritanceRow
          isOverridden={fontFamilyId !== null}
          disabled={saving || identityLoading}
          onReset={() =>
            void onFontChange({
              familyId: null,
              cssFamily: null,
              displayLabel: null,
            })
          }
        />
        <FormField label={t("fonts:applicationFont")} htmlFor="app-font">
          <FontPicker
            id="app-font"
            value={fontFamilyId}
            onChange={(sel) => void onFontChange(sel)}
            disabled={saving || identityLoading}
          />
        </FormField>
        <PersonalFontUploads />
        {fontMessage && (
          <SettingsFeedbackBanner
            message={fontMessage.text}
            isError={fontMessage.isError}
          />
        )}
      </FormSection>
    </SettingsPageShell>
  );
}

function PersonalFontUploads() {
  const { t } = useTranslation("fonts");
  const canUpload = usePermission(PERMISSIONS.FONTS_UPLOAD);
  const canManage = usePermission(PERMISSIONS.FONTS_MANAGE);
  const [contributions, setContributions] = useState<
    Array<{ id: string; faceId: string; createdAt: string }>
  >([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRemoveFontId, setConfirmRemoveFontId] = useState<string | null>(
    null,
  );

  const reload = useCallback(async () => {
    try {
      const { data } = await api<{
        data: Array<{ id: string; faceId: string; createdAt: string }>;
      }>("/fonts/my-contributions");
      setContributions(data);
    } catch {
      setContributions([]);
    }
  }, []);

  useEffect(() => {
    if (canUpload || canManage) void reload();
  }, [canUpload, canManage, reload]);

  if (!canUpload && !canManage) return null;

  async function onUpload(files: FileList) {
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      for (const file of files) form.append("files", file);
      await api("/fonts/uploads", { method: "POST", body: form });
      setMessage(t("uploadSuccess"));
      await reload();
    } catch {
      setMessage(t("uploadError"));
    } finally {
      setBusy(false);
    }
  }

  async function onRemove(id: string) {
    setConfirmRemoveFontId(null);
    setBusy(true);
    setMessage(null);
    try {
      await api(`/fonts/my-contributions/${id}`, { method: "DELETE" });
      setMessage(t("fontRemoved"));
      await reload();
    } catch {
      setMessage(t("uploadError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormSection title={t("myUploads")} description={t("uploadFontHelp")}>
      <p className={styles.lead}>{t("licensingGuidance")}</p>
      <FileTriggerButton
        label={t("uploadFont")}
        acceptedFileTypes={[".woff2", ".woff", ".ttf", ".otf"]}
        allowsMultiple
        isDisabled={busy}
        onSelect={(files) => {
          if (files?.length) void onUpload(files);
        }}
      />
      {contributions.length === 0 ? (
        <EmptyState compact title={t("noUploads")} />
      ) : (
        <ul>
          {contributions.map((item) => (
            <li key={item.id}>
              <span>{new Date(item.createdAt).toLocaleString()}</span>{" "}
              <Button
                type="button"
                disabled={busy}
                onClick={() => setConfirmRemoveFontId(item.id)}
              >
                {t("removeFont")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {message && <SettingsFeedbackBanner message={message} />}
      <ConfirmDialog
        open={confirmRemoveFontId !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRemoveFontId(null);
        }}
        title={t("removeFont")}
        description={t("removeFontConfirm")}
        confirmLabel={t("removeFont")}
        tone="danger"
        busy={busy}
        onConfirm={() => {
          if (confirmRemoveFontId) void onRemove(confirmRemoveFontId);
        }}
      />
    </FormSection>
  );
}

export function SettingsPrivacyPage() {
  const { t } = useTranslation("settings");
  const queryClient = useQueryClient();
  type ActivityLevel = "private" | "friends" | "public";
  type AudienceLevel = "public" | "members" | "private";
  const [activityVisibility, setActivityVisibility] =
    useState<ActivityLevel>("private");
  const [profileVisibility, setProfileVisibility] =
    useState<AudienceLevel>("public");
  const [statsVisibility, setStatsVisibility] =
    useState<AudienceLevel>("private");
  const [ratingsVisibility, setRatingsVisibility] =
    useState<AudienceLevel>("private");
  const [historyVisibility, setHistoryVisibility] =
    useState<AudienceLevel>("private");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    void api<{
      data: {
        activityVisibility: ActivityLevel;
        profileVisibility: AudienceLevel;
        statsVisibility: AudienceLevel;
        ratingsVisibility: AudienceLevel;
        historyVisibility: AudienceLevel;
      };
    }>("/settings/privacy")
      .then((privacyRes) => {
        setActivityVisibility(privacyRes.data.activityVisibility);
        setProfileVisibility(privacyRes.data.profileVisibility);
        setStatsVisibility(privacyRes.data.statsVisibility ?? "private");
        setRatingsVisibility(privacyRes.data.ratingsVisibility ?? "private");
        setHistoryVisibility(privacyRes.data.historyVisibility ?? "private");
      })
      .catch((err) => {
        setMessage({
          text: formatApiError(
            err,
            t("privacyLoadError", {
              defaultValue: "Could not load privacy settings.",
            }),
          ),
          isError: true,
        });
      })
      .finally(() => setLoading(false));
  }, [t]);

  async function patchPrivacy(
    patch: Partial<{
      activityVisibility: ActivityLevel;
      profileVisibility: AudienceLevel;
      statsVisibility: AudienceLevel;
      ratingsVisibility: AudienceLevel;
      historyVisibility: AudienceLevel;
    }>,
    rollback: () => void,
  ) {
    setSaving(true);
    setMessage(null);
    try {
      await api("/settings/privacy", {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      void queryClient.invalidateQueries();
      setMessage({
        text: t("privacySaved", { defaultValue: "Privacy settings saved." }),
        isError: false,
      });
    } catch (err) {
      rollback();
      setMessage({
        text: formatApiError(
          err,
          t("privacySaveError", {
            defaultValue: "Could not save privacy settings.",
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
        <SettingsPageHeader title={t("privacy")} />
        <p>{t("loading", { defaultValue: "Loading…" })}</p>
      </SettingsPageShell>
    );
  }

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("privacy")}
        description={t("privacyPageDescription", {
          defaultValue:
            "Choose who on this Feylore instance can see your profile, statistics, ratings, and history.",
        })}
      />
      <FormSection
        title={t("profileAndDisclosureTitle", {
          defaultValue: "Profile & library visibility",
        })}
        description={t("privacyProfileHelp")}
      >
        <FormField
          label={t("profileVisibility")}
          htmlFor="profile-visibility-authoritative"
        >
          <Select
            id="profile-visibility-authoritative"
            value={profileVisibility}
            disabled={saving}
            onChange={(e) => {
              const prev = profileVisibility;
              const next = e.target.value as AudienceLevel;
              setProfileVisibility(next);
              void patchPrivacy({ profileVisibility: next }, () =>
                setProfileVisibility(prev),
              );
            }}
          >
            <option value="public">
              {t("audienceInstanceMembers", {
                defaultValue: "Instance members",
              })}
            </option>
            <option value="members">
              {t("audienceSharedClubs", {
                defaultValue: "Shared club members",
              })}
            </option>
            <option value="private">
              {t("audienceOnlyMe", { defaultValue: "Only me" })}
            </option>
          </Select>
        </FormField>
        <FormField
          label={t("statsVisibility", {
            defaultValue: "Statistics visibility",
          })}
          htmlFor="stats-visibility"
        >
          <Select
            id="stats-visibility"
            value={statsVisibility}
            disabled={saving}
            onChange={(e) => {
              const prev = statsVisibility;
              const next = e.target.value as AudienceLevel;
              setStatsVisibility(next);
              void patchPrivacy({ statsVisibility: next }, () =>
                setStatsVisibility(prev),
              );
            }}
          >
            <option value="public">
              {t("audienceInstanceMembers", {
                defaultValue: "Instance members",
              })}
            </option>
            <option value="members">
              {t("audienceSharedClubs", {
                defaultValue: "Shared club members",
              })}
            </option>
            <option value="private">
              {t("audienceOnlyMe", { defaultValue: "Only me" })}
            </option>
          </Select>
        </FormField>
        <FormField
          label={t("ratingsVisibility", {
            defaultValue: "Ratings & reviews visibility",
          })}
          htmlFor="ratings-visibility"
        >
          <Select
            id="ratings-visibility"
            value={ratingsVisibility}
            disabled={saving}
            onChange={(e) => {
              const prev = ratingsVisibility;
              const next = e.target.value as AudienceLevel;
              setRatingsVisibility(next);
              void patchPrivacy({ ratingsVisibility: next }, () =>
                setRatingsVisibility(prev),
              );
            }}
          >
            <option value="public">
              {t("audienceInstanceMembers", {
                defaultValue: "Instance members",
              })}
            </option>
            <option value="members">
              {t("audienceSharedClubs", {
                defaultValue: "Shared club members",
              })}
            </option>
            <option value="private">
              {t("audienceOnlyMe", { defaultValue: "Only me" })}
            </option>
          </Select>
        </FormField>
        <FormField
          label={t("historyVisibility", {
            defaultValue: "Reading & playback history visibility",
          })}
          htmlFor="history-visibility"
          description={t("privacyDisclosureHelp")}
        >
          <Select
            id="history-visibility"
            value={historyVisibility}
            disabled={saving}
            onChange={(e) => {
              const prev = historyVisibility;
              const next = e.target.value as AudienceLevel;
              setHistoryVisibility(next);
              void patchPrivacy({ historyVisibility: next }, () =>
                setHistoryVisibility(prev),
              );
            }}
          >
            <option value="public">
              {t("audienceInstanceMembers", {
                defaultValue: "Instance members",
              })}
            </option>
            <option value="members">
              {t("audienceSharedClubs", {
                defaultValue: "Shared club members",
              })}
            </option>
            <option value="private">
              {t("audienceOnlyMe", { defaultValue: "Only me" })}
            </option>
          </Select>
        </FormField>
      </FormSection>

      <FormSection
        title={t("activityVisibility")}
        description={t("privacyActivityHelp")}
      >
        <FormField
          label={t("activityVisibility")}
          htmlFor="activity-visibility"
        >
          <Select
            id="activity-visibility"
            value={activityVisibility}
            disabled={saving}
            onChange={(e) => {
              const prev = activityVisibility;
              const next = e.target.value as ActivityLevel;
              setActivityVisibility(next);
              void patchPrivacy({ activityVisibility: next }, () =>
                setActivityVisibility(prev),
              );
            }}
          >
            <option value="private">{t("activityVisibilityPrivate")}</option>
            <option value="friends">{t("activityVisibilityFriends")}</option>
            <option value="public">{t("activityVisibilityPublic")}</option>
          </Select>
        </FormField>
        <p className={styles.lead}>
          {t("activityStatusCrossLink", {
            defaultValue:
              "Online availability, custom status, and live reading/playback presence are configured under ",
          })}
          <Link to="/settings/activity-status">
            {t("activityStatus", { defaultValue: "Activity & Status" })}
          </Link>
          .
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

interface StatusFeedback {
  text: string;
  isError: boolean;
}

export function SettingsAccountPage() {
  const { t } = useTranslation(["settings", "auth"]);
  const { user, refresh } = useAuth();
  const canAdmin = useAnyPermission(ADMIN_AREA_PERMISSIONS);

  const [profile, setProfile] = useState<SelfUserProfile | null>(null);
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>();
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [avatarDialogError, setAvatarDialogError] = useState<string | null>(
    null,
  );

  const [profileMessage, setProfileMessage] = useState<StatusFeedback | null>(
    null,
  );
  const [usernameMessage, setUsernameMessage] = useState<StatusFeedback | null>(
    null,
  );

  const [profileLoading, setProfileLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingUsername, setSavingUsername] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);

  const applySelfProfile = useCallback((next: SelfUserProfile) => {
    setProfile(next);
    setDisplayName(next.displayName);
    setUsername(next.username);
    setBio(next.bio ?? "");
    setAvatarUrl(next.avatarUrl);
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      const res = await fetchSelfProfile();
      applySelfProfile(res.data);
    } catch (err) {
      setProfile(null);
      setProfileMessage({
        text: formatApiError(
          err,
          t("profileLoadError", { defaultValue: "Could not load profile." }),
        ),
        isError: true,
      });
    } finally {
      setProfileLoading(false);
    }
  }, [applySelfProfile, t]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setProfileMessage({
        text: t("displayNameRequired", {
          defaultValue: "Display name cannot be empty.",
        }),
        isError: true,
      });
      return;
    }
    if (trimmedName.length > 100) {
      setProfileMessage({
        text: t("displayNameTooLong", {
          defaultValue: "Display name must be 100 characters or fewer.",
        }),
        isError: true,
      });
      return;
    }
    if (bio.length > 500) {
      setProfileMessage({
        text: t("bioTooLong", {
          defaultValue: "Bio must be 500 characters or fewer.",
        }),
        isError: true,
      });
      return;
    }

    setSavingProfile(true);
    setProfileMessage(null);
    try {
      const res = await api<{
        data: { profile: SelfUserProfile };
      }>("/auth/me", {
        method: "PATCH",
        body: JSON.stringify({
          displayName: trimmedName,
          bio: bio.trim() || null,
        }),
      });
      applySelfProfile(res.data.profile);
      await refresh();
      setProfileMessage({
        text: t("profileSaved", { defaultValue: "Profile updated." }),
        isError: false,
      });
    } catch (err) {
      setProfileMessage({
        text: formatApiError(
          err,
          t("profileSaveError", { defaultValue: "Could not save profile." }),
        ),
        isError: true,
      });
    } finally {
      setSavingProfile(false);
    }
  }

  async function saveUsername(e: React.FormEvent) {
    e.preventDefault();
    const normalized = normalizeUsername(username);
    const current = normalizeUsername(
      profile?.username ?? user?.username ?? "",
    );
    if (normalized === current) {
      setUsernameMessage({
        text: t("usernameUnchanged", {
          defaultValue: "That is already your current username.",
        }),
        isError: false,
      });
      return;
    }
    const validationError = validateUsername(normalized);
    if (validationError) {
      setUsernameMessage({ text: validationError, isError: true });
      return;
    }

    setSavingUsername(true);
    setUsernameMessage(null);
    try {
      const res = await api<{
        data: { profile: SelfUserProfile };
      }>("/auth/me/username", {
        method: "PATCH",
        body: JSON.stringify({ username: normalized }),
      });
      applySelfProfile(res.data.profile);
      await refresh();
      setUsernameMessage({
        text: t("usernameSaved", { defaultValue: "Username updated." }),
        isError: false,
      });
    } catch (err) {
      setUsernameMessage({
        text: formatApiError(
          err,
          t("usernameSaveError", {
            defaultValue: "Could not update username.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSavingUsername(false);
    }
  }

  function handleAvatarFileSelect(file: File) {
    const allowed = new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
    ]);
    if (file.type && !allowed.has(file.type)) {
      setProfileMessage({
        text: t("avatarInvalidType", {
          defaultValue: "Avatar must be a JPEG, PNG, WebP, or GIF image.",
        }),
        isError: true,
      });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setProfileMessage({
        text: t("avatarSourceTooLarge", {
          defaultValue: "Please choose an image smaller than 10 MB.",
        }),
        isError: true,
      });
      return;
    }
    setAvatarDialogError(null);
    setProfileMessage(null);
    setPendingAvatarFile(file);
  }

  async function uploadCroppedAvatar(croppedFile: File) {
    setSavingAvatar(true);
    setAvatarDialogError(null);
    setProfileMessage(null);
    try {
      const form = new FormData();
      form.append("file", croppedFile);
      const res = await api<{
        data: { avatarUrl?: string; profile: SelfUserProfile };
      }>("/auth/me/avatar", { method: "POST", body: form });
      applySelfProfile({
        ...res.data.profile,
        avatarUrl: res.data.avatarUrl ?? res.data.profile.avatarUrl,
      });
      await refresh();
      setPendingAvatarFile(null);
      setProfileMessage({
        text: t("avatarSaved", { defaultValue: "Avatar updated." }),
        isError: false,
      });
    } catch (err) {
      const msg = formatApiError(
        err,
        t("avatarSaveError", { defaultValue: "Could not upload avatar." }),
      );
      setAvatarDialogError(msg);
      setProfileMessage({ text: msg, isError: true });
    } finally {
      setSavingAvatar(false);
    }
  }

  async function removeAvatar() {
    setSavingAvatar(true);
    setProfileMessage(null);
    try {
      const res = await api<{ data: { profile: SelfUserProfile } }>(
        "/auth/me/avatar",
        { method: "DELETE" },
      );
      applySelfProfile(res.data.profile);
      await refresh();
      setProfileMessage({
        text: t("avatarRemoved", { defaultValue: "Avatar removed." }),
        isError: false,
      });
    } catch (err) {
      setProfileMessage({
        text: formatApiError(
          err,
          t("avatarRemoveError", { defaultValue: "Could not remove avatar." }),
        ),
        isError: true,
      });
    } finally {
      setSavingAvatar(false);
    }
  }

  if (!user) return null;

  const groupedPermissions = user.permissions.reduce<Record<string, string[]>>(
    (acc, perm) => {
      const [group = "other"] = perm.split(".");
      (acc[group] ??= []).push(perm);
      return acc;
    },
    {},
  );
  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("account")}
        description={t("accountPageDescription", {
          defaultValue:
            "Manage your email, display name, avatar, handle, and assigned roles.",
        })}
        actions={
          <Link to="/settings/security">
            {t("security", { defaultValue: "Security & Sign-in" })}
          </Link>
        }
      />
      <FormSection title={t("accountDetails", { defaultValue: "Identity" })}>
        <form onSubmit={(e) => void saveProfile(e)}>
          <FormField
            label={t("email", { defaultValue: "Email" })}
            htmlFor="account-email"
          >
            <Input id="account-email" value={user.email} disabled />
          </FormField>
          <FormField
            label={t("username", { defaultValue: "Username" })}
            htmlFor="account-username"
          >
            <div>
              <p className={styles.lead}>
                @{profile?.username ?? user.username}
              </p>
              <p className={styles.profileUrlPreview}>
                {t("profileUrl", { defaultValue: "Your profile" })}:{" "}
                <Link to={userProfilePath(profile?.username ?? user.username)}>
                  {userProfilePath(profile?.username ?? user.username)}
                </Link>{" "}
                ·{" "}
                <Link to="/settings/profile">
                  {t("editProfileLayout", {
                    defaultValue: "Customize profile",
                  })}
                </Link>{" "}
                ·{" "}
                <Link to="/settings/privacy">
                  {t("manageVisibilityInPrivacy", {
                    defaultValue: "Manage visibility in Privacy",
                  })}
                </Link>
              </p>
            </div>
          </FormField>
          <FormField
            label={t("avatar", { defaultValue: "Avatar" })}
            htmlFor="account-avatar"
          >
            <div className={styles.settingsActionsRow}>
              <UserAvatar
                displayName={profile?.displayName ?? user.displayName}
                username={profile?.username ?? user.username}
                avatarUrl={avatarUrl}
                size="lg"
              />
              <FileTriggerButton
                id="account-avatar"
                label={
                  avatarUrl
                    ? t("changeAvatar", { defaultValue: "Change avatar" })
                    : t("uploadAvatar", { defaultValue: "Upload avatar" })
                }
                acceptedFileTypes={[
                  "image/jpeg",
                  "image/png",
                  "image/webp",
                  "image/gif",
                ]}
                isDisabled={profileLoading || !profile || savingAvatar}
                onSelect={(files) => {
                  const file = files?.[0];
                  if (file) handleAvatarFileSelect(file);
                }}
              />
              {avatarUrl && (
                <Button
                  type="button"
                  disabled={profileLoading || !profile || savingAvatar}
                  onClick={() => void removeAvatar()}
                >
                  {t("removeAvatar", { defaultValue: "Remove avatar" })}
                </Button>
              )}
            </div>
          </FormField>
          <FormField
            label={t("displayName", { defaultValue: "Display name" })}
            htmlFor="account-display-name"
            required
          >
            <Input
              id="account-display-name"
              value={displayName}
              required
              maxLength={100}
              disabled={profileLoading || !profile || savingProfile}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </FormField>
          <FormField
            label={t("bio", { defaultValue: "Bio" })}
            htmlFor="account-bio"
          >
            <TextArea
              id="account-bio"
              value={bio}
              rows={4}
              maxLength={500}
              disabled={profileLoading || !profile || savingProfile}
              onChange={(e) => setBio(e.target.value)}
            />
          </FormField>
          <Button
            type="submit"
            variant="primary"
            disabled={savingProfile || profileLoading || !profile}
          >
            {savingProfile
              ? t("saving", { defaultValue: "Saving…" })
              : t("save")}
          </Button>
          {profileLoading && (
            <p role="status">
              {t("loading", { defaultValue: "Loading profile…" })}
            </p>
          )}
          {profileMessage && (
            <SettingsFeedbackBanner
              message={profileMessage.text}
              isError={profileMessage.isError}
            />
          )}
          {!profileLoading && !profile && (
            <Button
              type="button"
              onClick={() => {
                setProfileLoading(true);
                setProfileMessage(null);
                void loadProfile();
              }}
            >
              {t("retry", { defaultValue: "Retry" })}
            </Button>
          )}
        </form>
      </FormSection>

      <AvatarCropDialog
        open={pendingAvatarFile !== null}
        file={pendingAvatarFile}
        saving={savingAvatar}
        error={avatarDialogError}
        onCancel={() => {
          setPendingAvatarFile(null);
          setAvatarDialogError(null);
        }}
        onConfirm={uploadCroppedAvatar}
      />

      <section className={styles.settingsSection}>
        <h3>{t("changeUsername", { defaultValue: "Change username" })}</h3>
        <p className={styles.lead}>
          {t("usernameCooldownHelp", {
            defaultValue:
              "Usernames must be 3–30 lowercase letters, numbers, underscores, or hyphens, and can only be changed once every 30 days.",
          })}
        </p>
        <form onSubmit={(e) => void saveUsername(e)}>
          <div className={styles.settingsField}>
            <label htmlFor="new-username">
              {t("username", { defaultValue: "Username" })}
            </label>
            <input
              id="new-username"
              value={username}
              required
              minLength={3}
              maxLength={30}
              disabled={profileLoading || !profile || savingUsername}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
            />
          </div>
          <Button
            type="submit"
            variant="primary"
            disabled={savingUsername || profileLoading || !profile}
          >
            {t("saveUsername", { defaultValue: "Save username" })}
          </Button>
          {usernameMessage && (
            <p
              className={styles.settingsMessage}
              role={usernameMessage.isError ? "alert" : "status"}
            >
              {usernameMessage.text}
            </p>
          )}
        </form>
      </section>

      <FormSection
        title={t("rolesAndPermissions", {
          defaultValue: "Roles & permissions",
        })}
        description={t("rolesAndPermissionsHelp", {
          defaultValue:
            "Your assigned roles determine what you can read, edit, and manage on this instance.",
        })}
      >
        <p>
          <strong>{t("assignedRoles", { defaultValue: "Roles" })}:</strong>{" "}
          {user.roleNames.length > 0
            ? user.roleNames.join(", ")
            : t("noRolesAssigned", { defaultValue: "None" })}
        </p>
        <Disclosure
          title={t("effectivePermissionsCount", {
            defaultValue: "View effective permissions ({{count}})",
            count: user.permissions.length,
          })}
          className={styles.settingsDetails}
        >
          <ul className={`${styles.list} ${styles.settingsDetailsList}`}>
            {Object.entries(groupedPermissions)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([group, perms]) => (
                <li key={group} className={styles.listItem}>
                  <strong>{group}</strong>: {perms.sort().join(", ")}
                </li>
              ))}
          </ul>
        </Disclosure>
        {canAdmin && (
          <p className={`${styles.lead} ${styles.settingsDetails}`}>
            <Link to="/admin/access/roles">
              {t("manageInstanceRoles", {
                defaultValue: "Manage instance roles in Administration",
              })}
            </Link>
          </p>
        )}
      </FormSection>
      <FormSection
        title={t("security", { defaultValue: "Security & Sign-in" })}
        description={t("accountSecurityCrossLink", {
          defaultValue:
            "Password, linked sign-in providers, account recovery, and active sessions are managed in Security & Sign-in.",
        })}
      >
        <div className={styles.settingsActionsRow}>
          <Link to="/settings/security">
            {t("openSecuritySettings", {
              defaultValue: "Open Security & Sign-in",
            })}
          </Link>
        </div>
      </FormSection>
    </SettingsPageShell>
  );
}

const LOCALE_OPTIONS = [
  { value: "en", label: "English" },
  { value: "en-GB", label: "English (UK)" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
] as const;

export function SettingsLanguagePage() {
  const { t, i18n } = useTranslation("settings");
  const { refresh } = useAuth();
  const { defaultLocale } = useInstance();
  const [locale, setLocale] = useState<string>("");
  const [instanceDefault, setInstanceDefault] = useState<string>(defaultLocale);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<StatusFeedback | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    void api<{
      data: {
        locale: string | null;
        effectiveLocale: string;
        instanceDefaultLocale: string;
      };
    }>("/settings/language")
      .then((res) => {
        if (!active) return;
        setLocale(res.data.locale ?? "");
        setInstanceDefault(res.data.instanceDefaultLocale);
      })
      .catch(() => {
        if (active) setLocale("");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function save(nextValue: string) {
    const nextLocale = nextValue === "" ? null : nextValue;
    const prevLocale = locale;
    setLocale(nextValue);
    setSaving(true);
    setMessage(null);
    try {
      const res = await api<{
        data: {
          locale: string | null;
          effectiveLocale: string;
          instanceDefaultLocale: string;
        };
      }>("/settings/language", {
        method: "PATCH",
        body: JSON.stringify({ locale: nextLocale }),
      });
      await i18n.changeLanguage(res.data.effectiveLocale);
      await refresh();
      setMessage({
        text: t("languageSaved", {
          defaultValue: "Language preference saved.",
        }),
        isError: false,
      });
    } catch (err) {
      setLocale(prevLocale);
      setMessage({
        text: formatApiError(
          err,
          t("languageSaveError", {
            defaultValue: "Could not save language.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  const instanceLocaleLabel =
    LOCALE_OPTIONS.find((o) => o.value === instanceDefault)?.label ??
    instanceDefault;

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("language")}
        description={t("languageIncompleteNote", {
          defaultValue:
            "French and German translations are not yet complete. English is used as fallback.",
        })}
      />
      <FormSection
        title={t("language")}
        description={t("languageInheritanceHelp", {
          defaultValue:
            "Use your instance's default language or set a personal override.",
        })}
      >
        <SettingsInheritanceRow
          isOverridden={locale !== ""}
          disabled={saving || loading}
          onReset={() => void save("")}
        />
        <SettingsRow label={t("language")} htmlFor="locale-select">
          <Select
            id="locale-select"
            value={locale}
            disabled={saving || loading}
            onChange={(e) => void save(e.target.value)}
          >
            <option value="">
              {t("followInstanceLocale", {
                defaultValue: "Follow instance default ({{locale}})",
                locale: instanceLocaleLabel,
              })}
            </option>
            {LOCALE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
        </SettingsRow>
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

interface DeviceRow {
  id: string;
  name: string;
  userAgent: string | null;
  settingsJson?: Record<string, unknown>;
  lastSeenAt: string;
  createdAt: string;
}

interface SessionRow {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  deviceId: string | null;
  deviceName: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export function SettingsDevicesPage() {
  const { t } = useTranslation("settings");
  const { setUser } = useAuth();
  const canManageDevices = usePermission(PERMISSIONS.DEVICES_MANAGE);
  const navigate = useNavigate();
  const [devices, setDevices] = useState<DeviceRow[] | null>(null);
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [deviceName, setDeviceName] = useState("");
  const [editingNames, setEditingNames] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<StatusFeedback | null>(null);

  const load = useCallback(async () => {
    const [deviceResult, sessionResult] = await Promise.allSettled([
      canManageDevices
        ? api<{ data: DeviceRow[] }>("/devices")
        : Promise.resolve({ data: [] as DeviceRow[] }),
      api<{ data: SessionRow[] }>("/auth/sessions"),
    ]);

    if (deviceResult.status === "fulfilled") {
      setDevices(deviceResult.value.data);
      setEditingNames(
        Object.fromEntries(deviceResult.value.data.map((d) => [d.id, d.name])),
      );
    } else {
      setDevices([]);
    }

    if (sessionResult.status === "fulfilled") {
      setSessions(sessionResult.value.data);
    } else {
      setSessions([]);
    }
  }, [canManageDevices]);

  useEffect(() => {
    void load();
  }, [load]);

  async function registerDevice(e: React.FormEvent) {
    e.preventDefault();
    if (!deviceName.trim()) return;
    setMessage(null);
    try {
      const res = await api<{ data: { id: string } }>("/devices", {
        method: "POST",
        body: JSON.stringify({ name: deviceName.trim() }),
      });
      setStoredDeviceId(res.data.id);
      setDeviceName("");
      await load();
      setMessage({
        text: t("deviceRegistered", { defaultValue: "Device registered." }),
        isError: false,
      });
    } catch (err) {
      setMessage({
        text: formatApiError(
          err,
          t("deviceError", { defaultValue: "Device action failed." }),
        ),
        isError: true,
      });
    }
  }

  async function saveDevice(
    device: DeviceRow,
    nextSettings?: Record<string, unknown>,
  ) {
    const name = editingNames[device.id]?.trim();
    if (!name) return;
    setMessage(null);
    try {
      await api(`/devices/${device.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          ...(nextSettings ? { settingsJson: nextSettings } : {}),
        }),
      });
      await load();
      setMessage({
        text: t("deviceRenamed", { defaultValue: "Device updated." }),
        isError: false,
      });
    } catch (err) {
      setMessage({
        text: formatApiError(
          err,
          t("deviceError", { defaultValue: "Device action failed." }),
        ),
        isError: true,
      });
    }
  }

  const [confirmRevokeDeviceId, setConfirmRevokeDeviceId] = useState<
    string | null
  >(null);

  async function revokeDevice(id: string) {
    setConfirmRevokeDeviceId(null);
    const currentSession = sessions?.find((s) => s.isCurrent);
    const affectsCurrentSession = currentSession?.deviceId === id;
    setMessage(null);
    try {
      await api(`/devices/${id}`, { method: "DELETE" });
      if (getStoredDeviceId() === id) {
        clearStoredDeviceId();
      }
      if (affectsCurrentSession) {
        setUser(null);
        navigate("/login");
        return;
      }
      await load();
      setMessage({
        text: t("deviceRevoked", {
          defaultValue:
            "Device revoked. Any sessions linked to it were signed out.",
        }),
        isError: false,
      });
    } catch (err) {
      setMessage({
        text: formatApiError(
          err,
          t("deviceError", { defaultValue: "Device action failed." }),
        ),
        isError: true,
      });
    }
  }

  const currentDeviceId = getStoredDeviceId();

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("devices")}
        description={t("devicesHelp", {
          defaultValue:
            "Device settings apply only to the selected device. Account-wide preferences live in Appearance, Playback, Reader, and other settings sections.",
        })}
        actions={
          <Link to="/settings/downloads">
            {t("manageDownloadPreferences", {
              defaultValue: "Offline & downloads",
            })}
          </Link>
        }
      />
      {canManageDevices ? (
        <>
          <FormSection
            title={t("registerDevice", { defaultValue: "Register device" })}
          >
            <form onSubmit={(e) => void registerDevice(e)}>
              <FormField
                label={t("deviceName", { defaultValue: "Device name" })}
                htmlFor="device-name"
                required
              >
                <Input
                  id="device-name"
                  value={deviceName}
                  required
                  maxLength={100}
                  onChange={(e) => setDeviceName(e.target.value)}
                />
              </FormField>
              <Button type="submit" variant="primary">
                {t("registerDevice", { defaultValue: "Register device" })}
              </Button>
            </form>
          </FormSection>
          <FormSection
            title={t("registeredDevices", {
              defaultValue: "Registered devices",
            })}
          >
            {devices === null ? (
              <p>{t("loading", { defaultValue: "Loading…" })}</p>
            ) : devices.length === 0 ? (
              <EmptyState
                compact
                title={t("noRegisteredDevices", {
                  defaultValue: "No registered devices yet.",
                })}
                detail={t("noRegisteredDevicesDetail", {
                  defaultValue:
                    "Register a browser or device above to manage offline downloads.",
                })}
              />
            ) : (
              <ul className={styles.list}>
                {devices.map((device) => {
                  const isThisBrowser = currentDeviceId === device.id;
                  return (
                    <li key={device.id} className={styles.listItem}>
                      <FormField
                        label={t("deviceName", { defaultValue: "Device name" })}
                        htmlFor={`device-name-${device.id}`}
                      >
                        <Input
                          id={`device-name-${device.id}`}
                          value={editingNames[device.id] ?? device.name}
                          onChange={(e) =>
                            setEditingNames((prev) => ({
                              ...prev,
                              [device.id]: e.target.value,
                            }))
                          }
                        />
                      </FormField>
                      <div className={styles.settingsCompactRow}>
                        {isThisBrowser && (
                          <StatusIndicator
                            role="accent"
                            label={t("currentDevice", {
                              defaultValue: "This browser",
                            })}
                          />
                        )}
                        <span className={styles.lead}>
                          {t("lastSeen", { defaultValue: "Last seen" })}:{" "}
                          {new Date(device.lastSeenAt).toLocaleString()}
                        </span>
                      </div>
                      {device.userAgent && (
                        <p className={styles.lead}>{device.userAgent}</p>
                      )}
                      <div className={styles.settingsCompactRow}>
                        <Button
                          type="button"
                          onClick={() => void saveDevice(device)}
                        >
                          {t("saveDevice", { defaultValue: "Save device" })}
                        </Button>
                        <Button
                          type="button"
                          onClick={() => setConfirmRevokeDeviceId(device.id)}
                        >
                          {t("revokeDevice", { defaultValue: "Revoke" })}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </FormSection>
        </>
      ) : (
        <FormSection
          title={t("registeredDevices", { defaultValue: "Registered devices" })}
        >
          <p className={styles.lead}>
            {t("devicesPermissionNote", {
              defaultValue:
                "Device registration is managed by accounts with device permissions.",
            })}
          </p>
        </FormSection>
      )}
      <FormSection
        title={t("sessions")}
        description={t("devicesSessionsCrossLink", {
          defaultValue:
            "Active browser sign-in sessions are managed in Security & Sign-in.",
        })}
      >
        <Link to="/settings/security">
          {t("openSecuritySettings", {
            defaultValue: "Open Security & Sign-in",
          })}
        </Link>
      </FormSection>
      {message && (
        <SettingsFeedbackBanner
          message={message.text}
          isError={message.isError}
        />
      )}
      <ConfirmDialog
        open={confirmRevokeDeviceId !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRevokeDeviceId(null);
        }}
        title={t("revokeDevice", { defaultValue: "Revoke device" })}
        description={
          sessions?.find((s) => s.isCurrent)?.deviceId === confirmRevokeDeviceId
            ? t("revokeCurrentDeviceConfirm", {
                defaultValue:
                  "Revoking this device will sign you out of your current session immediately. Continue?",
              })
            : t("revokeDeviceConfirm", {
                defaultValue:
                  "Revoke this device and sign out all sessions linked to it?",
              })
        }
        confirmLabel={t("revokeDevice", { defaultValue: "Revoke" })}
        tone="danger"
        onConfirm={() => {
          if (confirmRevokeDeviceId) void revokeDevice(confirmRevokeDeviceId);
        }}
      />
    </SettingsPageShell>
  );
}
