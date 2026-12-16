import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth-context";
import { api, formatApiError } from "../api";
import { Button, Input } from "../../components/primitives";
import { FormField, FormSection, StatusIndicator } from "../../components/ui";
import {
  SettingsFeedbackBanner,
  SettingsPageHeader,
  SettingsPageShell,
} from "../../components/settings/SettingsScaffold";
import styles from "./pages.module.css";

interface LinkedIdentityRow {
  id: string;
  providerKey: string;
  issuer: string;
  email: string | null;
  displayName: string | null;
  linkedAt: string;
  lastLoginAt: string | null;
}

interface AuthMethodsPayload {
  internal: boolean;
  oidc: boolean;
  passwordReset: boolean;
  recovery: boolean;
}

interface SessionRow {
  id: string;
  deviceId: string | null;
  deviceName: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

interface StatusFeedback {
  text: string;
  isError: boolean;
}

export function SettingsSecurityPage() {
  const { t } = useTranslation(["settings", "auth"]);
  const { user, refresh } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [identities, setIdentities] = useState<LinkedIdentityRow[]>([]);
  const [methods, setMethods] = useState<AuthMethodsPayload | null>(null);
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<StatusFeedback | null>(
    null,
  );

  const [savingIdentity, setSavingIdentity] = useState(false);
  const [identityMessage, setIdentityMessage] = useState<StatusFeedback | null>(
    null,
  );

  const [sendingReset, setSendingReset] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState<StatusFeedback | null>(
    null,
  );

  const [sessionMessage, setSessionMessage] = useState<StatusFeedback | null>(
    null,
  );

  const loadIdentities = useCallback(async () => {
    try {
      const res = await api<{ data: LinkedIdentityRow[] }>("/auth/identities");
      setIdentities(res.data);
    } catch {
      setIdentities([]);
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      const res = await api<{ data: SessionRow[] }>("/auth/sessions");
      setSessions(res.data);
    } catch {
      setSessions([]);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      api<{ data: AuthMethodsPayload }>("/auth/methods")
        .then((res) => {
          if (active) setMethods(res.data);
        })
        .catch(() => undefined),
      loadIdentities(),
      loadSessions(),
    ]);
    return () => {
      active = false;
    };
  }, [loadIdentities, loadSessions]);

  useEffect(() => {
    const linked = searchParams.get("linked");
    const error = searchParams.get("error");
    if (!linked && !error) return;
    if (linked === "oidc") {
      setIdentityMessage({
        text: t("identityLinked", {
          defaultValue: "OIDC identity linked to your account.",
        }),
        isError: false,
      });
      void loadIdentities();
    } else if (error) {
      setIdentityMessage({ text: error, isError: true });
    }
    const next = new URLSearchParams(searchParams);
    next.delete("linked");
    next.delete("error");
    setSearchParams(next, { replace: true });
  }, [loadIdentities, searchParams, setSearchParams, t]);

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
      await loadSessions();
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

  async function revokeSession(id: string) {
    setSessionMessage(null);
    try {
      await api(`/auth/sessions/${id}`, { method: "DELETE" });
      await loadSessions();
      setSessionMessage({
        text: t("sessionRevoked", { defaultValue: "Session signed out." }),
        isError: false,
      });
    } catch (err) {
      setSessionMessage({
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
    setSessionMessage(null);
    try {
      await api("/auth/sessions?others=true", { method: "DELETE" });
      await loadSessions();
      setSessionMessage({
        text: t("sessionsRevoked", {
          defaultValue: "Other sessions signed out.",
        }),
        isError: false,
      });
    } catch (err) {
      setSessionMessage({
        text: formatApiError(
          err,
          t("sessionError", { defaultValue: "Session action failed." }),
        ),
        isError: true,
      });
    }
  }

  if (!user) return null;

  const soleAuthOidc = !user.hasPassword && identities.length <= 1;

  return (
    <SettingsPageShell>
      <SettingsPageHeader
        title={t("security", { defaultValue: "Security & Sign-in" })}
        description={t("securityHelp", {
          defaultValue:
            "Manage your password, linked sign-in providers, account recovery options, and active sessions.",
        })}
      />

      {(methods?.internal || user.hasPassword) && (
        <FormSection
          title={
            user.hasPassword
              ? t("changePassword", { defaultValue: "Change password" })
              : t("setPassword", { defaultValue: "Set password" })
          }
          description={t("passwordSectionHelp", {
            defaultValue:
              "Passwords must be at least 8 characters. Updating your password signs out your other active sessions.",
          })}
        >
          <form onSubmit={(e) => void changePassword(e)}>
            {user.hasPassword && (
              <FormField
                label={t("currentPassword", {
                  defaultValue: "Current password",
                })}
                htmlFor="current-password"
                required
              >
                <Input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  disabled={savingPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </FormField>
            )}
            <FormField
              label={t("newPassword", { defaultValue: "New password" })}
              htmlFor="new-password"
              required
            >
              <Input
                id="new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={newPassword}
                disabled={savingPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </FormField>
            <FormField
              label={t("auth:confirmPassword", {
                defaultValue: "Confirm password",
              })}
              htmlFor="confirm-new-password"
              required
            >
              <Input
                id="confirm-new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                disabled={savingPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
            </FormField>
            <div className={styles.settingsActionsRow}>
              <Button type="submit" variant="primary" disabled={savingPassword}>
                {savingPassword
                  ? t("saving", { defaultValue: "Saving…" })
                  : t("save")}
              </Button>
            </div>
          </form>
          {passwordMessage && (
            <SettingsFeedbackBanner
              message={passwordMessage.text}
              isError={passwordMessage.isError}
            />
          )}
        </FormSection>
      )}

      {methods?.oidc && (
        <FormSection
          title={t("linkedAccounts", {
            defaultValue: "Linked sign-in providers",
          })}
          description={t("linkedAccountsHelp", {
            defaultValue:
              "Sign-in providers let you authenticate to your Feylore account. External service tokens for reviews or tools live under Connections.",
          })}
        >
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
                  <div>
                    <strong>
                      {identity.displayName ??
                        identity.email ??
                        identity.issuer}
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
                  </div>
                  <div className={styles.settingsActionsRow}>
                    <StatusIndicator
                      role="success"
                      label={t("connected", { defaultValue: "Connected" })}
                    />
                    <Button
                      type="button"
                      disabled={savingIdentity || soleAuthOidc}
                      onClick={() => void unlinkOidc(identity.providerKey)}
                    >
                      {t("unlinkAccount", { defaultValue: "Unlink" })}
                    </Button>
                  </div>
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
            <div className={styles.settingsActionsRow}>
              <Button
                type="button"
                variant="primary"
                disabled={savingIdentity}
                onClick={() => void linkOidc()}
              >
                {t("linkOidc", { defaultValue: "Link OIDC account" })}
              </Button>
            </div>
          )}
          {identityMessage && (
            <SettingsFeedbackBanner
              message={identityMessage.text}
              isError={identityMessage.isError}
            />
          )}
        </FormSection>
      )}

      <FormSection
        title={t("recoveryMethods", { defaultValue: "Account recovery" })}
      >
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
          <SettingsFeedbackBanner
            message={recoveryMessage.text}
            isError={recoveryMessage.isError}
          />
        )}
      </FormSection>

      <FormSection title={t("sessions")} description={t("sessionsHelp")}>
        {sessions === null ? (
          <p>{t("loading", { defaultValue: "Loading…" })}</p>
        ) : sessions.length === 0 ? (
          <p className={styles.lead}>
            {t("noActiveSessions", {
              defaultValue: "No active sessions found.",
            })}
          </p>
        ) : (
          <>
            <ul className={styles.list}>
              {sessions.map((session) => (
                <li key={session.id} className={styles.listItem}>
                  <div className={styles.settingsCompactRow}>
                    <strong>
                      {session.deviceName ??
                        session.userAgent ??
                        t("sessions", { defaultValue: "Session" })}
                    </strong>
                    {session.isCurrent && (
                      <StatusIndicator
                        role="accent"
                        label={t("currentSession", {
                          defaultValue: "This device",
                        })}
                      />
                    )}
                  </div>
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
              <div className={styles.settingsActionsRow}>
                <Button
                  type="button"
                  onClick={() => void revokeOtherSessions()}
                >
                  {t("revokeOtherSessions", {
                    defaultValue: "Sign out everywhere else",
                  })}
                </Button>
              </div>
            )}
          </>
        )}
        {sessionMessage && (
          <SettingsFeedbackBanner
            message={sessionMessage.text}
            isError={sessionMessage.isError}
          />
        )}
      </FormSection>
    </SettingsPageShell>
  );
}
