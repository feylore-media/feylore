import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { api, formatApiError } from "../api";
import { useAuth } from "../auth-context";
import {
  Button,
  ButtonLink,
  Input,
  Select,
  Switch,
} from "../../components/primitives";
import {
  ChoiceCardGroup,
  ColorSwatchPicker,
  ConfirmDialog,
  FileTriggerButton,
  FormField,
  FormSection,
  SplitView,
  Tab,
  TabList,
  TabPanel,
  Tabs,
} from "../../components/ui";
import { LoadingState } from "../../components/states";
import { UserAvatar, UserIdentity } from "../../components/users";
import { BannerCropDialog } from "../../components/users/BannerCropDialog";
import { ProfileName } from "../../components/profile/ProfileName";
import { PublicIdentitySection } from "../../components/profile/PublicIdentitySection";
import { ProfilePreview } from "../../components/profile/ProfilePreview";
import { ArtifactConfigForm } from "../../components/profile/ArtifactConfigForm";
import {
  ARTIFACT_REGISTRY,
  ARTIFACT_TYPE_LIST,
} from "../../components/profile/artifactRegistry";
import { userProfilePath } from "../../routes/paths";
import profileStyles from "../../components/profile/profile.module.css";
import styles from "./pages.module.css";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
} from "../../components/settings/SettingsScaffold";
import {
  PROFILE_AVATAR_FRAMES,
  PROFILE_BACKGROUND_PATTERNS,
  PROFILE_BACKGROUND_TONES,
  PROFILE_THEMES,
  PROFILE_USERNAME_ACCENT_STYLES,
  PROFILE_USERNAME_PALETTE,
  PROFILE_USERNAME_STYLES,
  profileColorContrastError,
  type ProfileArtifactSize,
  type ProfileArtifactType,
  type ProfileArtifactView,
  type ProfileAvatarFrame,
  type ProfileBackgroundPattern,
  type ProfileBackgroundTone,
  type ProfileCosmetics,
  type ProfileThemePreset,
  type ProfileUsernameStyle,
  type ViewerProfileView,
} from "@shared/profile-platform";

type Section = "profile" | "customize" | "appearance";

const SECTIONS: Section[] = ["profile", "customize", "appearance"];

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
  cosmetics: ProfileCosmetics;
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
  const [previewArtifacts, setPreviewArtifacts] = useState<
    ProfileArtifactView[]
  >([]);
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

  const { user, profile } = useAuth();
  const load = useCallback(async () => {
    const [res, fullRes] = await Promise.all([
      api<{
        data: {
          profile: ExtendedRow;
          links: LinkRow[];
          artifacts: ArtifactRow[];
        };
      }>("/profiles/me/extended"),
      user?.id
        ? api<{ data: ViewerProfileView }>(
            `/u/${encodeURIComponent(user.profileHandle || user.id)}/full`,
          ).catch(() => null)
        : Promise.resolve(null),
    ]);
    setExtended(res.data.profile);
    setLinks(res.data.links);
    setArtifacts(
      res.data.artifacts.slice().sort((a, b) => a.sortOrder - b.sortOrder),
    );
    if (fullRes?.data?.artifacts) {
      setPreviewArtifacts(fullRes.data.artifacts);
    }
  }, [user?.id, user?.profileHandle]);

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
      if ("cosmetics" in patch) payload.cosmetics = patch.cosmetics;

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

  async function resetProfile(mode: "appearance" | "layout" | "all") {
    setFeedback(null);
    setSaving(true);
    try {
      await api("/profiles/me/reset", {
        method: "POST",
        body: JSON.stringify({ mode }),
      });
      await load();
      setFeedback({
        text: t("profileResetSuccess", {
          defaultValue: "Profile appearance and layout reset to defaults.",
        }),
        isError: false,
      });
    } catch (err) {
      setFeedback({
        text: formatApiError(
          err,
          t("profileResetError", {
            defaultValue: "Could not reset profile.",
          }),
        ),
        isError: true,
      });
    } finally {
      setSaving(false);
    }
  }

  const sectionLabels: Record<Section, string> = {
    profile: t("profileTabIdentity", { defaultValue: "Identity" }),
    appearance: t("profileTabAppearance", { defaultValue: "Appearance" }),
    customize: t("profileTabFeaturedContent", {
      defaultValue: "Featured content",
    }),
  };

  const previewBannerUrl = extended?.bannerFileId
    ? `/api/v1/profiles/me/banner?v=${encodeURIComponent(extended.bannerFileId)}`
    : null;

  return (
    <SettingsPageShell wide>
      <SettingsPageHeader
        title={t("profileSettings", { defaultValue: "Profile" })}
        description={t("profilePageDescription", {
          defaultValue:
            "Customize your public identity, banner, profile appearance, and featured showcases.",
        })}
        actions={
          user ? (
            <ButtonLink to={userProfilePath(user.profileHandle || user.id)}>
              {t("viewPublicProfile", { defaultValue: "View profile" })}
            </ButtonLink>
          ) : undefined
        }
      />
      {feedback && (
        <SettingsFeedbackBanner
          message={feedback.text}
          isError={feedback.isError}
        />
      )}
      {!extended ? (
        <LoadingState />
      ) : (
        <SplitView
          primary={
            <Tabs
              selectedKey={section}
              onSelectionChange={(key) => selectSection(String(key) as Section)}
            >
              <TabList
                aria-label={t("profileSectionsNav", {
                  defaultValue: "Profile sections",
                })}
              >
                <Tab id="profile">{sectionLabels.profile}</Tab>
                <Tab id="appearance">{sectionLabels.appearance}</Tab>
                <Tab id="customize">{sectionLabels.customize}</Tab>
              </TabList>
              <TabPanel id="profile">
                <ProfileSection
                  extended={extended}
                  links={links}
                  saving={saving}
                  onReload={() => void load()}
                  onSave={saveExtended}
                  onFeedback={setFeedback}
                />
                <BlockedUsersSection />
              </TabPanel>
              <TabPanel id="appearance">
                <AppearanceSection
                  extended={extended}
                  saving={saving}
                  onSave={saveExtended}
                  onReset={() => void resetProfile("appearance")}
                />
              </TabPanel>
              <TabPanel id="customize">
                <CustomizeSection
                  artifacts={artifacts}
                  onReload={() => void load()}
                  onResetLayout={() => void resetProfile("layout")}
                  onFeedback={setFeedback}
                />
              </TabPanel>
            </Tabs>
          }
          secondary={
            user ? (
              <ProfilePreview
                userId={user.id}
                displayName={profile?.displayName ?? user.displayName}
                discriminator={user.discriminator}
                pronouns={extended.pronouns}
                bio={profile?.bio ?? null}
                avatarUrl={profile?.avatarUrl ?? undefined}
                bannerUrl={previewBannerUrl}
                accent={extended.accent}
                heroTreatment={extended.heroTreatment}
                surfaceTreatment={extended.surfaceTreatment}
                cardStyle={extended.cardStyle}
                cosmetics={extended.cosmetics}
                links={links}
                renderedArtifacts={previewArtifacts}
                visibleArtifactLabels={artifacts
                  .filter((a) => a.isVisible)
                  .map(
                    (a) =>
                      ARTIFACT_REGISTRY[a.artifactType]?.label ??
                      a.artifactType,
                  )}
              />
            ) : null
          }
        />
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

  const [pendingBannerFile, setPendingBannerFile] = useState<File | null>(null);
  const [bannerDialogError, setBannerDialogError] = useState<string | null>(
    null,
  );

  return (
    <div style={{ display: "grid", gap: "var(--space-4)" }}>
      <PublicIdentitySection />
      <FormSection
        title={t("profileBanner", { defaultValue: "Profile banner" })}
        description={t("profileBannerHelp", {
          defaultValue:
            "Frame a 3:1 banner for the top of your public profile. Metadata is stripped on upload.",
        })}
      >
        {bannerPreviewUrl && (
          <img
            src={bannerPreviewUrl}
            alt=""
            className={styles.settingsBannerPreview}
          />
        )}
        <div className={styles.settingsCompactRow}>
          <FileTriggerButton
            id="profile-banner"
            label={
              bannerPreviewUrl
                ? t("changeBanner", { defaultValue: "Change banner" })
                : t("uploadBanner", { defaultValue: "Upload banner" })
            }
            acceptedFileTypes={[
              "image/jpeg",
              "image/png",
              "image/webp",
              "image/gif",
            ]}
            isDisabled={bannerBusy}
            onSelect={(files) => {
              const file = files?.[0];
              if (file) {
                setBannerDialogError(null);
                setPendingBannerFile(file);
              }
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
      </FormSection>
      <BannerCropDialog
        open={pendingBannerFile !== null}
        file={pendingBannerFile}
        saving={bannerBusy}
        error={bannerDialogError}
        onCancel={() => {
          setPendingBannerFile(null);
          setBannerDialogError(null);
        }}
        onConfirm={async (cropped) => {
          await uploadBanner(cropped);
          setPendingBannerFile(null);
        }}
      />
      <FormSection title={t("pronouns", { defaultValue: "Pronouns" })}>
        <FormField
          label={t("pronouns", { defaultValue: "Pronouns" })}
          htmlFor="profile-pronouns"
        >
          <Input
            id="profile-pronouns"
            value={pronouns}
            maxLength={64}
            onChange={(e) => setPronouns(e.target.value)}
            placeholder="she/her"
          />
        </FormField>
        <Button
          type="button"
          variant="primary"
          disabled={saving}
          onClick={() => void onSave({ pronouns: pronouns.trim() || null })}
        >
          {t("savePronouns", { defaultValue: "Save pronouns" })}
        </Button>
      </FormSection>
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
  onResetLayout,
  onFeedback,
}: {
  artifacts: ArtifactRow[];
  onReload: () => void;
  onResetLayout: () => void;
  onFeedback: (msg: { text: string; isError: boolean } | null) => void;
}) {
  const { t } = useTranslation("settings");
  const [newType, setNewType] = useState<ProfileArtifactType>("favorites");
  const [newSize, setNewSize] = useState<ProfileArtifactSize>("medium");
  const [busy, setBusy] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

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
        <FormField
          label={t("artifactTypeLabel", { defaultValue: "Artifact" })}
          htmlFor="new-artifact-type"
        >
          <Select
            id="new-artifact-type"
            value={newType}
            onChange={(e) => {
              const nextType = e.target.value as ProfileArtifactType;
              setNewType(nextType);
              const allowed = ARTIFACT_REGISTRY[nextType]?.allowedSizes ?? [
                "medium",
              ];
              if (!allowed.includes(newSize)) {
                setNewSize(allowed[0]!);
              }
            }}
          >
            {ARTIFACT_TYPE_LIST.map((def) => (
              <option key={def.type} value={def.type}>
                {def.label}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          label={t("artifactSizeLabel", { defaultValue: "Size" })}
          htmlFor="new-artifact-size"
        >
          <Select
            id="new-artifact-size"
            value={newSize}
            onChange={(e) => setNewSize(e.target.value as ProfileArtifactSize)}
          >
            {(
              ARTIFACT_REGISTRY[newType]?.allowedSizes ?? [
                "small",
                "medium",
                "wide",
              ]
            ).map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </Select>
        </FormField>
        <Button
          type="button"
          variant="primary"
          disabled={busy}
          onClick={() => void addArtifact()}
        >
          {t("addArtifact", { defaultValue: "Add showcase" })}
        </Button>
        <Button
          type="button"
          variant="subtle"
          disabled={busy}
          onClick={() => setConfirmResetOpen(true)}
        >
          {t("resetLayout", { defaultValue: "Reset layout" })}
        </Button>
      </div>
      <ConfirmDialog
        open={confirmResetOpen}
        onOpenChange={setConfirmResetOpen}
        title={t("confirmResetLayoutTitle", {
          defaultValue: "Reset profile layout?",
        })}
        description={t("confirmResetLayoutDesc", {
          defaultValue:
            "This restores the default showcase order and removes custom widget configurations.",
        })}
        confirmLabel={t("resetLayout", { defaultValue: "Reset layout" })}
        tone="danger"
        busy={busy}
        onConfirm={() => {
          setConfirmResetOpen(false);
          onResetLayout();
        }}
      />
      <div
        className={profileStyles.profileComposerGrid}
        aria-label={t("artifactPreviewAria", {
          defaultValue: "Artifact preview",
        })}
      >
        {artifacts.map((row) => {
          const allowedSizes = ARTIFACT_REGISTRY[row.artifactType]
            ?.allowedSizes ?? ["small", "medium", "wide"];
          return (
            <div
              key={row.id}
              className={`${profileStyles.profileComposerItem} ${profileStyles[`profileArtifact--${row.size}`] ?? ""}`}
            >
              <strong>
                {ARTIFACT_REGISTRY[row.artifactType]?.label ?? row.artifactType}
              </strong>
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
                {allowedSizes.map((size) => (
                  <Button
                    key={size}
                    type="button"
                    onClick={() => void changeSize(row, size)}
                    disabled={busy || row.size === size}
                  >
                    {size}
                  </Button>
                ))}
              </div>
              <ArtifactConfigForm
                artifactId={row.id}
                artifactType={row.artifactType}
                initialConfig={row.config}
                onSaved={async () => {
                  onReload();
                }}
              />
            </div>
          );
        })}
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
    case "currently-listening":
    case "currently-watching":
      return { limit: 4 };
    case "favorite-person":
      return {};
    case "featured-friends":
      return { limit: 8 };
    case "soundtrack":
      return { trackId: "", caption: "" };
    case "custom-note":
      return { title: "", body: "" };
    default:
      return {};
  }
}

function AppearanceSection({
  extended,
  saving,
  onSave,
  onReset,
}: {
  extended: ExtendedRow;
  saving: boolean;
  onSave: (patch: Partial<ExtendedRow>) => void;
  onReset: () => void;
}) {
  const { t } = useTranslation("settings");
  const { user, profile } = useAuth();
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [cosmetics, setCosmetics] = useState<ProfileCosmetics>(() => ({
    usernameStyle: extended.cosmetics.usernameStyle,
    usernameColor: extended.cosmetics.usernameColor ?? null,
    usernameAccentColor: extended.cosmetics.usernameAccentColor ?? null,
    profileTheme: extended.cosmetics.profileTheme ?? "default",
    avatarFrame: extended.cosmetics.avatarFrame ?? "none",
    backgroundPattern: extended.cosmetics.backgroundPattern ?? "none",
    backgroundTone: extended.cosmetics.backgroundTone ?? "default",
    commentsEnabled: extended.cosmetics.commentsEnabled !== false,
  }));
  const [accent, setAccent] = useState(extended.accent ?? "");
  const [cardStyle, setCardStyle] = useState(extended.cardStyle ?? "flat");
  const [heroTreatment, setHeroTreatment] = useState(
    extended.heroTreatment ?? "banner",
  );
  const [surfaceTreatment, setSurfaceTreatment] = useState(
    extended.surfaceTreatment ?? "default",
  );
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  useEffect(() => {
    setCosmetics({
      usernameStyle: extended.cosmetics.usernameStyle,
      usernameColor: extended.cosmetics.usernameColor ?? null,
      usernameAccentColor: extended.cosmetics.usernameAccentColor ?? null,
      profileTheme: extended.cosmetics.profileTheme ?? "default",
      avatarFrame: extended.cosmetics.avatarFrame ?? "none",
      backgroundPattern: extended.cosmetics.backgroundPattern ?? "none",
      backgroundTone: extended.cosmetics.backgroundTone ?? "default",
      commentsEnabled: extended.cosmetics.commentsEnabled !== false,
    });
    setAccent(extended.accent ?? "");
    setCardStyle(extended.cardStyle ?? "flat");
    setHeroTreatment(extended.heroTreatment ?? "banner");
    setSurfaceTreatment(extended.surfaceTreatment ?? "default");
  }, [extended]);

  return (
    <div>
      <p className={styles.lead}>
        {t("profileAppearanceLead", {
          defaultValue:
            "Choose a registered profile theme, avatar frame, background pattern, accent, and layout treatments. Profile appearance stays independent of your visitor's application theme.",
        })}
      </p>
      <NameStylePreview
        user={{
          displayName: user?.displayName ?? null,
          discriminator: user?.discriminator ?? null,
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
      <FormField
        label={t("profileThemePreset", { defaultValue: "Profile theme" })}
      >
        <ChoiceCardGroup
          name="profile-theme-preset"
          aria-label={t("profileThemePreset", {
            defaultValue: "Profile theme",
          })}
          value={cosmetics.profileTheme}
          onChange={(v) =>
            setCosmetics({
              ...cosmetics,
              profileTheme: v as ProfileThemePreset,
            })
          }
          options={PROFILE_THEMES.map((themeKey) => ({
            value: themeKey,
            label:
              themeKey === "warm-paper"
                ? "Warm Paper"
                : themeKey.charAt(0).toUpperCase() + themeKey.slice(1),
          }))}
        />
      </FormField>
      <FormField
        label={t("profileAvatarFrame", { defaultValue: "Avatar frame" })}
        htmlFor="profile-avatar-frame"
      >
        <Select
          id="profile-avatar-frame"
          value={cosmetics.avatarFrame}
          onChange={(e) =>
            setCosmetics({
              ...cosmetics,
              avatarFrame: e.target.value as ProfileAvatarFrame,
            })
          }
        >
          {PROFILE_AVATAR_FRAMES.map((frame) => (
            <option key={frame} value={frame}>
              {frame === "soft-glow"
                ? "Soft glow"
                : frame.charAt(0).toUpperCase() + frame.slice(1)}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        label={t("profileBgPattern", { defaultValue: "Background pattern" })}
        htmlFor="profile-bg-pattern"
      >
        <Select
          id="profile-bg-pattern"
          value={cosmetics.backgroundPattern}
          onChange={(e) =>
            setCosmetics({
              ...cosmetics,
              backgroundPattern: e.target.value as ProfileBackgroundPattern,
            })
          }
        >
          {PROFILE_BACKGROUND_PATTERNS.map((pat) => (
            <option key={pat} value={pat}>
              {pat.charAt(0).toUpperCase() + pat.slice(1)}
            </option>
          ))}
        </Select>
      </FormField>
      <FormField
        label={t("profileBgTone", { defaultValue: "Background tone" })}
        htmlFor="profile-bg-tone"
      >
        <Select
          id="profile-bg-tone"
          value={cosmetics.backgroundTone}
          onChange={(e) =>
            setCosmetics({
              ...cosmetics,
              backgroundTone: e.target.value as ProfileBackgroundTone,
            })
          }
        >
          {PROFILE_BACKGROUND_TONES.map((tone) => (
            <option key={tone} value={tone}>
              {tone.charAt(0).toUpperCase() + tone.slice(1)}
            </option>
          ))}
        </Select>
      </FormField>
      <div className={styles.settingsField}>
        <label htmlFor="profile-accent">
          {t("profileAccent", { defaultValue: "Accent" })}
        </label>
        <ColorSwatchPicker
          id="profile-accent"
          label={t("profileAccent", { defaultValue: "Profile accent" })}
          value={accent}
          onChange={setAccent}
          swatches={[
            { key: "", label: "Default", color: "var(--color-accent)" },
            { key: "#7c5cff", label: "Violet", color: "#7c5cff" },
            { key: "#c44569", label: "Rose", color: "#c44569" },
            { key: "#2b7a78", label: "Teal", color: "#2b7a78" },
            { key: "#b87333", label: "Amber", color: "#b87333" },
          ]}
          contrastTargets={[
            { label: "Dark profile", backgroundHex: "#141318", minRatio: 3.0 },
            { label: "Light profile", backgroundHex: "#f4f2f6", minRatio: 3.0 },
          ]}
          isDisabled={saving}
        />
      </div>
      <FormField
        label={t("profileCardStyle", { defaultValue: "Card style" })}
        htmlFor="profile-card"
      >
        <Select
          id="profile-card"
          value={cardStyle}
          onChange={(e) => setCardStyle(e.target.value)}
        >
          <option value="flat">Flat</option>
          <option value="outlined">Outlined</option>
          <option value="soft">Soft</option>
        </Select>
      </FormField>
      <FormField
        label={t("profileHeroTreatment", { defaultValue: "Hero treatment" })}
        htmlFor="profile-hero"
      >
        <Select
          id="profile-hero"
          value={heroTreatment}
          onChange={(e) => setHeroTreatment(e.target.value)}
        >
          <option value="banner">Banner</option>
          <option value="minimal">Minimal</option>
          <option value="compact">Compact</option>
        </Select>
      </FormField>
      <FormField
        label={t("profileSurfaceTreatment", {
          defaultValue: "Surface treatment",
        })}
        htmlFor="profile-surface"
      >
        <Select
          id="profile-surface"
          value={surfaceTreatment}
          onChange={(e) => setSurfaceTreatment(e.target.value)}
        >
          <option value="default">Default</option>
          <option value="paper">Paper</option>
          <option value="contrast">Contrast</option>
        </Select>
      </FormField>
      <div className={styles.settingsField}>
        <Switch
          isSelected={cosmetics.commentsEnabled}
          onChange={(checked) =>
            setCosmetics({ ...cosmetics, commentsEnabled: checked })
          }
        >
          {t("profileCommentsEnabled", {
            defaultValue: "Enable profile comments",
          })}
        </Switch>
      </div>
      <div className={styles.settingsActionsRow}>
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
              cosmetics,
            })
          }
        >
          {t("saveAppearance", { defaultValue: "Save appearance" })}
        </Button>
        <Button
          type="button"
          disabled={saving}
          onClick={() => setConfirmResetOpen(true)}
        >
          {t("resetAppearance", { defaultValue: "Reset appearance" })}
        </Button>
      </div>
      <ConfirmDialog
        open={confirmResetOpen}
        onOpenChange={setConfirmResetOpen}
        title={t("confirmResetAppearanceTitle", {
          defaultValue: "Reset profile appearance?",
        })}
        description={t("confirmResetAppearanceDesc", {
          defaultValue:
            "This restores the default theme, accent, avatar frame, background pattern, and surface styling.",
        })}
        confirmLabel={t("resetAppearance", {
          defaultValue: "Reset appearance",
        })}
        tone="danger"
        busy={saving}
        onConfirm={() => {
          setConfirmResetOpen(false);
          onReset();
        }}
      />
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
    displayName: string | null;
    discriminator?: string | null;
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
            avatarUrl={user.avatarUrl}
            size="lg"
          />
          <span className={styles.nameStylePreviewText}>
            <span className={styles.nameStylePreviewName}>
              <ProfileName
                user={{
                  displayName: user.displayName,
                  cosmetics,
                }}
                size="lg"
              />
              {pronouns && (
                <span className={styles.nameStylePronouns}> {pronouns}</span>
              )}
            </span>
            {user.discriminator && (
              <span className={styles.nameStyleHandle}>
                #{user.discriminator}
              </span>
            )}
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

interface BlockedUserItem {
  userId: string;
  displayName: string;
  discriminator?: string | null;
  profileHandle?: string | null;
  avatarFileId: string | null;
  blockedAt: string;
}

function BlockedUsersSection() {
  const { t } = useTranslation("settings");
  const [blocked, setBlocked] = useState<BlockedUserItem[]>([]);
  const [handle, setHandle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const loadBlocks = useCallback(async () => {
    try {
      const res = await api<{ data: BlockedUserItem[] }>("/users/blocks");
      setBlocked(res.data);
    } catch {
      setBlocked([]);
    }
  }, []);

  useEffect(() => {
    void loadBlocks();
  }, [loadBlocks]);

  async function handleBlock(e: React.FormEvent) {
    e.preventDefault();
    if (!handle.trim()) return;
    setBusy(true);
    setError("");
    try {
      await api("/users/blocks", {
        method: "POST",
        body: JSON.stringify({
          profileHandle: handle.trim().replace(/^@+/, "").toLowerCase(),
        }),
      });
      setHandle("");
      await loadBlocks();
    } catch (err) {
      setError(
        formatApiError(
          err,
          t("blockUserError", { defaultValue: "Could not block user." }),
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleUnblock(userId: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/users/blocks/${userId}`, { method: "DELETE" });
      await loadBlocks();
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormSection
      title={t("blockedUsers", { defaultValue: "Blocked users" })}
      description={t("blockedUsersLead", {
        defaultValue:
          "Blocked users cannot mention you, appear in your mention suggestions, or send you mention notifications.",
      })}
    >
      <form
        onSubmit={(e) => void handleBlock(e)}
        style={{
          display: "flex",
          gap: "var(--space-2)",
          flexWrap: "wrap",
          alignItems: "flex-end",
        }}
      >
        <FormField
          label={t("blockHandleLabel", { defaultValue: "Profile handle" })}
          htmlFor="block-username-input"
        >
          <Input
            id="block-username-input"
            value={handle}
            onChange={(e) => setHandle(e.target.value)}
            placeholder="display-name-1234"
          />
        </FormField>
        <Button type="submit" disabled={busy || !handle.trim()}>
          {t("blockUserAction", { defaultValue: "Block user" })}
        </Button>
      </form>
      {error && (
        <p role="alert" style={{ color: "var(--color-danger)" }}>
          {error}
        </p>
      )}
      {blocked.length === 0 ? (
        <p className={styles.lead}>
          {t("noBlockedUsers", { defaultValue: "No blocked users." })}
        </p>
      ) : (
        <ul className={styles.list}>
          {blocked.map((entry) => (
            <li
              key={entry.userId}
              className={styles.listItem}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "var(--space-3)",
              }}
            >
              <UserIdentity
                user={{
                  id: entry.userId,
                  displayName: entry.displayName,
                  discriminator: entry.discriminator ?? null,
                  profileHandle: entry.profileHandle ?? null,
                }}
              />
              <Button
                type="button"
                size="sm"
                disabled={busy}
                onClick={() => void handleUnblock(entry.userId)}
              >
                {t("unblockUserAction", { defaultValue: "Unblock" })}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </FormSection>
  );
}
