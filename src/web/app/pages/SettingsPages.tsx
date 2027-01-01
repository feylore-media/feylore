import {
  Navigate,
  NavLink,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useThemeContext } from "../../theme/ThemeProvider";
import {
  getThemesForAppearance,
  themeRegistry,
  resolveThemeIdentity,
} from "../../theme/registry";
import {
  clearCachedDarkThemeId,
  clearCachedLightThemeId,
  clearCachedMotionProfile,
  clearCachedVisualThemeId,
  setCachedDarkThemeId,
  setCachedLightThemeId,
  setCachedMotionProfile,
  setCachedVisualThemeId,
} from "../../theme/appearanceCache";
import type { MotionProfile } from "../../motion/registry";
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
import { Button, ButtonLink, Input, Select } from "../../components/primitives";
import { EmptyState } from "../../components/states";
import {
  Badge,
  ConfirmDialog,
  Disclosure,
  FileTriggerButton,
  FormField,
  FormSection,
  SegmentedControl,
  StatusIndicator,
} from "../../components/ui";
import { UserAvatar } from "../../components/users";
import { SETTINGS_NAV_GROUPS } from "../../components/settings/settings-nav";
import {
  SettingsDirectory,
  SettingsFeedbackBanner,
  SettingsInheritanceRow,
  SettingsPageHeader,
  SettingsPageShell,
  SettingsRow,
  SettingsToggleRow,
} from "../../components/settings/SettingsScaffold";
import { FontPicker } from "../../fonts/FontPicker";
import type { FontSelection } from "../../fonts/types";
import styles from "./pages.module.css";
import settingsUiStyles from "../../components/settings/settings.module.css";
import { useAuth, useAnyPermission, usePermission } from "../auth-context";
import { ADMIN_AREA_PERMISSIONS, PERMISSIONS } from "@shared/permissions";
import { useAnimationPolicy } from "../../animation/useAnimationPolicy";
import type {
  AnimationPreference,
  MotionProfileSetting,
} from "@shared/settings";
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
  const {
    preference,
    setPreference,
    setThemeId,
    darkThemeId,
    lightThemeId,
    setDarkThemeId,
    setLightThemeId,
  } = useThemeContext();
  const {
    animationPreference,
    animationPreferenceLoaded,
    motionProfile,
    userMotionProfile,
    setUserPreference,
    setUserMotionProfile,
  } = useAnimationPolicy();
  const {
    defaultThemeId,
    defaultDarkThemeId,
    defaultLightThemeId,
    defaultMotionProfile,
    defaultTheme,
    animationsEnabled,
  } = useInstance();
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
      data: {
        themeId: string | null;
        darkThemeId?: string | null;
        lightThemeId?: string | null;
        motionProfile?: MotionProfileSetting | null;
        applicationFontFamilyId?: string | null;
      };
    }>("/settings/appearance")
      .then(({ data }) => {
        if (active) {
          setIdentity(data.themeId);
          setDarkThemeId(data.darkThemeId ?? null);
          setLightThemeId(data.lightThemeId ?? null);
          setUserMotionProfile(data.motionProfile ?? null);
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
  }, [setDarkThemeId, setLightThemeId, setUserMotionProfile, t]);

  async function onCategoryThemeChange(
    category: "dark" | "light",
    next: string | null,
  ) {
    setSaving(true);
    setMessage(null);
    try {
      const payload =
        category === "dark" ? { darkThemeId: next } : { lightThemeId: next };
      const result = await api<{
        data: { darkThemeId?: string | null; lightThemeId?: string | null };
      }>("/settings/appearance", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      if (category === "dark") {
        const val = result.data.darkThemeId ?? null;
        setDarkThemeId(val);
        if (user) {
          if (val) setCachedDarkThemeId(user.id, val);
          else clearCachedDarkThemeId(user.id);
        }
      } else {
        const val = result.data.lightThemeId ?? null;
        setLightThemeId(val);
        if (user) {
          if (val) setCachedLightThemeId(user.id, val);
          else clearCachedLightThemeId(user.id);
        }
      }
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

  async function onMotionProfileChange(next: MotionProfile | null) {
    setSaving(true);
    setMessage(null);
    try {
      const result = await api<{
        data: {
          motionProfile?: MotionProfileSetting | null;
          animationPreference: AnimationPreference;
        };
      }>("/settings/appearance", {
        method: "PATCH",
        body: JSON.stringify({ motionProfile: next }),
      });
      const val = result.data.motionProfile ?? null;
      setUserMotionProfile(val);
      setUserPreference(result.data.animationPreference);
      if (user) {
        if (val) setCachedMotionProfile(user.id, val);
        else clearCachedMotionProfile(user.id);
      }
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

  const darkThemes = getThemesForAppearance("dark");
  const lightThemes = getThemesForAppearance("light");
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
          defaultValue: "Choose a palette or inherit the instance default.",
        })}
      >
        <SettingsInheritanceRow
          isOverridden={identity !== null && identity !== ""}
          inheritedLabel={t("usingInstanceDefaultNamed", {
            defaultValue: "Following instance default ({{theme}})",
            theme: instanceThemeName,
          })}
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
                background: "var(--color-paper)",
                color: "var(--color-text)",
                borderColor: "var(--color-border)",
                padding: 0,
                overflow: "hidden",
              }}
              aria-hidden="true"
            >
              <span
                style={{
                  width: "26%",
                  height: "100%",
                  background: "var(--color-surface-muted)",
                  borderRight: "1px solid var(--color-border)",
                  display: "flex",
                  flexDirection: "column",
                  justifyContent: "center",
                  gap: "3px",
                  paddingInline: "4px",
                }}
              >
                <span
                  style={{
                    height: "4px",
                    borderRadius: "2px",
                    background: "var(--color-accent)",
                  }}
                />
                <span
                  style={{
                    height: "3px",
                    width: "75%",
                    borderRadius: "2px",
                    background: "var(--color-text-muted)",
                    opacity: 0.45,
                  }}
                />
              </span>
              <span
                style={{
                  flex: 1,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingInline: "var(--space-2)",
                }}
              >
                <span style={{ fontSize: "0.875rem", fontWeight: 600 }}>
                  Aa
                </span>
                <span
                  className={settingsUiStyles.themeSwatchAccent}
                  style={{ background: "var(--color-accent)" }}
                />
              </span>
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
            const surfaceMuted =
              entry.tokens["--color-surface-muted"] ??
              "var(--color-surface-muted)";
            const border =
              entry.tokens["--color-border"] ?? "var(--color-border)";
            const text = entry.tokens["--color-text"] ?? "var(--color-text)";
            const textMuted =
              entry.tokens["--color-text-muted"] ?? "var(--color-text-muted)";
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
                  style={{
                    background: paper,
                    color: text,
                    borderColor: border,
                    padding: 0,
                    overflow: "hidden",
                  }}
                  aria-hidden="true"
                >
                  <span
                    style={{
                      width: "26%",
                      height: "100%",
                      background: surfaceMuted,
                      borderRight: `1px solid ${border}`,
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "center",
                      gap: "3px",
                      paddingInline: "4px",
                    }}
                  >
                    <span
                      style={{
                        height: "4px",
                        borderRadius: "2px",
                        background: accent,
                      }}
                    />
                    <span
                      style={{
                        height: "3px",
                        width: "75%",
                        borderRadius: "2px",
                        background: textMuted,
                        opacity: 0.45,
                      }}
                    />
                  </span>
                  <span
                    style={{
                      flex: 1,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      paddingInline: "var(--space-2)",
                    }}
                  >
                    <span style={{ fontSize: "0.875rem", fontWeight: 600 }}>
                      Aa
                    </span>
                    <span
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "3px",
                      }}
                    >
                      <span
                        className={settingsUiStyles.themeSwatchAccent}
                        style={{
                          background: surfaceMuted,
                          border: `1px solid ${border}`,
                        }}
                      />
                      <span
                        className={settingsUiStyles.themeSwatchAccent}
                        style={{ background: accent }}
                      />
                      <span
                        className={settingsUiStyles.themeSwatchAccent}
                        style={{ background: text }}
                      />
                    </span>
                  </span>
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
        title={t("categorizedThemesTitle", {
          defaultValue: "Dark & light theme preferences",
        })}
        description={t("categorizedThemesHelp", {
          defaultValue:
            "Choose a preferred dark theme and light theme independently. Switching color mode or following your OS preserves both selections.",
        })}
      >
        <FormField
          label={t("preferredDarkTheme", { defaultValue: "Dark theme" })}
          htmlFor="preferred-dark-theme"
        >
          <Select
            id="preferred-dark-theme"
            value={darkThemeId ?? ""}
            disabled={saving || identityLoading}
            onChange={(e) =>
              void onCategoryThemeChange("dark", e.target.value || null)
            }
          >
            <option value="">
              {t("followInstanceDefault", {
                defaultValue: "Follow instance default ({{name}})",
                name:
                  darkThemes.find((d) => d.id === defaultDarkThemeId)?.name ??
                  defaultDarkThemeId,
              })}
            </option>
            {darkThemes.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label={t("preferredLightTheme", { defaultValue: "Light theme" })}
          htmlFor="preferred-light-theme"
        >
          <Select
            id="preferred-light-theme"
            value={lightThemeId ?? ""}
            disabled={saving || identityLoading}
            onChange={(e) =>
              void onCategoryThemeChange("light", e.target.value || null)
            }
          >
            <option value="">
              {t("followInstanceDefault", {
                defaultValue: "Follow instance default ({{name}})",
                name:
                  lightThemes.find((l) => l.id === defaultLightThemeId)?.name ??
                  defaultLightThemeId,
              })}
            </option>
            {lightThemes.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </Select>
        </FormField>
      </FormSection>

      <FormSection
        title={t("motionAndInterfaceTitle", {
          defaultValue: "Motion & interface",
        })}
        description={t("motionAndInterfaceHelp", {
          defaultValue:
            "Choose Full, Reduced, or Off motion. System reduced-motion preferences are automatically respected.",
        })}
      >
        <SettingsInheritanceRow
          isOverridden={
            userMotionProfile !== null || animationPreference === "reduced"
          }
          inheritedLabel={t("followingInstancePolicyNamed", {
            defaultValue: "Following instance default ({{profile}})",
            profile: defaultMotionProfile,
          })}
          overrideLabel={t("motionOverrideActive", {
            defaultValue: "Personal override ({{profile}})",
            profile: motionProfile,
          })}
          disabled={saving || !animationPreferenceLoaded}
          onReset={() => {
            void onMotionProfileChange(null);
            void onAnimationPreferenceChange("follow-instance");
          }}
        />
        <FormField
          label={t("motionProfileLabel", { defaultValue: "Motion profile" })}
          description={
            !animationsEnabled
              ? t("instanceAnimationsDisabledNote", {
                  defaultValue:
                    "Decorative animations are currently disabled instance-wide by an administrator.",
                })
              : undefined
          }
        >
          <SegmentedControl
            name="motion-profile"
            aria-label={t("motionProfileLabel", {
              defaultValue: "Motion profile",
            })}
            value={userMotionProfile ?? "inherit"}
            onChange={(val) => {
              if (val === "inherit") {
                void onMotionProfileChange(null);
              } else {
                void onMotionProfileChange(val as MotionProfile);
              }
            }}
            options={[
              {
                value: "inherit",
                label: t("motionInherit", { defaultValue: "Instance" }),
              },
              {
                value: "full",
                label: t("motionFull", { defaultValue: "Full" }),
              },
              {
                value: "reduced",
                label: t("motionReduced", { defaultValue: "Reduced" }),
              },
              {
                value: "off",
                label: t("motionOff", { defaultValue: "Off" }),
              },
            ]}
          />
        </FormField>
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
      <LocalizationSection />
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
  type AudienceLevel = "app" | "followers" | "private";
  const [activityVisibility, setActivityVisibility] =
    useState<ActivityLevel>("private");
  const [profileVisibility, setProfileVisibility] =
    useState<AudienceLevel>("app");
  const [statsVisibility, setStatsVisibility] =
    useState<AudienceLevel>("private");
  const [ratingsVisibility, setRatingsVisibility] =
    useState<AudienceLevel>("private");
  const [historyVisibility, setHistoryVisibility] =
    useState<AudienceLevel>("private");
  const [journalPrefs, setJournalPrefs] = useState<{
    timezone: string;
    sessionRecordingEnabled: boolean;
    defaultVisibility: Record<
      | "note"
      | "bookmark"
      | "highlight"
      | "annotation"
      | "quote"
      | "rating"
      | "review"
      | "history",
      "private" | "followers" | "app"
    >;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);

  useEffect(() => {
    void Promise.all([
      api<{
        data: {
          activityVisibility: ActivityLevel;
          profileVisibility: AudienceLevel;
          statsVisibility: AudienceLevel;
          ratingsVisibility: AudienceLevel;
          historyVisibility: AudienceLevel;
        };
      }>("/settings/privacy"),
      api<{
        data: {
          timezone: string;
          sessionRecordingEnabled: boolean;
          defaultVisibility: Record<
            | "note"
            | "bookmark"
            | "highlight"
            | "annotation"
            | "quote"
            | "rating"
            | "review"
            | "history",
            "private" | "followers" | "app"
          >;
        };
      }>("/journal/preferences"),
    ])
      .then(([privacyRes, jRes]) => {
        setActivityVisibility(privacyRes.data.activityVisibility);
        setProfileVisibility(privacyRes.data.profileVisibility);
        setStatsVisibility(privacyRes.data.statsVisibility ?? "private");
        setRatingsVisibility(privacyRes.data.ratingsVisibility ?? "private");
        setHistoryVisibility(privacyRes.data.historyVisibility ?? "private");
        setJournalPrefs(jRes.data);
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
        <SettingsRow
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
            <option value="app">
              {t("audienceInstanceMembers", {
                defaultValue: "Instance members",
              })}
            </option>
            <option value="followers">
              {t("audienceFollowers", {
                defaultValue: "Followers",
              })}
            </option>
            <option value="private">
              {t("audienceOnlyMe", { defaultValue: "Only me" })}
            </option>
          </Select>
        </SettingsRow>
        <SettingsRow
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
            <option value="app">
              {t("audienceInstanceMembers", {
                defaultValue: "Instance members",
              })}
            </option>
            <option value="followers">
              {t("audienceFollowers", {
                defaultValue: "Followers",
              })}
            </option>
            <option value="private">
              {t("audienceOnlyMe", { defaultValue: "Only me" })}
            </option>
          </Select>
        </SettingsRow>
        <SettingsRow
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
            <option value="app">
              {t("audienceInstanceMembers", {
                defaultValue: "Instance members",
              })}
            </option>
            <option value="followers">
              {t("audienceFollowers", {
                defaultValue: "Followers",
              })}
            </option>
            <option value="private">
              {t("audienceOnlyMe", { defaultValue: "Only me" })}
            </option>
          </Select>
        </SettingsRow>
        <SettingsRow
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
            <option value="app">
              {t("audienceInstanceMembers", {
                defaultValue: "Instance members",
              })}
            </option>
            <option value="followers">
              {t("audienceFollowers", {
                defaultValue: "Followers",
              })}
            </option>
            <option value="private">
              {t("audienceOnlyMe", { defaultValue: "Only me" })}
            </option>
          </Select>
        </SettingsRow>
      </FormSection>

      <FormSection
        title={t("activityVisibility")}
        description={t("privacyActivityHelp")}
      >
        <SettingsRow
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
        </SettingsRow>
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

      {journalPrefs ? (
        <FormSection
          title="Journal & personal content defaults"
          description="Set default visibility (Private, Followers, or App) for new personal entries, plus your timezone for daily history boundaries. Private entries never federate or emit external mention notifications."
        >
          <SettingsRow
            label="History timezone (IANA)"
            htmlFor="journal-timezone"
          >
            <Input
              id="journal-timezone"
              value={journalPrefs.timezone}
              disabled={saving}
              onChange={(e) =>
                setJournalPrefs((prev) =>
                  prev ? { ...prev, timezone: e.target.value } : prev,
                )
              }
              onBlur={() => {
                void api("/journal/preferences", {
                  method: "PATCH",
                  body: JSON.stringify({ timezone: journalPrefs.timezone }),
                })
                  .then(() =>
                    setMessage({
                      text: "Journal preferences saved.",
                      isError: false,
                    }),
                  )
                  .catch((err) =>
                    setMessage({
                      text: formatApiError(err, "Invalid timezone."),
                      isError: true,
                    }),
                  );
              }}
            />
          </SettingsRow>
          <SettingsToggleRow
            id="journal-session-recording"
            label="Record consumption sessions"
            description="Record active reading, listening, and watching sessions in your personal consumption history."
            checked={journalPrefs.sessionRecordingEnabled}
            disabled={saving}
            onChange={(checked) => {
              const prev = journalPrefs;
              setJournalPrefs({ ...prev, sessionRecordingEnabled: checked });
              void api("/journal/preferences", {
                method: "PATCH",
                body: JSON.stringify({ sessionRecordingEnabled: checked }),
              }).catch(() => setJournalPrefs(prev));
            }}
          />
          {(
            [
              ["note", "Notes default visibility"],
              ["quote", "Quotes default visibility"],
              ["highlight", "Highlights default visibility"],
              ["bookmark", "Bookmarks default visibility"],
              ["annotation", "Annotations default visibility"],
              ["rating", "Ratings default visibility"],
              ["review", "Reviews default visibility"],
              ["history", "Consumption history default visibility"],
            ] as const
          ).map(([key, label]) => (
            <SettingsRow key={key} label={label} htmlFor={`vis-${key}`}>
              <Select
                id={`vis-${key}`}
                value={journalPrefs.defaultVisibility[key]}
                disabled={saving}
                onChange={(e) => {
                  const nextVal = e.target.value as
                    "private" | "followers" | "app";
                  const prev = journalPrefs;
                  const nextPrefs = {
                    ...prev,
                    defaultVisibility: {
                      ...prev.defaultVisibility,
                      [key]: nextVal,
                    },
                  };
                  setJournalPrefs(nextPrefs);
                  void api("/journal/preferences", {
                    method: "PATCH",
                    body: JSON.stringify({
                      defaultVisibility: nextPrefs.defaultVisibility,
                    }),
                  })
                    .then(() =>
                      setMessage({
                        text: "Journal visibility defaults saved.",
                        isError: false,
                      }),
                    )
                    .catch(() => setJournalPrefs(prev));
                }}
              >
                <option value="private">Private</option>
                <option value="followers">Followers</option>
                <option value="app">App</option>
              </Select>
            </SettingsRow>
          ))}
        </FormSection>
      ) : null}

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
  const { user } = useAuth();
  const canAdmin = useAnyPermission(ADMIN_AREA_PERMISSIONS);

  const [profile, setProfile] = useState<SelfUserProfile | null>(null);
  const [accountMessage, setAccountMessage] = useState<StatusFeedback | null>(
    null,
  );
  const [profileLoading, setProfileLoading] = useState(true);

  const applySelfProfile = useCallback((next: SelfUserProfile) => {
    setProfile(next);
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      const res = await fetchSelfProfile();
      applySelfProfile(res.data);
    } catch (err) {
      setProfile(null);
      setAccountMessage({
        text: formatApiError(
          err,
          t("profileLoadError", { defaultValue: "Could not load account." }),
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

  if (!user) return null;

  const groupedPermissions = user.permissions.reduce<Record<string, string[]>>(
    (acc, perm) => {
      const [group = "other"] = perm.split(".");
      (acc[group] ??= []).push(perm);
      return acc;
    },
    {},
  );
  const activeProfileHandle = profile?.profileHandle ?? user.profileHandle;
  const activeDiscriminator = profile?.discriminator ?? user.discriminator;
  const activeDisplayName = profile?.displayName ?? user.displayName;

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("account")}
        description={t("accountPageDescription", {
          defaultValue:
            "Manage your email address, handle, and assigned roles.",
        })}
        actions={
          <ButtonLink to="/settings/security">
            {t("security", { defaultValue: "Security & Sign-in" })}
          </ButtonLink>
        }
      />

      <FormSection
        title={t("accountInformation", { defaultValue: "Account" })}
        description={t("accountProfileOwnershipHelp", {
          defaultValue:
            "Avatar, display name, and bio are edited under Profile settings.",
        })}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "var(--space-3)",
            paddingBottom: "var(--space-3)",
            borderBottom: "1px solid var(--color-divider)",
          }}
        >
          <Link
            to={userProfilePath(activeProfileHandle || user.id)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "var(--space-3)",
              textDecoration: "none",
              color: "inherit",
            }}
          >
            <UserAvatar
              displayName={activeDisplayName}
              avatarUrl={profile?.avatarUrl}
              size="lg"
            />
            <span style={{ display: "grid", gap: "2px" }}>
              <strong style={{ fontSize: "1rem" }}>{activeDisplayName}</strong>
              <span
                style={{
                  fontSize: "var(--text-sm)",
                  color: "var(--color-text-muted)",
                }}
              >
                #{activeDiscriminator} · /u/{activeProfileHandle}
              </span>
            </span>
          </Link>
          <div className={styles.settingsCompactRow}>
            <ButtonLink to={userProfilePath(activeProfileHandle || user.id)}>
              {t("viewProfile", { defaultValue: "View profile" })}
            </ButtonLink>
            <ButtonLink to="/settings/profile">
              {t("editProfile", { defaultValue: "Edit profile" })}
            </ButtonLink>
          </div>
        </div>

        <SettingsRow label={t("email", { defaultValue: "Email" })}>
          <span>{user.email}</span>
        </SettingsRow>
        <SettingsRow
          label={t("profileUrl", { defaultValue: "Profile link" })}
          description={t("profileUrlHelp", {
            defaultValue:
              "Updates automatically when you change your display name.",
          })}
        >
          <span>/u/{activeProfileHandle}</span>
        </SettingsRow>
        {!profileLoading && !profile && (
          <div className={styles.settingsActionsRow}>
            <Button
              type="button"
              onClick={() => {
                setProfileLoading(true);
                setAccountMessage(null);
                void loadProfile();
              }}
            >
              {t("retry", { defaultValue: "Retry" })}
            </Button>
          </div>
        )}
        {accountMessage && (
          <SettingsFeedbackBanner
            message={accountMessage.text}
            isError={accountMessage.isError}
          />
        )}
      </FormSection>

      <FormSection
        title={t("rolesAndPermissions", {
          defaultValue: "Roles & permissions",
        })}
        description={t("rolesAndPermissionsHelp", {
          defaultValue:
            "Your assigned roles determine what you can read, edit, and manage on this instance.",
        })}
      >
        <SettingsRow label={t("assignedRoles", { defaultValue: "Roles" })}>
          <div className={styles.settingsCompactRow}>
            {user.roleNames.length > 0 ? (
              user.roleNames.map((role) => (
                <Badge key={role} role="accent">
                  {role}
                </Badge>
              ))
            ) : (
              <Badge role="neutral">
                {t("noRolesAssigned", { defaultValue: "None" })}
              </Badge>
            )}
            {canAdmin && (
              <ButtonLink to="/admin/access/roles">
                {t("manageInstanceRoles", {
                  defaultValue: "Manage roles",
                })}
              </ButtonLink>
            )}
          </div>
        </SettingsRow>
        <Disclosure
          title={t("effectivePermissionsCount", {
            defaultValue: "Effective permissions ({{count}})",
            count: user.permissions.length,
          })}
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

function LocalizationSection() {
  const { t, i18n } = useTranslation("settings");
  const { refresh } = useAuth();
  const { hash } = useLocation();
  const { defaultLocale } = useInstance();
  const [locale, setLocale] = useState<string>("");
  const [instanceDefault, setInstanceDefault] = useState<string>(defaultLocale);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState<StatusFeedback | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (hash === "#localization" && !loading) {
      document
        .getElementById("localization")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [hash, loading]);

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
    <div id="localization">
      <FormSection
        title={t("localization", { defaultValue: "Localization" })}
        description={`${t("languageInheritanceHelp", {
          defaultValue:
            "Use your instance's default language or set a personal override.",
        })} ${t("languageIncompleteNote", {
          defaultValue:
            "French and German translations are not yet complete. English is used as fallback.",
        })}`}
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
        {message && (
          <SettingsFeedbackBanner
            message={message.text}
            isError={message.isError}
          />
        )}
      </FormSection>
    </div>
  );
}

export function SettingsLanguagePage() {
  return <Navigate to="/settings/appearance#localization" replace />;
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
