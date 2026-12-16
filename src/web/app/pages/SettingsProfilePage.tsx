import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { formatUserHandle } from "@shared/user-identity";
import { api, formatApiError } from "../api";
import { useAuth } from "../auth-context";
import { useInstance } from "../instance-context";
import { Button } from "../../components/primitives";
import { UserAvatar } from "../../components/users";
import { ProfileName } from "../../components/profile/ProfileName";
import { PublicIdentitySection } from "../../components/profile/PublicIdentitySection";
import { ARTIFACT_TYPE_LIST } from "../../components/profile/artifactRegistry";
import profileStyles from "../../components/profile/profile.module.css";
import styles from "./pages.module.css";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
} from "../../components/settings/SettingsScaffold";
import {
  PROFILE_USERNAME_ACCENT_STYLES,
  PROFILE_USERNAME_PALETTE,
  PROFILE_USERNAME_STYLES,
  profileColorContrastError,
  type ProfileArtifactSize,
  type ProfileArtifactType,
  type ProfileCosmetics,
  type ProfileUsernameStyle,
} from "@shared/profile-platform";

type Section = "profile" | "customize" | "appearance" | "guestbook";

const SECTIONS: Section[] = ["profile", "customize", "appearance", "guestbook"];

const COLOR_DEFAULT = "default";

function isHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(value);
}

interface ExtendedRow {
  pronouns: string | null;
  bannerFileId: string | null;
  accent: string | null;
  cardStyle: string | null;
  heroTreatment: string | null;
  surfaceTreatment: string | null;
  customCss: string | null;
  cosmetics: ProfileCosmetics;
  guestbookEnabled: boolean;
}

interface ArtifactRow {
  id: string;
  artifactType: ProfileArtifactType;
  config: Record<string, unknown>;
  sortOrder: number;
  size: ProfileArtifactSize;
  isVisible: boolean;
}

interface LinkRow {
  id: string;
  label: string;
  url: string;
  sortOrder: number;
}

export function SettingsProfilePage() {
  const { t } = useTranslation("settings");
  const { customCssEnabled } = useInstance().profiles;
  const [searchParams, setSearchParams] = useSearchParams();
  const [section, setSection] = useState<Section>(() => {
    const next = searchParams.get("section");
    return next && (SECTIONS as string[]).includes(next)
      ? (next as Section)
      : "profile";
  });
  const [extended, setExtended] = useState<ExtendedRow | null>(null);
  const [links, setLinks] = useState<LinkRow[]>([]);
  const [artifacts, setArtifacts] = useState<ArtifactRow[]>([]);
  const [feedback, setFeedback] = useState<{
    text: string;
    isError: boolean;
  } | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const next = searchParams.get("section");
    if (next && (SECTIONS as string[]).includes(next))
      setSection(next as Section);
  }, [searchParams]);

  const selectSection = (key: Section) => {
    setSection(key);
    setFeedback(null);
    setSearchParams(key === "profile" ? {} : { section: key });
  };

  const load = useCallback(async () => {
    const res = await api<{
      data: {
        profile: ExtendedRow;
        links: LinkRow[];
        artifacts: ArtifactRow[];
      };
    }>("/profiles/me/extended");
    setExtended(res.data.profile);
    setLinks(res.data.links);
    setArtifacts(
      res.data.artifacts.slice().sort((a, b) => a.sortOrder - b.sortOrder),
    );
  }, []);

  useEffect(() => {
    void load().catch((err) =>
      setFeedback({
        text: formatApiError(
          err,
          t("profileLoadError", { defaultValue: "Could not load profile." }),
        ),
        isError: true,
      }),
    );
  }, [load, t]);

  async function saveExtended(patch: Partial<ExtendedRow>) {
    setFeedback(null);
    setSaving(true);
    try {
      // Preserve explicit `null` values so users can clear pronouns, accent, or CSS.
      const payload: Record<string, unknown> = {};
      if ("pronouns" in patch) payload.pronouns = patch.pronouns;
      if ("accent" in patch) payload.accent = patch.accent;
      if ("cardStyle" in patch) payload.cardStyle = patch.cardStyle;
      if ("heroTreatment" in patch) payload.heroTreatment = patch.heroTreatment;
      if ("surfaceTreatment" in patch) {
        payload.surfaceTreatment = patch.surfaceTreatment;
      }
      if ("customCss" in patch) payload.customCss = patch.customCss;
      if ("cosmetics" in patch) payload.cosmetics = patch.cosmetics;
      if ("guestbookEnabled" in patch) {
        payload.guestbookEnabled = patch.guestbookEnabled;
      }

      const res = await api<{ data: ExtendedRow }>("/profiles/me", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      setExtended(res.data);
      setFeedback({
        text: t("profileSaved", { defaultValue: "Profile updated." }),
        isError: false,
      });
    } catch (err) {
      setFeedback({
        text: formatApiError(
          err,
          t("profileSaveError", { defaultValue: "Could not save profile." }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  const sectionLabels: Record<Section, string> = {
    profile: t("profileTabProfile", { defaultValue: "Profile" }),
    customize: t("profileTabCustomize", { defaultValue: "Customize" }),
    appearance: t("profileTabAppearance", { defaultValue: "Appearance" }),
    guestbook: t("profileTabGuestbook", { defaultValue: "Guestbook" }),
  };

  return (
    <SettingsPageShell wide>
      <SettingsPageHeader
        title={t("profileSettings", { defaultValue: "Profile" })}
        description={t("profilePageDescription", {
          defaultValue:
            "Customize your public profile details, featured artifacts, appearance, and guestbook.",
        })}
      />
      <nav
        aria-label={t("profileSectionsNav", {
          defaultValue: "Profile sections",
        })}
        className={styles.settingsSectionTabs}
      >
        {SECTIONS.map((key) => (
          <Button
            key={key}
            type="button"
            variant={section === key ? "primary" : "default"}
            onClick={() => selectSection(key)}
            aria-pressed={section === key}
          >
            {sectionLabels[key]}
          </Button>
        ))}
      </nav>
      {feedback && (
        <SettingsFeedbackBanner
          message={feedback.text}
          isError={feedback.isError}
        />
      )}
      {!extended ? (
        <p>{t("loading", { defaultValue: "Loading…" })}</p>
      ) : (
        <>
          {section === "profile" && (
            <ProfileSection
              extended={extended}
              links={links}
              saving={saving}
              onReload={() => void load()}
              onSave={saveExtended}
              onFeedback={setFeedback}
            />
          )}
          {section === "customize" && (
            <CustomizeSection
              artifacts={artifacts}
              onReload={() => void load()}
              onFeedback={setFeedback}
            />
          )}
          {section === "appearance" && (
            <AppearanceSection
              extended={extended}
              saving={saving}
              onSave={saveExtended}
              customCssEnabled={customCssEnabled}
            />
          )}
          {section === "guestbook" && (
            <GuestbookPrefsSection
              extended={extended}
              saving={saving}
              onSave={saveExtended}
            />
          )}
        </>
      )}
    </SettingsPageShell>
  );
}

function ProfileSection({
  extended,
  links,
  saving,
  onReload,
  onSave,
  onFeedback,
}: {
  extended: ExtendedRow;
  links: LinkRow[];
  saving: boolean;
  onReload: () => void;
  onSave: (patch: Partial<ExtendedRow>) => Promise<void>;
  onFeedback: (msg: { text: string; isError: boolean } | null) => void;
}) {
  const { t } = useTranslation("settings");
  const [pronouns, setPronouns] = useState(extended.pronouns ?? "");
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [bannerBusy, setBannerBusy] = useState(false);

  useEffect(() => {
    setPronouns(extended.pronouns ?? "");
  }, [extended.pronouns]);

  const bannerPreviewUrl = extended.bannerFileId
    ? `/api/v1/profiles/me/banner?v=${encodeURIComponent(extended.bannerFileId)}`
    : null;

  async function uploadBanner(file: File) {
    if (file.size > 4 * 1024 * 1024) {
      onFeedback({
        text: t("bannerTooLarge", {
          defaultValue: "Banner must be 4 MB or smaller.",
        }),
        isError: true,
      });
      return;
    }
    setBannerBusy(true);
    onFeedback(null);
    try {
      const form = new FormData();
      form.append("file", file);
      await api("/profiles/me/banner", { method: "POST", body: form });
      onReload();
      onFeedback({
        text: t("bannerSaved", { defaultValue: "Profile banner updated." }),
        isError: false,
      });
    } catch (err) {
      onFeedback({
        text: formatApiError(
          err,
          t("bannerSaveError", {
            defaultValue: "Could not upload profile banner.",
          }),
        ),
        isError: true,
      });
    } finally {
      setBannerBusy(false);
    }
  }

  async function removeBanner() {
    setBannerBusy(true);
    onFeedback(null);
    try {
      await api("/profiles/me/banner", { method: "DELETE" });
      onReload();
      onFeedback({
        text: t("bannerRemoved", { defaultValue: "Profile banner removed." }),
        isError: false,
      });
    } catch (err) {
      onFeedback({
        text: formatApiError(
          err,
          t("bannerRemoveError", {
            defaultValue: "Could not remove profile banner.",
          }),
        ),
        isError: true,
      });
    } finally {
      setBannerBusy(false);
    }
  }

  async function addLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    onFeedback(null);
    try {
      await api("/profiles/me/links", {
        method: "POST",
        body: JSON.stringify({ label: label.trim(), url: url.trim() }),
      });
      setLabel("");
      setUrl("");
      onReload();
      onFeedback({
        text: t("linkAdded", { defaultValue: "Link added." }),
        isError: false,
      });
    } catch (err) {
      onFeedback({
        text: formatApiError(
          err,
          t("linkSaveError", { defaultValue: "Could not add link." }),
        ),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function deleteLink(id: string) {
    setBusy(true);
    onFeedback(null);
    try {
      await api(`/profiles/me/links/${id}`, { method: "DELETE" });
      onReload();
      onFeedback({
        text: t("linkRemoved", { defaultValue: "Link removed." }),
        isError: false,
      });
    } catch (err) {
      onFeedback({
        text: formatApiError(
          err,
          t("linkDeleteError", { defaultValue: "Could not remove link." }),
        ),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  async function moveLink(id: string, direction: -1 | 1) {
    const ordered = links.slice().sort((a, b) => a.sortOrder - b.sortOrder);
    const index = ordered.findIndex((l) => l.id === id);
    const swapIndex = index + direction;
    if (index < 0 || swapIndex < 0 || swapIndex >= ordered.length) return;
    const next = ordered.slice();
    const [moved] = next.splice(index, 1);
    next.splice(swapIndex, 0, moved!);
    setBusy(true);
    onFeedback(null);
    try {
      await api("/profiles/me/links/reorder", {
        method: "PUT",
        body: JSON.stringify({ orderedIds: next.map((l) => l.id) }),
      });
      onReload();
    } catch (err) {
      onFeedback({
        text: formatApiError(
          err,
          t("linkReorderError", { defaultValue: "Could not reorder links." }),
        ),
        isError: true,
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <PublicIdentitySection />
      <p className={styles.lead}>
        {t("profileAccountLinkHint", {
          defaultValue:
            "Username and email are managed in Account settings, and profile visibility stays in Privacy settings.",
        })}{" "}
        <Link to="/settings/account">
          {t("account", { defaultValue: "Account" })}
        </Link>{" "}
        ·{" "}
        <Link to="/settings/privacy">
          {t("privacy", { defaultValue: "Privacy" })}
        </Link>
      </p>
      <div className={styles.settingsField}>
        <label htmlFor="profile-banner">
          {t("profileBanner", { defaultValue: "Profile banner" })}
        </label>
        {bannerPreviewUrl && (
          <img
            src={bannerPreviewUrl}
            alt=""
            className={styles.settingsBannerPreview}
          />
        )}
        <div className={styles.settingsCompactRow}>
          <input
            id="profile-banner"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            disabled={bannerBusy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void uploadBanner(file);
            }}
          />
          {bannerPreviewUrl && (
            <Button
              type="button"
              disabled={bannerBusy}
              onClick={() => void removeBanner()}
            >
              {t("removeBanner", { defaultValue: "Remove banner" })}
            </Button>
          )}
        </div>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="profile-pronouns">
          {t("pronouns", { defaultValue: "Pronouns" })}
        </label>
        <input
          id="profile-pronouns"
          value={pronouns}
          maxLength={64}
          onChange={(e) => setPronouns(e.target.value)}
          placeholder="she/her"
        />
        <Button
          type="button"
          variant="primary"
          disabled={saving}
          onClick={() => void onSave({ pronouns: pronouns.trim() || null })}
        >
          {t("savePronouns", { defaultValue: "Save pronouns" })}
        </Button>
      </div>
      <section>
        <h3>{t("externalLinks", { defaultValue: "External links" })}</h3>
        <ul className={styles.list}>
          {links.map((link, index) => (
            <li key={link.id} className={styles.listItem}>
              <strong>{link.label}</strong> · {link.url}
              <div className={styles.settingsCompactRow}>
                <Button
                  type="button"
                  disabled={busy || index === 0}
                  onClick={() => void moveLink(link.id, -1)}
                >
                  {t("moveUp", { defaultValue: "Up" })}
                </Button>
                <Button
                  type="button"
                  disabled={busy || index === links.length - 1}
                  onClick={() => void moveLink(link.id, 1)}
                >
                  {t("moveDown", { defaultValue: "Down" })}
                </Button>
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => void deleteLink(link.id)}
                >
                  {t("remove", { defaultValue: "Remove" })}
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <form onSubmit={(e) => void addLink(e)}>
          <div className={styles.settingsField}>
            <label htmlFor="link-label">
              {t("linkLabel", { defaultValue: "Label" })}
            </label>
            <input
              id="link-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              required
              maxLength={60}
            />
          </div>
          <div className={styles.settingsField}>
            <label htmlFor="link-url">
              {t("linkUrl", { defaultValue: "URL (https)" })}
            </label>
            <input
              id="link-url"
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              required
              placeholder="https://example.com"
            />
          </div>
          <Button type="submit" variant="primary" disabled={busy}>
            {t("addLink", { defaultValue: "Add link" })}
          </Button>
        </form>
      </section>
    </div>
  );
}

function CustomizeSection({
  artifacts,
  onReload,
  onFeedback,
}: {
  artifacts: ArtifactRow[];
  onReload: () => void;
  onFeedback: (msg: { text: string; isError: boolean } | null) => void;
}) {
  const { t } = useTranslation("settings");
  const [newType, setNewType] = useState<ProfileArtifactType>("favorites");
  const [newSize, setNewSize] = useState<ProfileArtifactSize>("medium");
  const [busy, setBusy] = useState(false);

  async function runArtifactAction(
    action: () => Promise<void>,
    fallback: string,
  ) {
    setBusy(true);
    onFeedback(null);
    try {
      await action();
      onReload();
    } catch (err) {
      onFeedback({ text: formatApiError(err, fallback), isError: true });
    } finally {
      setBusy(false);
    }
  }

  async function addArtifact() {
    await runArtifactAction(
      async () => {
        await api("/profiles/me/artifacts", {
          method: "POST",
          body: JSON.stringify({
            artifactType: newType,
            size: newSize,
            config: defaultConfigFor(newType),
            isVisible: true,
          }),
        });
      },
      t("artifactAddError", { defaultValue: "Could not add artifact." }),
    );
  }

  async function toggleVisibility(row: ArtifactRow) {
    await runArtifactAction(
      async () => {
        await api(`/profiles/me/artifacts/${row.id}`, {
          method: "PATCH",
          body: JSON.stringify({ isVisible: !row.isVisible }),
        });
      },
      t("artifactUpdateError", { defaultValue: "Could not update artifact." }),
    );
  }

  async function remove(row: ArtifactRow) {
    await runArtifactAction(
      async () => {
        await api(`/profiles/me/artifacts/${row.id}`, { method: "DELETE" });
      },
      t("artifactDeleteError", { defaultValue: "Could not remove artifact." }),
    );
  }

  async function move(row: ArtifactRow, direction: -1 | 1) {
    const ordered = artifacts.slice().sort((a, b) => a.sortOrder - b.sortOrder);
    const index = ordered.findIndex((a) => a.id === row.id);
    const swapIndex = index + direction;
    if (index < 0 || swapIndex < 0 || swapIndex >= ordered.length) return;
    const next = ordered.slice();
    const [moved] = next.splice(index, 1);
    next.splice(swapIndex, 0, moved!);
    await runArtifactAction(
      async () => {
        await api("/profiles/me/artifacts/reorder", {
          method: "PUT",
          body: JSON.stringify({ orderedIds: next.map((a) => a.id) }),
        });
      },
      t("artifactReorderError", {
        defaultValue: "Could not reorder artifacts.",
      }),
    );
  }

  async function changeSize(row: ArtifactRow, size: ProfileArtifactSize) {
    await runArtifactAction(
      async () => {
        await api(`/profiles/me/artifacts/${row.id}`, {
          method: "PATCH",
          body: JSON.stringify({ size }),
        });
      },
      t("artifactUpdateError", { defaultValue: "Could not update artifact." }),
    );
  }

  return (
    <div>
      <p className={styles.lead}>
        {t("customizeProfileLead", {
          defaultValue:
            "Preview resembles the actual profile. Add, hide, reorder, resize, and configure artifacts. Mobile collapses by artifact order.",
        })}
      </p>
      <div className={styles.settingsControlsRow}>
        <label>
          {t("artifactTypeLabel", { defaultValue: "Artifact" })}{" "}
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as ProfileArtifactType)}
          >
            {ARTIFACT_TYPE_LIST.map((def) => (
              <option key={def.type} value={def.type}>
                {def.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("artifactSizeLabel", { defaultValue: "Size" })}{" "}
          <select
            value={newSize}
            onChange={(e) => setNewSize(e.target.value as ProfileArtifactSize)}
          >
            <option value="small">
              {t("sizeSmall", { defaultValue: "small" })}
            </option>
            <option value="medium">
              {t("sizeMedium", { defaultValue: "medium" })}
            </option>
            <option value="wide">
              {t("sizeWide", { defaultValue: "wide" })}
            </option>
          </select>
        </label>
        <Button
          type="button"
          variant="primary"
          disabled={busy}
          onClick={() => void addArtifact()}
        >
          {t("addArtifact", { defaultValue: "Add artifact" })}
        </Button>
      </div>
      <div
        className={profileStyles.profileComposerGrid}
        aria-label={t("artifactPreviewAria", {
          defaultValue: "Artifact preview",
        })}
      >
        {artifacts.map((row) => (
          <div
            key={row.id}
            className={`${profileStyles.profileComposerItem} ${profileStyles[`profileArtifact--${row.size}`] ?? ""}`}
          >
            <strong>{row.artifactType}</strong>
            <span>
              {" "}
              · {row.size} ·{" "}
              {row.isVisible
                ? t("visible", { defaultValue: "visible" })
                : t("hidden", { defaultValue: "hidden" })}
            </span>
            <div className={styles.settingsCompactRow}>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void toggleVisibility(row)}
              >
                {row.isVisible
                  ? t("hide", { defaultValue: "Hide" })
                  : t("show", { defaultValue: "Show" })}
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void move(row, -1)}
              >
                {t("moveUp", { defaultValue: "Up" })}
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void move(row, 1)}
              >
                {t("moveDown", { defaultValue: "Down" })}
              </Button>
              <Button
                type="button"
                disabled={busy}
                onClick={() => void remove(row)}
              >
                {t("remove", { defaultValue: "Remove" })}
              </Button>
              {(["small", "medium", "wide"] as ProfileArtifactSize[]).map(
                (size) => (
                  <Button
                    key={size}
                    type="button"
                    onClick={() => void changeSize(row, size)}
                    disabled={busy || row.size === size}
                  >
                    {size}
                  </Button>
                ),
              )}
            </div>
            <ArtifactConfigEditor row={row} onReload={onReload} />
          </div>
        ))}
      </div>
    </div>
  );
}

function defaultConfigFor(type: ProfileArtifactType): Record<string, unknown> {
  switch (type) {
    case "favorites":
      return { limit: 6 };
    case "favorite-quote":
      return { quote: "", source: "" };
    case "shelf":
    case "shelf-preview":
      return {};
    case "club":
      return {};
    case "favorite-person":
      return {};
    default:
      return {};
  }
}

function ArtifactConfigEditor({
  row,
  onReload,
}: {
  row: ArtifactRow;
  onReload: () => void;
}) {
  const { t } = useTranslation("settings");
  const [text, setText] = useState(() =>
    JSON.stringify(row.config ?? {}, null, 2),
  );
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSaved, setConfigSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setText(JSON.stringify(row.config ?? {}, null, 2));
    setConfigError(null);
    setConfigSaved(false);
  }, [row.id, row.config]);

  async function save() {
    setConfigError(null);
    setConfigSaved(false);
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setConfigError(
        t("artifactInvalidJson", {
          defaultValue: "Configuration must be valid JSON.",
        }),
      );
      return;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      setConfigError(
        t("artifactConfigObject", {
          defaultValue: "Configuration must be a JSON object.",
        }),
      );
      return;
    }
    setSaving(true);
    try {
      await api(`/profiles/me/artifacts/${row.id}`, {
        method: "PATCH",
        body: JSON.stringify({ config: parsed }),
      });
      setConfigSaved(true);
      onReload();
    } catch (err) {
      setConfigError(
        formatApiError(
          err,
          t("artifactConfigSaveError", {
            defaultValue: "Could not save artifact configuration.",
          }),
        ),
      );
    } finally {
      setSaving(false);
    }
  }

  if (
    row.artifactType !== "favorite-quote" &&
    row.artifactType !== "shelf" &&
    row.artifactType !== "shelf-preview" &&
    row.artifactType !== "club" &&
    row.artifactType !== "favorite-person" &&
    row.artifactType !== "favorites"
  ) {
    return null;
  }

  return (
    <div className={styles.settingsDetails}>
      <label htmlFor={`config-${row.id}`}>
        {t("artifactConfigLabel", { defaultValue: "Configuration (JSON)" })}
      </label>
      <textarea
        id={`config-${row.id}`}
        rows={3}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setConfigError(null);
          setConfigSaved(false);
        }}
        className={styles.settingsFullWidth}
      />
      {configError && (
        <p role="alert" className={styles.settingsMessage}>
          {configError}
        </p>
      )}
      {configSaved && (
        <p role="status" className={styles.settingsMessage}>
          {t("artifactConfigSaved", { defaultValue: "Configuration saved." })}
        </p>
      )}
      <Button type="button" disabled={saving} onClick={() => void save()}>
        {t("saveConfig", { defaultValue: "Save config" })}
      </Button>
    </div>
  );
}

function AppearanceSection({
  extended,
  saving,
  onSave,
  customCssEnabled,
}: {
  extended: ExtendedRow;
  saving: boolean;
  onSave: (patch: Partial<ExtendedRow>) => void;
  customCssEnabled: boolean;
}) {
  const { t } = useTranslation("settings");
  const { user, profile } = useAuth();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [cosmetics, setCosmetics] = useState<ProfileCosmetics>(() => ({
    usernameStyle: extended.cosmetics.usernameStyle,
    usernameColor: extended.cosmetics.usernameColor ?? null,
    usernameAccentColor: extended.cosmetics.usernameAccentColor ?? null,
  }));
  const [accent, setAccent] = useState(extended.accent ?? "");
  const [cardStyle, setCardStyle] = useState(extended.cardStyle ?? "flat");
  const [heroTreatment, setHeroTreatment] = useState(
    extended.heroTreatment ?? "banner",
  );
  const [surfaceTreatment, setSurfaceTreatment] = useState(
    extended.surfaceTreatment ?? "default",
  );
  const [customCss, setCustomCss] = useState(extended.customCss ?? "");

  useEffect(() => {
    setCosmetics({
      usernameStyle: extended.cosmetics.usernameStyle,
      usernameColor: extended.cosmetics.usernameColor ?? null,
      usernameAccentColor: extended.cosmetics.usernameAccentColor ?? null,
    });
    setAccent(extended.accent ?? "");
    setCardStyle(extended.cardStyle ?? "flat");
    setHeroTreatment(extended.heroTreatment ?? "banner");
    setSurfaceTreatment(extended.surfaceTreatment ?? "default");
    setCustomCss(extended.customCss ?? "");
  }, [extended]);

  return (
    <div>
      <p className={styles.lead}>
        {t("profileAppearanceLead", {
          defaultValue:
            "Accent, card style, hero, and surface use theme tokens. Advanced CSS is scoped to the profile content root and sanitized.",
        })}
      </p>
      <NameStylePreview
        user={{
          username: user?.username ?? "",
          displayName: user?.displayName ?? null,
          avatarUrl: profile?.avatarUrl ?? null,
        }}
        pronouns={extended.pronouns}
        cosmetics={cosmetics}
        theme={theme}
        onThemeChange={setTheme}
      />
      <NameStyleEditor
        cosmetics={cosmetics}
        onChange={setCosmetics}
        onSave={onSave}
      />
      <div className={styles.settingsField}>
        <label htmlFor="profile-accent">
          {t("profileAccent", { defaultValue: "Accent" })}
        </label>
        <input
          id="profile-accent"
          value={accent}
          onChange={(e) => setAccent(e.target.value)}
          placeholder="#7c5cff"
        />
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="profile-card">
          {t("profileCardStyle", { defaultValue: "Card style" })}
        </label>
        <select
          id="profile-card"
          value={cardStyle}
          onChange={(e) => setCardStyle(e.target.value)}
        >
          <option value="flat">flat</option>
          <option value="outlined">outlined</option>
          <option value="soft">soft</option>
        </select>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="profile-hero">
          {t("profileHeroTreatment", { defaultValue: "Hero treatment" })}
        </label>
        <select
          id="profile-hero"
          value={heroTreatment}
          onChange={(e) => setHeroTreatment(e.target.value)}
        >
          <option value="banner">banner</option>
          <option value="minimal">minimal</option>
          <option value="compact">compact</option>
        </select>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="profile-surface">
          {t("profileSurfaceTreatment", { defaultValue: "Surface treatment" })}
        </label>
        <select
          id="profile-surface"
          value={surfaceTreatment}
          onChange={(e) => setSurfaceTreatment(e.target.value)}
        >
          <option value="default">default</option>
          <option value="paper">paper</option>
          <option value="contrast">contrast</option>
        </select>
      </div>
      <Button
        type="button"
        variant="primary"
        disabled={saving}
        onClick={() =>
          onSave({
            accent: accent.trim() || null,
            cardStyle,
            heroTreatment,
            surfaceTreatment,
          })
        }
      >
        {t("saveAppearance", { defaultValue: "Save appearance" })}
      </Button>
      {customCssEnabled && (
        <div
          className={`${styles.settingsField} ${styles.settingsFieldSpacing}`}
        >
          <label htmlFor="profile-css">
            {t("profileAdvancedCss", {
              defaultValue: "Advanced CSS (scoped to .profile)",
            })}
          </label>
          <textarea
            id="profile-css"
            rows={10}
            value={customCss}
            onChange={(e) => setCustomCss(e.target.value)}
            className={styles.settingsMonoTextarea}
            placeholder={".profile {}\n.profile-hero {}\n.profile-artifact {}"}
          />
          <p className={styles.lead}>
            {t("profileCssHint", {
              defaultValue:
                "Existing CSS keeps applying if this editor is disabled instance-wide. Allowed selectors: .profile, .profile-hero, .profile-identity, .profile-links, .profile-artifacts, .profile-artifact, .profile-artifact--obsessions, .profile-artifact--quote, .profile-artifact--favorites. External resources, fixed overlays, and app internals are stripped.",
            })}
          </p>
          <Button
            type="button"
            variant="primary"
            disabled={saving}
            onClick={() => onSave({ customCss: customCss.trim() || null })}
          >
            {t("saveCss", { defaultValue: "Save CSS" })}
          </Button>
        </div>
      )}
    </div>
  );
}

function NameStylePreview({
  user,
  pronouns,
  cosmetics,
  theme,
  onThemeChange,
}: {
  user: {
    username: string;
    displayName: string | null;
    avatarUrl: string | null;
  };
  pronouns: string | null;
  cosmetics: ProfileCosmetics;
  theme: "dark" | "light";
  onThemeChange: (theme: "dark" | "light") => void;
}) {
  const { t } = useTranslation("settings");
  const presence = t("nameStylePresence", {
    defaultValue: "Currently reading · The Left Hand of Darkness",
  });
  return (
    <section
      aria-label="Display name preview"
      className={styles.nameStylePreviewWrap}
    >
      <div className={styles.themeToggleRow}>
        <span>{t("nameStylePreview", { defaultValue: "Preview" })}</span>
        <div
          role="group"
          aria-label="Preview theme"
          className={styles.settingsCompactRow}
        >
          <Button
            type="button"
            variant={theme === "dark" ? "primary" : "default"}
            aria-pressed={theme === "dark"}
            onClick={() => onThemeChange("dark")}
          >
            {t("themeDark", { defaultValue: "Dark" })}
          </Button>
          <Button
            type="button"
            variant={theme === "light" ? "primary" : "default"}
            aria-pressed={theme === "light"}
            onClick={() => onThemeChange("light")}
          >
            {t("themeLight", { defaultValue: "Light" })}
          </Button>
        </div>
      </div>
      <div className={styles.nameStylePreview} data-theme={theme}>
        <span className={styles.nameStylePreviewCard}>
          <UserAvatar
            displayName={user.displayName ?? ""}
            username={user.username}
            avatarUrl={user.avatarUrl}
            size="lg"
          />
          <span className={styles.nameStylePreviewText}>
            <span className={styles.nameStylePreviewName}>
              <ProfileName
                user={{
                  username: user.username,
                  displayName: user.displayName,
                  cosmetics,
                }}
                size="lg"
              />
              {pronouns && (
                <span className={styles.nameStylePronouns}> {pronouns}</span>
              )}
            </span>
            <span className={styles.nameStyleHandle}>
              {formatUserHandle(user.username)}
            </span>
            <span className={styles.nameStylePresence}>
              <span className={styles.nameStylePresenceDot} aria-hidden />
              {presence}
            </span>
          </span>
        </span>
      </div>
    </section>
  );
}

function NameStyleEditor({
  cosmetics,
  onChange,
  onSave,
}: {
  cosmetics: ProfileCosmetics;
  onChange: (next: ProfileCosmetics) => void;
  onSave: (patch: Partial<ExtendedRow>) => void;
}) {
  const [style, setStyle] = useState<ProfileUsernameStyle>(
    cosmetics.usernameStyle,
  );
  const [colorHex, setColorHex] = useState(cosmetics.usernameColor ?? "");
  const [accentHex, setAccentHex] = useState(
    cosmetics.usernameAccentColor ?? "",
  );

  useEffect(() => {
    setStyle(cosmetics.usernameStyle);
    setColorHex(cosmetics.usernameColor ?? "");
    setAccentHex(cosmetics.usernameAccentColor ?? "");
  }, [cosmetics]);

  const showAccent = PROFILE_USERNAME_ACCENT_STYLES.has(style);
  const color = cosmetics.usernameColor ?? COLOR_DEFAULT;
  const accentColor = cosmetics.usernameAccentColor ?? COLOR_DEFAULT;
  const colorWarning = isHexColor(color)
    ? profileColorContrastError(color)
    : null;
  const accentWarning = isHexColor(accentColor)
    ? profileColorContrastError(accentColor)
    : null;

  const selectColor = (value: string) =>
    onChange({
      ...cosmetics,
      usernameColor: value === COLOR_DEFAULT ? null : value,
    });
  const selectAccent = (value: string) =>
    onChange({
      ...cosmetics,
      usernameAccentColor: value === COLOR_DEFAULT ? null : value,
    });
  const selectStyle = (value: ProfileUsernameStyle) =>
    onChange({ ...cosmetics, usernameStyle: value });

  return (
    <section>
      <h3>Display name</h3>
      <p className={styles.lead}>
        Style the display name shown at the top of your profile. The @username,
        pronouns, and other mentions are never restyled.
      </p>
      <div className={styles.settingsField}>
        <label>Style</label>
        <div className={styles.styleOptions}>
          {PROFILE_USERNAME_STYLES.map((option) => (
            <button
              key={option}
              type="button"
              className={styles.styleOption}
              aria-pressed={style === option}
              onClick={() => selectStyle(option)}
            >
              {option}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.settingsField}>
        <label htmlFor="name-color-hex">Color (palette or custom hex)</label>
        <div className={styles.swatchGrid}>
          {PROFILE_USERNAME_PALETTE.map((option) => (
            <button
              key={option.key}
              type="button"
              title={option.key}
              aria-label={option.key}
              aria-pressed={color === option.key}
              className={`${styles.swatch} ${option.token ? "" : styles.swatchDefault}`}
              style={
                option.token
                  ? { background: `var(${option.token})` }
                  : undefined
              }
              onClick={() => selectColor(option.key)}
            />
          ))}
        </div>
        <input
          id="name-color-hex"
          value={colorHex}
          maxLength={9}
          placeholder="#aabbcc"
          className={styles.settingsHexInput}
          onChange={(e) => {
            const value = e.target.value;
            setColorHex(value);
            if (isHexColor(value)) selectColor(value);
          }}
        />
        {colorWarning && (
          <p className={styles.contrastWarning}>{colorWarning}</p>
        )}
      </div>
      {showAccent && (
        <div className={styles.settingsField}>
          <label htmlFor="name-accent-hex">Accent color (for {style})</label>
          <div className={styles.swatchGrid}>
            {PROFILE_USERNAME_PALETTE.map((option) => (
              <button
                key={option.key}
                type="button"
                title={option.key}
                aria-label={option.key}
                aria-pressed={accentColor === option.key}
                className={`${styles.swatch} ${option.token ? "" : styles.swatchDefault}`}
                style={
                  option.token
                    ? { background: `var(${option.token})` }
                    : undefined
                }
                onClick={() => selectAccent(option.key)}
              />
            ))}
          </div>
          <input
            id="name-accent-hex"
            value={accentHex}
            maxLength={9}
            placeholder="#aabbcc"
            className={styles.settingsHexInput}
            onChange={(e) => {
              const value = e.target.value;
              setAccentHex(value);
              if (isHexColor(value)) selectAccent(value);
            }}
          />
          {accentWarning && (
            <p className={styles.contrastWarning}>{accentWarning}</p>
          )}
        </div>
      )}
      <Button
        type="button"
        variant="primary"
        onClick={() => onSave({ cosmetics })}
      >
        Save name style
      </Button>
    </section>
  );
}

function GuestbookPrefsSection({
  extended,
  saving,
  onSave,
}: {
  extended: ExtendedRow;
  saving: boolean;
  onSave: (patch: Partial<ExtendedRow>) => void;
}) {
  const { t } = useTranslation("settings");
  return (
    <div>
      <p className={styles.lead}>
        {t("guestbookPrefsLead", {
          defaultValue:
            "Guestbook is deliberately simple: no threads, attachments, or reactions.",
        })}
      </p>
      <label>
        <input
          type="checkbox"
          checked={extended.guestbookEnabled}
          disabled={saving}
          onChange={(e) => onSave({ guestbookEnabled: e.target.checked })}
        />{" "}
        {t("enableGuestbook", { defaultValue: "Enable guestbook" })}
      </label>
    </div>
  );
}
