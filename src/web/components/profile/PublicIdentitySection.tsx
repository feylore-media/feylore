import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  fetchSelfProfile,
  formatApiError,
  type SelfUserProfile,
} from "../../app/api";
import { useAuth } from "../../app/auth-context";
import { Button, Input, TextArea } from "../primitives";
import { FileTriggerButton, FormField, FormSection } from "../ui";
import { LoadingState } from "../states";
import { AvatarCropDialog, UserAvatar } from "../users";
import { SettingsFeedbackBanner } from "../settings/SettingsScaffold";
import styles from "../../app/pages/pages.module.css";

interface StatusFeedback {
  text: string;
  isError: boolean;
}

/**
 * Public identity editor (avatar, display name, bio) owned by Profile settings (`/settings/profile`).
 * Preserves existing `/api/v1/auth/me` and `/api/v1/auth/me/avatar` contracts.
 */
export function PublicIdentitySection() {
  const { t } = useTranslation(["settings", "auth"]);
  const { user, refresh } = useAuth();

  const [profile, setProfile] = useState<SelfUserProfile | null>(null);
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [bio, setBio] = useState("");
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>();
  const [pendingAvatarFile, setPendingAvatarFile] = useState<File | null>(null);
  const [avatarDialogError, setAvatarDialogError] = useState<string | null>(
    null,
  );
  const [message, setMessage] = useState<StatusFeedback | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingAvatar, setSavingAvatar] = useState(false);

  const applySelfProfile = useCallback((next: SelfUserProfile) => {
    setProfile(next);
    setDisplayName(next.displayName);
    setBio(next.bio ?? "");
    setAvatarUrl(next.avatarUrl);
  }, []);

  const loadProfile = useCallback(async () => {
    try {
      const res = await fetchSelfProfile();
      applySelfProfile(res.data);
    } catch (err) {
      setProfile(null);
      setMessage({
        text: formatApiError(
          err,
          t("profileLoadError", { defaultValue: "Could not load profile." }),
        ),
        isError: true,
      });
    } finally {
      setLoading(false);
    }
  }, [applySelfProfile, t]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setMessage({
        text: t("displayNameRequired", {
          defaultValue: "Display name cannot be empty.",
        }),
        isError: true,
      });
      return;
    }
    if (trimmedName.length > 100) {
      setMessage({
        text: t("displayNameTooLong", {
          defaultValue: "Display name must be 100 characters or fewer.",
        }),
        isError: true,
      });
      return;
    }
    if (bio.length > 500) {
      setMessage({
        text: t("bioTooLong", {
          defaultValue: "Bio must be 500 characters or fewer.",
        }),
        isError: true,
      });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const res = await api<{ data: { profile: SelfUserProfile } }>(
        "/auth/me",
        {
          method: "PATCH",
          body: JSON.stringify({
            displayName: trimmedName,
            bio: bio.trim() || null,
          }),
        },
      );
      applySelfProfile(res.data.profile);
      await refresh();
      setMessage({
        text: t("profileSaved", { defaultValue: "Profile updated." }),
        isError: false,
      });
    } catch (err) {
      setMessage({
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

  function handleAvatarFileSelect(file: File) {
    const allowed = new Set([
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
    ]);
    if (file.type && !allowed.has(file.type)) {
      setMessage({
        text: t("avatarInvalidType", {
          defaultValue: "Avatar must be a JPEG, PNG, WebP, or GIF image.",
        }),
        isError: true,
      });
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setMessage({
        text: t("avatarSourceTooLarge", {
          defaultValue: "Please choose an image smaller than 10 MB.",
        }),
        isError: true,
      });
      return;
    }
    setAvatarDialogError(null);
    setMessage(null);
    setPendingAvatarFile(file);
  }

  async function uploadCroppedAvatar(croppedFile: File) {
    setSavingAvatar(true);
    setAvatarDialogError(null);
    setMessage(null);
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
      setMessage({
        text: t("avatarSaved", { defaultValue: "Avatar updated." }),
        isError: false,
      });
    } catch (err) {
      const msg = formatApiError(
        err,
        t("avatarSaveError", { defaultValue: "Could not upload avatar." }),
      );
      setAvatarDialogError(msg);
      setMessage({ text: msg, isError: true });
    } finally {
      setSavingAvatar(false);
    }
  }

  async function removeAvatar() {
    setSavingAvatar(true);
    setMessage(null);
    try {
      const res = await api<{ data: { profile: SelfUserProfile } }>(
        "/auth/me/avatar",
        { method: "DELETE" },
      );
      applySelfProfile(res.data.profile);
      await refresh();
      setMessage({
        text: t("avatarRemoved", { defaultValue: "Avatar removed." }),
        isError: false,
      });
    } catch (err) {
      setMessage({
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

  return (
    <>
      <FormSection
        title={t("publicIdentity", { defaultValue: "Public identity" })}
        description={t("publicIdentityHelp", {
          defaultValue:
            "Your avatar, display name, and bio appear on your public profile and across clubs.",
        })}
      >
        {loading ? (
          <LoadingState />
        ) : (
          <form onSubmit={(e) => void saveProfile(e)}>
            <FormField
              label={t("avatar", { defaultValue: "Avatar" })}
              htmlFor="profile-avatar"
            >
              <div className={styles.settingsActionsRow}>
                <UserAvatar
                  displayName={profile?.displayName ?? user.displayName}
                  username={profile?.username ?? user.username}
                  avatarUrl={avatarUrl}
                  size="lg"
                />
                <FileTriggerButton
                  id="profile-avatar"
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
                  isDisabled={loading || !profile || savingAvatar}
                  onSelect={(files) => {
                    const file = files?.[0];
                    if (file) handleAvatarFileSelect(file);
                  }}
                />
                {avatarUrl && (
                  <Button
                    type="button"
                    disabled={loading || !profile || savingAvatar}
                    onClick={() => void removeAvatar()}
                  >
                    {t("removeAvatar", { defaultValue: "Remove avatar" })}
                  </Button>
                )}
              </div>
            </FormField>
            <FormField
              label={t("displayName", { defaultValue: "Display name" })}
              htmlFor="profile-display-name"
              required
            >
              <Input
                id="profile-display-name"
                value={displayName}
                required
                maxLength={100}
                disabled={loading || !profile || saving}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </FormField>
            <FormField
              label={t("bio", { defaultValue: "Bio" })}
              htmlFor="profile-bio"
            >
              <TextArea
                id="profile-bio"
                value={bio}
                rows={4}
                maxLength={500}
                disabled={loading || !profile || saving}
                onChange={(e) => setBio(e.target.value)}
              />
            </FormField>
            <div className={styles.settingsActionsRow}>
              <Button
                type="submit"
                variant="primary"
                disabled={saving || loading || !profile}
              >
                {saving ? t("saving", { defaultValue: "Saving…" }) : t("save")}
              </Button>
              {!profile && (
                <Button
                  type="button"
                  onClick={() => {
                    setLoading(true);
                    setMessage(null);
                    void loadProfile();
                  }}
                >
                  {t("retry", { defaultValue: "Retry" })}
                </Button>
              )}
            </div>
            {message && (
              <SettingsFeedbackBanner
                message={message.text}
                isError={message.isError}
              />
            )}
          </form>
        )}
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
    </>
  );
}
