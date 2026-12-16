import { NavLink, Outlet, useNavigate, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useThemeContext } from "../../theme/ThemeProvider";
import { themeRegistry, resolveThemeIdentity } from "../../theme/registry";
import {
  clearCachedVisualThemeId,
  setCachedVisualThemeId,
} from "../../theme/appearanceCache";
import { notifyApplicationFontChanged } from "../../fonts/font-events";
import { useInstance } from "../instance-context";
import { useEffect, useState, useCallback, useRef } from "react";
import {
  api,
  fetchSelfProfile,
  formatApiError,
  type SelfUserProfile,
} from "../api";
import { Link } from "react-router";
import { userProfilePath } from "../../routes/paths";
import { Button } from "../../components/primitives";
import { AvatarCropDialog, UserAvatar } from "../../components/users";
import { FontPicker } from "../../fonts/FontPicker";
import type { FontSelection } from "../../fonts/types";
import styles from "./pages.module.css";
import { useAuth, useAnyPermission, usePermission } from "../auth-context";
import {
  ADMIN_AREA_PERMISSIONS,
  PERMISSIONS,
} from "@shared/permissions";
import { normalizeUsername, validateUsername } from "@shared/username";
import { useAnimationPolicy } from "../../animation/useAnimationPolicy";
import type { AnimationPreference } from "@shared/settings";
import {
  clearStoredDeviceId,
  getStoredDeviceId,
  setStoredDeviceId,
} from "../device-storage";

export function SettingsLayout() {
  const { t } = useTranslation(["settings", "common"]);
  const links = [
    ["account", "/settings/account"],
    ["connections", "/settings/connections"],
    ["profile", "/settings/profile"],
    ["appearance", "/settings/appearance"],
    ["language", "/settings/language"],
    ["privacy", "/settings/privacy"],
    ["notifications", "/settings/notifications"],
    ["playback", "/settings/playback"],
    ["reader", "/settings/reader"],
    ["downloads", "/settings/downloads"],
    ["devices", "/settings/devices"],
    ["libraryView", "/settings/library"],
    ["metadata", "/settings/metadata"],
    ["imports", "/settings/imports"],
  ] as const;

  return (
    <div className={styles.settingsShell}>
      <nav className={styles.settingsSidebar} aria-label={t("common:settings")}>
        <div className={styles.settingsSidebarTitle}>
          {t("common:settings")}
        </div>
        {links.map(([key, to]) => (
          <NavLink
            key={key}
            to={to}
            end
            className={({ isActive }) =>
              isActive ? styles.settingsNavActive : undefined
            }
          >
            {t(key)}
          </NavLink>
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
  const [message, setMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [fontFamilyId, setFontFamilyId] = useState<string | null>(null);
  const [fontMessage, setFontMessage] = useState<{ text: string; isError: boolean } | null>(null);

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
          setMessage({ text: t("settings:appearanceSaveError"), isError: true });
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
    <div>
      <h2>{t("settings:appearance")}</h2>
      <p className={styles.lead}>
        {t("appearancePersonalScope", {
          defaultValue:
            "These appearance settings apply only to your account. Instance defaults are configured by an administrator ({{theme}}, {{mode}}).",
          theme: instanceThemeName,
          mode: defaultTheme,
        })}
      </p>
      <div className={styles.settingsField}>
        <label htmlFor="visual-theme">{t("visualTheme")}</label>
        <select
          id="visual-theme"
          value={identity ?? ""}
          disabled={saving || identityLoading}
          onChange={(e) => void onIdentityChange(e.target.value || null)}
        >
          <option value="">
            {t("followInstanceTheme")} ({instanceThemeName})
          </option>
          {themeRegistry.map((entry) => (
            <option value={entry.id} key={entry.id}>
              {entry.name}
            </option>
          ))}
        </select>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="app-theme">{t("theme")}</label>
        <select
          id="app-theme"
          value={preference}
          disabled={saving}
          onChange={(e) =>
            void onThemeChange(e.target.value as "light" | "dark" | "system")
          }
        >
          <option value="system">{t("themeSystem")}</option>
          <option value="light">{t("themeLight")}</option>
          <option value="dark">{t("themeDark")}</option>
        </select>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="animation-preference">{t("animationPreference")}</label>
        <select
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
        </select>
      </div>
      <p className={styles.lead}>
        {t("settings:animationPreferenceHelp")}{" "}
        {!animationsEnabled &&
          t("instanceAnimationsDisabledNote", {
            defaultValue:
              "Decorative animations are currently disabled instance-wide by an administrator.",
          })}
      </p>
      {message && (
        <p
          className={styles.settingsMessage}
          role={message.isError ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
      <h3>{t("fonts:fontSection")}</h3>
      <p className={styles.lead}>{t("fonts:fontSectionHelp")}</p>
      <div className={styles.settingsField}>
        <label htmlFor="app-font">{t("fonts:applicationFont")}</label>
        <FontPicker
          id="app-font"
          value={fontFamilyId}
          onChange={(sel) => void onFontChange(sel)}
          disabled={saving || identityLoading}
        />
      </div>
      <div className={styles.settingsField}>
        <Button
          type="button"
          disabled={saving || fontFamilyId === null}
          onClick={() =>
            void onFontChange({
              familyId: null,
              cssFamily: null,
              displayLabel: null,
            })
          }
        >
          {t("fonts:resetToDefault")}
        </Button>
      </div>
      <PersonalFontUploads />
      {fontMessage && (
        <p
          className={styles.settingsMessage}
          role={fontMessage.isError ? "alert" : "status"}
        >
          {fontMessage.text}
        </p>
      )}
    </div>
  );
}

function PersonalFontUploads() {
  const { t } = useTranslation("fonts");
  const canUpload = usePermission(PERMISSIONS.FONTS_UPLOAD);
  const canManage = usePermission(PERMISSIONS.FONTS_MANAGE);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [contributions, setContributions] = useState<
    Array<{ id: string; faceId: string; createdAt: string }>
  >([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    if (!window.confirm(t("removeFontConfirm"))) return;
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
    <section className={styles.settingsSection}>
      <h3>{t("myUploads")}</h3>
      <p className={styles.lead}>{t("uploadFontHelp")}</p>
      <p className={styles.lead}>{t("licensingGuidance")}</p>
      <input
        ref={fileInputRef}
        type="file"
        accept=".woff2,.woff,.ttf,.otf"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void onUpload(e.target.files);
          e.target.value = "";
        }}
      />
      <Button
        type="button"
        disabled={busy}
        onClick={() => fileInputRef.current?.click()}
      >
        {t("uploadFont")}
      </Button>
      {contributions.length === 0 ? (
        <p className={styles.lead}>{t("noUploads")}</p>
      ) : (
        <ul>
          {contributions.map((item) => (
            <li key={item.id}>
              <span>{new Date(item.createdAt).toLocaleString()}</span>{" "}
              <Button
                type="button"
                disabled={busy}
                onClick={() => void onRemove(item.id)}
              >
                {t("removeFont")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {message && (
        <p className={styles.settingsMessage} role="status">
          {message}
        </p>
      )}
    </section>
  );
}

export function SettingsPrivacyPage() {
  const { t } = useTranslation("settings");
  type ActivityLevel = "private" | "friends" | "public";
  const [activityVisibility, setActivityVisibility] =
    useState<ActivityLevel>("private");
  const [profileVisibility, setProfileVisibility] = useState<
    "public" | "members" | "private"
  >("public");
  const [ratingsVisibility, setRatingsVisibility] =
    useState<ActivityLevel>("private");
  const [historyVisibility, setHistoryVisibility] =
    useState<ActivityLevel>("private");
  const [statsVisibility, setStatsVisibility] =
    useState<ActivityLevel>("private");
  const [presenceEnabled, setPresenceEnabled] = useState(true);
  const [instancePresenceEnabled, setInstancePresenceEnabled] = useState(true);
  const [presenceVisibility, setPresenceVisibility] =
    useState<ActivityLevel>("private");
  const [readerEnabled, setReaderEnabled] = useState(true);
  const [playerEnabled, setPlayerEnabled] = useState(true);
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
          profileVisibility: "public" | "members" | "private";
          ratingsVisibility?: ActivityLevel;
          historyVisibility?: ActivityLevel;
          statsVisibility?: ActivityLevel;
        };
      }>("/settings/privacy"),
      api<{
        data: {
          enabled: boolean;
          visibility: ActivityLevel;
          readerEnabled: boolean;
          playerEnabled: boolean;
          instanceEnabled?: boolean;
        };
      }>("/settings/presence"),
    ])
      .then(([privacyRes, presenceRes]) => {
        setActivityVisibility(privacyRes.data.activityVisibility);
        setProfileVisibility(privacyRes.data.profileVisibility);
        setRatingsVisibility(privacyRes.data.ratingsVisibility ?? "private");
        setHistoryVisibility(privacyRes.data.historyVisibility ?? "private");
        setStatsVisibility(privacyRes.data.statsVisibility ?? "private");
        setPresenceEnabled(presenceRes.data.enabled);
        setPresenceVisibility(presenceRes.data.visibility);
        setReaderEnabled(presenceRes.data.readerEnabled);
        setPlayerEnabled(presenceRes.data.playerEnabled);
        setInstancePresenceEnabled(presenceRes.data.instanceEnabled ?? true);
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
      profileVisibility: "public" | "members" | "private";
      ratingsVisibility: ActivityLevel;
      historyVisibility: ActivityLevel;
      statsVisibility: ActivityLevel;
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
      <div>
        <h2>{t("privacy")}</h2>
        <p>{t("loading", { defaultValue: "Loading…" })}</p>
      </div>
    );
  }

  return (
    <div>
      <h2>{t("privacy")}</h2>
      <p className={styles.lead}>
        {t("privacyProfileHelp", {
          defaultValue:
            "Profile visibility is authoritative here. Public means any signed-in Feylore user; club members only means shared club members; private means only you.",
        })}
      </p>
      <div className={styles.settingsField}>
        <label htmlFor="profile-visibility-authoritative">
          {t("profileVisibility")}
        </label>
        <select
          id="profile-visibility-authoritative"
          value={profileVisibility}
          disabled={saving}
          onChange={(e) => {
            const prev = profileVisibility;
            const next = e.target.value as "public" | "members" | "private";
            setProfileVisibility(next);
            void patchPrivacy({ profileVisibility: next }, () =>
              setProfileVisibility(prev),
            );
          }}
        >
          <option value="public">
            {t("visibilityPublic", { defaultValue: "Public" })}
          </option>
          <option value="members">
            {t("visibilityMembers", { defaultValue: "Club members only" })}
          </option>
          <option value="private">
            {t("visibilityPrivate", { defaultValue: "Private" })}
          </option>
        </select>
      </div>
      <p className={styles.lead}>{t("privacyActivityHelp")}</p>
      <div className={styles.settingsField}>
        <label htmlFor="activity-visibility">{t("activityVisibility")}</label>
        <select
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
        </select>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="ratings-visibility">
          {t("ratingsVisibility", { defaultValue: "Ratings & reviews visibility" })}
        </label>
        <select
          id="ratings-visibility"
          value={ratingsVisibility}
          disabled={saving}
          onChange={(e) => {
            const prev = ratingsVisibility;
            const next = e.target.value as ActivityLevel;
            setRatingsVisibility(next);
            void patchPrivacy({ ratingsVisibility: next }, () =>
              setRatingsVisibility(prev),
            );
          }}
        >
          <option value="private">{t("activityVisibilityPrivate")}</option>
          <option value="friends">{t("activityVisibilityFriends")}</option>
          <option value="public">{t("activityVisibilityPublic")}</option>
        </select>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="history-visibility">
          {t("historyVisibility", {
            defaultValue: "Reading, listening & watching history visibility",
          })}
        </label>
        <select
          id="history-visibility"
          value={historyVisibility}
          disabled={saving}
          onChange={(e) => {
            const prev = historyVisibility;
            const next = e.target.value as ActivityLevel;
            setHistoryVisibility(next);
            void patchPrivacy({ historyVisibility: next }, () =>
              setHistoryVisibility(prev),
            );
          }}
        >
          <option value="private">{t("activityVisibilityPrivate")}</option>
          <option value="friends">{t("activityVisibilityFriends")}</option>
          <option value="public">{t("activityVisibilityPublic")}</option>
        </select>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="stats-visibility">
          {t("statsVisibility", { defaultValue: "Statistics visibility" })}
        </label>
        <select
          id="stats-visibility"
          value={statsVisibility}
          disabled={saving}
          onChange={(e) => {
            const prev = statsVisibility;
            const next = e.target.value as ActivityLevel;
            setStatsVisibility(next);
            void patchPrivacy({ statsVisibility: next }, () =>
              setStatsVisibility(prev),
            );
          }}
        >
          <option value="private">{t("activityVisibilityPrivate")}</option>
          <option value="friends">{t("activityVisibilityFriends")}</option>
          <option value="public">{t("activityVisibilityPublic")}</option>
        </select>
      </div>
      {message && (
        <p
          className={styles.settingsMessage}
          role={message.isError ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
      <h3>{t("presenceTitle", { defaultValue: "Presence" })}</h3>
      <p className={styles.lead}>
        {t("presenceHelp", {
          defaultValue:
            "Show what you are reading, listening to, or watching on your profile. Enforced server-side.",
        })}
      </p>
      {!instancePresenceEnabled && (
        <p role="status" className={styles.settingsMessage}>
          {t("presenceDisabledByAdmin", {
            defaultValue:
              "Live media presence is currently disabled instance-wide by an administrator.",
          })}
        </p>
      )}
      <div className={styles.settingsField}>
        <label>
          <input
            type="checkbox"
            checked={presenceEnabled}
            disabled={saving || !instancePresenceEnabled}
            onChange={(e) => {
              const prev = presenceEnabled;
              const next = e.target.checked;
              setPresenceEnabled(next);
              void savePresence({ enabled: next }, () =>
                setPresenceEnabled(prev),
              );
            }}
          />{" "}
          {t("presenceEnabled", { defaultValue: "Show my media activity" })}
        </label>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="presence-visibility">
          {t("presenceVisibility", { defaultValue: "Visibility" })}
        </label>
        <select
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
          <option value="private">{t("activityVisibilityPrivate")}</option>
          <option value="friends">{t("activityVisibilityFriends")}</option>
          <option value="public">{t("activityVisibilityPublic")}</option>
        </select>
      </div>
      <div className={styles.settingsField}>
        <label>
          <input
            type="checkbox"
            checked={readerEnabled}
            disabled={saving || !presenceEnabled || !instancePresenceEnabled}
            onChange={(e) => {
              const prev = readerEnabled;
              const next = e.target.checked;
              setReaderEnabled(next);
              void savePresence({ readerEnabled: next }, () =>
                setReaderEnabled(prev),
              );
            }}
          />{" "}
          {t("presenceReader", { defaultValue: "Feylore Reader" })}
        </label>
      </div>
      <div className={styles.settingsField}>
        <label>
          <input
            type="checkbox"
            checked={playerEnabled}
            disabled={saving || !presenceEnabled || !instancePresenceEnabled}
            onChange={(e) => {
              const prev = playerEnabled;
              const next = e.target.checked;
              setPlayerEnabled(next);
              void savePresence({ playerEnabled: next }, () =>
                setPlayerEnabled(prev),
              );
            }}
          />{" "}
          {t("presencePlayer", { defaultValue: "Feylore Player" })}
        </label>
      </div>
    </div>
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
  const [searchParams, setSearchParams] = useSearchParams();
  const avatarInputRef = useRef<HTMLInputElement>(null);

  const [profile, setProfile] = useState<SelfUserProfile | null>(null);
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>();
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [avatarDialogError, setAvatarDialogError] = useState<string | null>(
    null,
  );

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [profileMessage, setProfileMessage] = useState<StatusFeedback | null>(
    null,
  );
  const [usernameMessage, setUsernameMessage] = useState<StatusFeedback | null>(
    null,
  );
  const [passwordMessage, setPasswordMessage] = useState<StatusFeedback | null>(
    null,
  );
  const [identityMessage, setIdentityMessage] = useState<StatusFeedback | null>(
    null,
  );
  const [recoveryMessage, setRecoveryMessage] = useState<StatusFeedback | null>(
    null,
  );

  const [profileLoading, setProfileLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingUsername, setSavingUsername] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [savingIdentity, setSavingIdentity] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);

  const [methods, setMethods] = useState<{
    internal: boolean;
    oidc: boolean;
    recovery?: boolean;
    passwordReset?: boolean;
  } | null>(null);
  const [identities, setIdentities] = useState<
    Array<{
      id: string;
      providerKey: string;
      issuer: string;
      email: string | null;
      displayName: string | null;
      linkedAt: string;
      lastLoginAt: string | null;
    }>
  >([]);

  const applySelfProfile = useCallback((next: SelfUserProfile) => {
    setProfile(next);
    setDisplayName(next.displayName);
    setUsername(next.username);
    setBio(next.bio ?? "");
    setAvatarUrl(next.avatarUrl);
  }, []);

  const loadIdentities = useCallback(async () => {
    try {
      const res = await api<{
        data: Array<{
          id: string;
          providerKey: string;
          issuer: string;
          email: string | null;
          displayName: string | null;
          linkedAt: string;
          lastLoginAt: string | null;
        }>;
      }>("/auth/identities");
      setIdentities(res.data);
    } catch {
      setIdentities([]);
    }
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

  useEffect(() => {
    const authError = searchParams.get("auth_error");
    const oidcLinked = searchParams.get("oidc_linked");
    if (authError) {
      setIdentityMessage({ text: authError, isError: true });
      const next = new URLSearchParams(searchParams);
      next.delete("auth_error");
      setSearchParams(next, { replace: true });
    } else if (oidcLinked) {
      setIdentityMessage({
        text: t("identityLinked", { defaultValue: "OIDC identity linked." }),
        isError: false,
      });
      const next = new URLSearchParams(searchParams);
      next.delete("oidc_linked");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, t]);

  useEffect(() => {
    let active = true;
    void api<{
      data: {
        internal: boolean;
        oidc: boolean;
        recovery?: boolean;
        passwordReset?: boolean;
      };
    }>("/auth/methods")
      .then((res) => {
        if (!active) return;
        setMethods(res.data);
        if (res.data.oidc) {
          void loadIdentities();
        }
      })
      .catch(() => {
        if (active) setMethods({ internal: true, oidc: false });
      });
    return () => {
      active = false;
    };
  }, [loadIdentities]);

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
    const current = normalizeUsername(profile?.username ?? user?.username ?? "");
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

  async function changePassword(e: React.FormEvent) {
    e.preventDefault();
    if (user?.hasPassword && !currentPassword) {
      setPasswordMessage({
        text: t("currentPasswordRequired", {
          defaultValue: "Current password is required.",
        }),
        isError: true,
      });
      return;
    }
    if (newPassword.length < 8) {
      setPasswordMessage({
        text: t("passwordMinLength", {
          defaultValue: "New password must be at least 8 characters.",
        }),
        isError: true,
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMessage({
        text: t("auth:passwordsDoNotMatch", {
          defaultValue: "Passwords do not match.",
        }),
        isError: true,
      });
      return;
    }

    setSavingPassword(true);
    setPasswordMessage(null);
    try {
      const body: { newPassword: string; currentPassword?: string } = {
        newPassword,
      };
      if (user?.hasPassword) {
        body.currentPassword = currentPassword;
      }
      await api("/auth/password", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      await refresh();
      setPasswordMessage({
        text: user?.hasPassword
          ? t("passwordSaved", {
              defaultValue:
                "Password updated. Other active sessions were signed out.",
            })
          : t("passwordSet", { defaultValue: "Password set." }),
        isError: false,
      });
    } catch (err) {
      setPasswordMessage({
        text: formatApiError(
          err,
          t("passwordSaveError", {
            defaultValue: "Could not change password.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSavingPassword(false);
    }
  }

  async function linkOidc() {
    setIdentityMessage(null);
    setSavingIdentity(true);
    try {
      const res = await api<{ data: { url: string } }>("/auth/oidc/link", {
        method: "POST",
        body: JSON.stringify({}),
      });
      window.location.href = res.data.url;
    } catch (err) {
      setIdentityMessage({
        text: formatApiError(
          err,
          t("identityLinkError", {
            defaultValue: "Could not start account linking.",
          }),
        ),
        isError: true,
      });
      setSavingIdentity(false);
    }
  }

  async function unlinkOidc(providerKey: string) {
    if (
      !window.confirm(
        t("unlinkAccountConfirm", {
          defaultValue: "Unlink this OIDC identity from your Feylore account?",
        }),
      )
    ) {
      return;
    }
    setIdentityMessage(null);
    setSavingIdentity(true);
    try {
      await api("/auth/oidc/link", {
        method: "DELETE",
        body: JSON.stringify({ providerKey }),
      });
      await loadIdentities();
      setIdentityMessage({
        text: t("identityUnlinked", {
          defaultValue: "OIDC identity unlinked.",
        }),
        isError: false,
      });
    } catch (err) {
      setIdentityMessage({
        text: formatApiError(
          err,
          t("identityUnlinkError", {
            defaultValue: "Could not unlink identity.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSavingIdentity(false);
    }
  }

  async function sendSelfPasswordReset() {
    if (!user) return;
    setSendingReset(true);
    setRecoveryMessage(null);
    try {
      await api("/auth/password-reset/request", {
        method: "POST",
        body: JSON.stringify({ email: user.email }),
      });
      setRecoveryMessage({
        text: t("resetPasswordSent", {
          defaultValue:
            "If email delivery is configured for this account, a password reset link has been sent.",
        }),
        isError: false,
      });
    } catch (err) {
      setRecoveryMessage({
        text: formatApiError(
          err,
          t("resetPasswordError", {
            defaultValue: "Could not send password reset email.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSendingReset(false);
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
  const soleAuthOidc = !user.hasPassword && identities.length <= 1;

  return (
    <div>
      <h2>{t("account")}</h2>
      <section className={styles.settingsSection}>
        <form onSubmit={(e) => void saveProfile(e)}>
          <div className={styles.settingsField}>
            <label htmlFor="account-email">
              {t("email", { defaultValue: "Email" })}
            </label>
            <input id="account-email" value={user.email} disabled />
          </div>
          <div className={styles.settingsField}>
            <label htmlFor="account-username">
              {t("username", { defaultValue: "Username" })}
            </label>
            <p className={styles.lead}>@{profile?.username ?? user.username}</p>
            <p className={styles.profileUrlPreview}>
              {t("profileUrl", { defaultValue: "Your profile" })}:{" "}
              <Link to={userProfilePath(profile?.username ?? user.username)}>
                {userProfilePath(profile?.username ?? user.username)}
              </Link>{" "}
              ·{" "}
              <Link to="/settings/profile">
                {t("editProfileLayout", { defaultValue: "Customize profile" })}
              </Link>{" "}
              ·{" "}
              <Link to="/settings/privacy">
                {t("manageVisibilityInPrivacy", {
                  defaultValue: "Manage visibility in Privacy",
                })}
              </Link>
            </p>
          </div>
          <div className={styles.settingsField}>
            <label htmlFor="account-avatar">
              {t("avatar", { defaultValue: "Avatar" })}
            </label>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "0.75rem",
              }}
            >
              <UserAvatar
                displayName={profile?.displayName ?? user.displayName}
                username={profile?.username ?? user.username}
                avatarUrl={avatarUrl}
                size="lg"
              />
              <input
                ref={avatarInputRef}
                id="account-avatar"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                hidden
                disabled={profileLoading || !profile || savingAvatar}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) handleAvatarFileSelect(file);
                }}
              />
              <Button
                type="button"
                disabled={profileLoading || !profile || savingAvatar}
                onClick={() => avatarInputRef.current?.click()}
              >
                {avatarUrl
                  ? t("changeAvatar", { defaultValue: "Change avatar" })
                  : t("uploadAvatar", { defaultValue: "Upload avatar" })}
              </Button>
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
          </div>
          <div className={styles.settingsField}>
            <label htmlFor="account-display-name">
              {t("displayName", { defaultValue: "Display name" })}
            </label>
            <input
              id="account-display-name"
              value={displayName}
              required
              maxLength={100}
              disabled={profileLoading || !profile || savingProfile}
              onChange={(e) => setDisplayName(e.target.value)}
            />
          </div>
          <div className={styles.settingsField}>
            <label htmlFor="account-bio">
              {t("bio", { defaultValue: "Bio" })}
            </label>
            <textarea
              id="account-bio"
              value={bio}
              rows={4}
              maxLength={500}
              disabled={profileLoading || !profile || savingProfile}
              onChange={(e) => setBio(e.target.value)}
            />
          </div>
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
            <p
              className={styles.settingsMessage}
              role={profileMessage.isError ? "alert" : "status"}
            >
              {profileMessage.text}
            </p>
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
      </section>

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

      {methods?.oidc && (
        <section className={styles.settingsSection}>
          <h3>{t("linkedAccounts", { defaultValue: "Linked accounts" })}</h3>
          {identities.length === 0 ? (
            <p className={styles.lead}>
              {t("noLinkedAccounts", {
                defaultValue: "No OIDC identity is linked to this account.",
              })}
            </p>
          ) : (
            <ul className={styles.list}>
              {identities.map((identity) => (
                <li key={identity.id} className={styles.listItem}>
                  <strong>
                    {identity.displayName ?? identity.email ?? identity.issuer}
                  </strong>
                  {identity.email && identity.displayName && (
                    <p className={styles.lead}>{identity.email}</p>
                  )}
                  <p className={styles.lead}>{identity.issuer}</p>
                  <p className={styles.lead}>
                    {t("identityLinkedAt", { defaultValue: "Linked" })}:{" "}
                    {new Date(identity.linkedAt).toLocaleString()}
                    {identity.lastLoginAt && (
                      <>
                        {" · "}
                        {t("identityLastLogin", {
                          defaultValue: "Last sign-in",
                        })}
                        : {new Date(identity.lastLoginAt).toLocaleString()}
                      </>
                    )}
                  </p>
                  <Button
                    type="button"
                    disabled={savingIdentity || soleAuthOidc}
                    onClick={() => void unlinkOidc(identity.providerKey)}
                  >
                    {t("unlinkAccount", { defaultValue: "Unlink" })}
                  </Button>
                  {soleAuthOidc && (
                    <p className={styles.lead}>
                      {t("unlinkRequiresPassword", {
                        defaultValue:
                          "Set a local password before unlinking your only sign-in method.",
                      })}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
          {identities.length === 0 && (
            <Button
              type="button"
              variant="primary"
              disabled={savingIdentity}
              onClick={() => void linkOidc()}
            >
              {t("linkOidc", { defaultValue: "Link OIDC account" })}
            </Button>
          )}
          {identityMessage && (
            <p
              className={styles.settingsMessage}
              role={identityMessage.isError ? "alert" : "status"}
            >
              {identityMessage.text}
            </p>
          )}
        </section>
      )}

      {(methods?.internal || user.hasPassword) && (
        <section className={styles.settingsSection}>
          <h3>
            {user.hasPassword
              ? t("changePassword", { defaultValue: "Change password" })
              : t("setPassword", { defaultValue: "Set password" })}
          </h3>
          <form onSubmit={(e) => void changePassword(e)}>
            {user.hasPassword && (
              <div className={styles.settingsField}>
                <label htmlFor="current-password">
                  {t("currentPassword", { defaultValue: "Current password" })}
                </label>
                <input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  disabled={savingPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </div>
            )}
            <div className={styles.settingsField}>
              <label htmlFor="new-password">
                {t("newPassword", { defaultValue: "New password" })}
              </label>
              <input
                id="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPassword}
                disabled={savingPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </div>
            <div className={styles.settingsField}>
              <label htmlFor="confirm-new-password">
                {t("auth:confirmPassword", {
                  defaultValue: "Confirm password",
                })}
              </label>
              <input
                id="confirm-new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                disabled={savingPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </div>
            <Button type="submit" variant="primary" disabled={savingPassword}>
              {savingPassword
                ? t("saving", { defaultValue: "Saving…" })
                : t("save")}
            </Button>
            {passwordMessage && (
              <p
                className={styles.settingsMessage}
                role={passwordMessage.isError ? "alert" : "status"}
              >
                {passwordMessage.text}
              </p>
            )}
          </form>
        </section>
      )}

      <section className={styles.settingsSection}>
        <h3>{t("recoveryMethods", { defaultValue: "Account recovery" })}</h3>
        <ul className={styles.list}>
          {methods?.oidc && (
            <li className={styles.listItem}>
              {t("recoveryOidc", {
                defaultValue: "Sign in with your identity provider.",
              })}
            </li>
          )}
          {methods?.passwordReset ? (
            <li className={styles.listItem}>
              <p>
                {t("recoveryPasswordReset", {
                  defaultValue:
                    "Email password reset is enabled on this instance.",
                })}
              </p>
              <Button
                type="button"
                disabled={sendingReset}
                onClick={() => void sendSelfPasswordReset()}
              >
                {t("resetPasswordRequest", { defaultValue: "Send reset link" })}
              </Button>
            </li>
          ) : (
            <li className={styles.listItem}>
              {t("recoveryAdminAssisted", {
                defaultValue:
                  "Email password reset is not configured on this instance. If you lose access to your password, ask an instance administrator to reset it.",
              })}
            </li>
          )}
          {methods?.recovery && (
            <li className={styles.listItem}>
              {t("recoveryBreakGlass", {
                defaultValue:
                  "Password sign-in remains available as a break-glass option when internal login is disabled.",
              })}
            </li>
          )}
        </ul>
        {recoveryMessage && (
          <p
            className={styles.settingsMessage}
            role={recoveryMessage.isError ? "alert" : "status"}
          >
            {recoveryMessage.text}
          </p>
        )}
      </section>

      <section className={styles.settingsSection}>
        <h3>
          {t("rolesAndPermissions", { defaultValue: "Roles & permissions" })}
        </h3>
        <p className={styles.lead}>
          {t("rolesAndPermissionsHelp", {
            defaultValue:
              "Your assigned roles determine what you can read, edit, and manage on this instance.",
          })}
        </p>
        <p>
          <strong>{t("assignedRoles", { defaultValue: "Roles" })}:</strong>{" "}
          {user.roleNames.length > 0
            ? user.roleNames.join(", ")
            : t("noRolesAssigned", { defaultValue: "None" })}
        </p>
        <details style={{ marginTop: "0.5rem" }}>
          <summary>
            {t("effectivePermissionsCount", {
              defaultValue: "View effective permissions ({{count}})",
              count: user.permissions.length,
            })}
          </summary>
          <ul className={styles.list} style={{ marginTop: "0.5rem" }}>
            {Object.entries(groupedPermissions)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([group, perms]) => (
                <li key={group} className={styles.listItem}>
                  <strong>{group}</strong>: {perms.sort().join(", ")}
                </li>
              ))}
          </ul>
        </details>
        {canAdmin && (
          <p className={styles.lead} style={{ marginTop: "0.5rem" }}>
            <Link to="/admin/access/roles">
              {t("manageInstanceRoles", {
                defaultValue: "Manage instance roles in Administration",
              })}
            </Link>
          </p>
        )}
      </section>
    </div>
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
    <div>
      <h2>{t("language")}</h2>
      <p className={styles.lead}>
        {t("languageIncompleteNote", {
          defaultValue:
            "French and German translations are not yet complete. English is used as fallback.",
        })}
      </p>
      <div className={styles.settingsField}>
        <label htmlFor="locale-select">{t("language")}</label>
        <select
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
        </select>
      </div>
      {message && (
        <p
          className={styles.settingsMessage}
          role={message.isError ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
    </div>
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

  async function saveDevice(device: DeviceRow, nextSettings?: Record<string, unknown>) {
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

  async function revokeDevice(id: string) {
    const currentSession = sessions?.find((s) => s.isCurrent);
    const affectsCurrentSession = currentSession?.deviceId === id;
    if (
      !window.confirm(
        affectsCurrentSession
          ? t("revokeCurrentDeviceConfirm", {
              defaultValue:
                "Revoking this device will sign you out of your current session immediately. Continue?",
            })
          : t("revokeDeviceConfirm", {
              defaultValue:
                "Revoke this device and sign out all sessions linked to it?",
            }),
      )
    ) {
      return;
    }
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

  async function revokeSession(id: string) {
    setMessage(null);
    try {
      await api(`/auth/sessions/${id}`, { method: "DELETE" });
      await load();
      setMessage({
        text: t("sessionRevoked", { defaultValue: "Session signed out." }),
        isError: false,
      });
    } catch (err) {
      setMessage({
        text: formatApiError(
          err,
          t("sessionError", { defaultValue: "Session action failed." }),
        ),
        isError: true,
      });
    }
  }

  async function revokeOtherSessions() {
    if (
      !window.confirm(
        t("revokeOtherSessionsConfirm", {
          defaultValue: "Sign out all other active sessions on your account?",
        }),
      )
    ) {
      return;
    }
    setMessage(null);
    try {
      await api("/auth/sessions?others=true", { method: "DELETE" });
      await load();
      setMessage({
        text: t("sessionsRevoked", {
          defaultValue: "Other sessions signed out.",
        }),
        isError: false,
      });
    } catch (err) {
      setMessage({
        text: formatApiError(
          err,
          t("sessionError", { defaultValue: "Session action failed." }),
        ),
        isError: true,
      });
    }
  }

  const currentDeviceId = getStoredDeviceId();

  return (
    <div>
      <h2>{t("devices")}</h2>
      <p className={styles.lead}>
        {t("devicesHelp", {
          defaultValue:
            "Device settings apply only to the selected device. Account-wide preferences live in Appearance, Playback, Reader, and other settings sections.",
        })}{" "}
        <Link to="/settings/downloads">
          {t("manageDownloadPreferences", {
            defaultValue: "Manage offline & download settings",
          })}
        </Link>
      </p>
      {canManageDevices ? (
        <>
          <form
            onSubmit={(e) => void registerDevice(e)}
            className={styles.settingsSection}
          >
            <div className={styles.settingsField}>
              <label htmlFor="device-name">
                {t("deviceName", { defaultValue: "Device name" })}
              </label>
              <input
                id="device-name"
                value={deviceName}
                required
                maxLength={100}
                onChange={(e) => setDeviceName(e.target.value)}
              />
            </div>
            <Button type="submit" variant="primary">
              {t("registerDevice", { defaultValue: "Register device" })}
            </Button>
          </form>
          {devices === null ? (
            <p>{t("loading", { defaultValue: "Loading…" })}</p>
          ) : devices.length === 0 ? (
            <p className={styles.lead}>
              {t("noRegisteredDevices", {
                defaultValue: "No registered devices yet.",
              })}
            </p>
          ) : (
            <ul className={styles.list}>
              {devices.map((device) => {
                const wifiOnly = Boolean(device.settingsJson?.wifiOnlyDownloads);
                const isThisBrowser = currentDeviceId === device.id;
                return (
                  <li key={device.id} className={styles.listItem}>
                    <div className={styles.settingsField}>
                      <label htmlFor={`device-name-${device.id}`}>
                        {t("deviceName", { defaultValue: "Device name" })}
                        {isThisBrowser &&
                          ` (${t("currentDevice", { defaultValue: "This browser" })})`}
                      </label>
                      <input
                        id={`device-name-${device.id}`}
                        value={editingNames[device.id] ?? device.name}
                        onChange={(e) =>
                          setEditingNames((prev) => ({
                            ...prev,
                            [device.id]: e.target.value,
                          }))
                        }
                      />
                    </div>
                    {device.userAgent && (
                      <p className={styles.lead}>{device.userAgent}</p>
                    )}
                    <p className={styles.lead}>
                      {t("lastSeen", { defaultValue: "Last seen" })}:{" "}
                      {new Date(device.lastSeenAt).toLocaleString()}
                    </p>
                    <div className={styles.settingsField}>
                      <label>
                        <input
                          type="checkbox"
                          checked={wifiOnly}
                          onChange={(e) =>
                            void saveDevice(device, {
                              ...(device.settingsJson ?? {}),
                              wifiOnlyDownloads: e.target.checked,
                            })
                          }
                        />{" "}
                        {t("deviceWifiOnlyDownloads", {
                          defaultValue:
                            "Prefer Wi-Fi / unmetered connections for downloads on this device",
                        })}
                      </label>
                    </div>
                    <div
                      style={{
                        display: "flex",
                        gap: "0.5rem",
                        flexWrap: "wrap",
                      }}
                    >
                      <Button
                        type="button"
                        onClick={() => void saveDevice(device)}
                      >
                        {t("saveDevice", { defaultValue: "Save device" })}
                      </Button>
                      <Button
                        type="button"
                        onClick={() => void revokeDevice(device.id)}
                      >
                        {t("revokeDevice", { defaultValue: "Revoke" })}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <p className={styles.lead}>
          {t("devicesPermissionNote", {
            defaultValue:
              "Device registration is managed by accounts with device permissions. You can still view and sign out your active sessions below.",
          })}
        </p>
      )}
      <section className={styles.settingsSection}>
        <h3>{t("sessions")}</h3>
        <p className={styles.lead}>{t("sessionsHelp")}</p>
        {sessions === null ? (
          <p>{t("loading", { defaultValue: "Loading…" })}</p>
        ) : sessions.length === 0 ? (
          <p className={styles.lead}>—</p>
        ) : (
          <>
            <ul className={styles.list}>
              {sessions.map((session) => (
                <li key={session.id} className={styles.listItem}>
                  <p>
                    {session.deviceName ??
                      session.userAgent ??
                      t("sessions", { defaultValue: "Session" })}
                    {session.isCurrent && (
                      <>
                        {" "}
                        ({t("currentSession", { defaultValue: "This device" })})
                      </>
                    )}
                  </p>
                  {session.ipAddress && (
                    <p className={styles.lead}>{session.ipAddress}</p>
                  )}
                  <p className={styles.lead}>
                    {new Date(session.createdAt).toLocaleString()}
                  </p>
                  {!session.isCurrent && (
                    <Button
                      type="button"
                      onClick={() => void revokeSession(session.id)}
                    >
                      {t("revokeSession", { defaultValue: "Sign out" })}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            {sessions.some((s) => !s.isCurrent) && (
              <Button type="button" onClick={() => void revokeOtherSessions()}>
                {t("revokeOtherSessions", {
                  defaultValue: "Sign out everywhere else",
                })}
              </Button>
            )}
          </>
        )}
      </section>
      {message && (
        <p
          className={styles.settingsMessage}
          role={message.isError ? "alert" : "status"}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
