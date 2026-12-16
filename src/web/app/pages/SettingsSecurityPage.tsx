import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useAuth } from "../auth-context";
import { api, formatApiError } from "../api";
import { Button, Input } from "../../components/primitives";
import {
  ConfirmDialog,
  Disclosure,
  FormField,
  FormSection,
  StatusIndicator,
} from "../../components/ui";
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

function formatSessionLabel(session: SessionRow, fallback: string): string {
  if (session.deviceName) return session.deviceName;
  const ua = session.userAgent ?? "";
  if (!ua) return fallback;

  const browser = /Edg\//i.test(ua)
    ? "Edge"
    : /Firefox\//i.test(ua)
      ? "Firefox"
      : /Chrome\//i.test(ua)
        ? "Chrome"
        : /Safari\//i.test(ua)
          ? "Safari"
          : "Browser";

  const os = /Windows/i.test(ua)
    ? "Windows"
    : /iPhone|iPad|iOS/i.test(ua)
      ? "iOS"
      : /Android/i.test(ua)
        ? "Android"
        : /Mac OS X|Macintosh/i.test(ua)
          ? "macOS"
          : /Linux/i.test(ua)
            ? "Linux"
            : null;

  return os ? `${browser} on ${os}` : browser;
}

export function SettingsSecurityPage() {
  const { t } = useTranslation(["settings", "auth"]);
  const { user, refresh } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [identities, setIdentities] = useState<LinkedIdentityRow[]>([]);
  const [methods, setMethods] = useState<AuthMethodsPayload | null>(null);
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);

  const [editingPassword, setEditingPassword] = useState(false);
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
          defaultValue: "Identity provider linked to your account.",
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
      setEditingPassword(false);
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

  const [confirmUnlinkProvider, setConfirmUnlinkProvider] = useState<
    string | null
  >(null);
  const [confirmRevokeOthersOpen, setConfirmRevokeOthersOpen] = useState(false);

  async function unlinkOidc(providerKey: string) {
    setConfirmUnlinkProvider(null);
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
          defaultValue: "Sign-in provider unlinked.",
        }),
        isError: false,
      });
    } catch (err) {
      setIdentityMessage({
        text: formatApiError(
          err,
          t("identityUnlinkError", {
            defaultValue: "Could not unlink sign-in provider.",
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
    setConfirmRevokeOthersOpen(false);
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
            "Review your sign-in methods, update your password, manage linked identity providers, and sign out active sessions.",
        })}
      />

      <FormSection
        title={t("securityOverviewTitle", { defaultValue: "Sign-in overview" })}
        description={t("securityOverviewHelp", {
          defaultValue:
            "Authentication sessions represent active sign-ins. Offline download devices are managed separately under Devices.",
        })}
      >
        <div className={styles.settingsCompactRow}>
          <StatusIndicator
            role={user.hasPassword ? "success" : "neutral"}
            variant="dot"
            label={
              user.hasPassword
                ? t("passwordConfigured", {
                    defaultValue: "Password configured",
                  })
                : t("passwordNotSet", { defaultValue: "No local password" })
            }
          />
          {methods?.oidc && (
            <StatusIndicator
              role={identities.length > 0 ? "success" : "neutral"}
              variant="dot"
              label={
                identities.length > 0
                  ? t("providerLinkedCount", {
                      defaultValue: "{{count}} sign-in provider linked",
                      count: identities.length,
                    })
                  : t("noProvidersLinked", {
                      defaultValue: "No external sign-in provider linked",
                    })
              }
            />
          )}
          {sessions !== null && (
            <StatusIndicator
              role="accent"
              variant="soft"
              label={t("activeSessionCount", {
                defaultValue: "{{count}} active session(s)",
                count: sessions.length,
              })}
            />
          )}
        </div>

        {(methods?.internal || user.hasPassword) && !editingPassword && (
          <div className={styles.settingsActionsRow}>
            <Button
              type="button"
              onClick={() => {
                setPasswordMessage(null);
                setEditingPassword(true);
              }}
            >
              {user.hasPassword
                ? t("changePassword", { defaultValue: "Change password" })
                : t("setPassword", { defaultValue: "Set password" })}
            </Button>
          </div>
        )}

        {passwordMessage && !editingPassword && (
          <SettingsFeedbackBanner
            message={passwordMessage.text}
            isError={passwordMessage.isError}
          />
        )}
      </FormSection>

      {(methods?.internal || user.hasPassword) && editingPassword && (
        <FormSection
          title={
            user.hasPassword
              ? t("changePassword", { defaultValue: "Change password" })
              : t("setPassword", { defaultValue: "Set password" })
          }
          description={t("passwordSectionHelp", {
            defaultValue:
              "Use at least 8 characters. Updating your password signs out your other active sessions.",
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
              <Button
                type="button"
                disabled={savingPassword}
                onClick={() => {
                  setEditingPassword(false);
                  setCurrentPassword("");
                  setNewPassword("");
                  setConfirmPassword("");
                  setPasswordMessage(null);
                }}
              >
                {t("cancel", { defaultValue: "Cancel" })}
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
              "Connect an identity provider to sign in to your Feylore account. External service tokens for books or tools live under Connections.",
          })}
        >
          {identities.length === 0 ? (
            <p className={styles.lead}>
              {t("noLinkedAccounts", {
                defaultValue: "No external sign-in provider is linked.",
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
                      onClick={() =>
                        setConfirmUnlinkProvider(identity.providerKey)
                      }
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
                {t("linkOidc", { defaultValue: "Link sign-in provider" })}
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
                defaultValue: "Sign in with your linked identity provider.",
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
                  "Email password reset is not configured on this instance. Ask an instance administrator if you lose access to your password.",
              })}
            </li>
          )}
          {methods?.recovery && (
            <li className={styles.listItem}>
              {t("recoveryBreakGlass", {
                defaultValue:
                  "Password sign-in remains available for account recovery when local login is restricted.",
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
                      {formatSessionLabel(
                        session,
                        t("sessions", { defaultValue: "Session" }),
                      )}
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
                  <p className={styles.lead}>
                    {new Date(session.createdAt).toLocaleString()}
                    {session.ipAddress ? ` · ${session.ipAddress}` : ""}
                  </p>
                  {session.userAgent && (
                    <Disclosure
                      title={t("sessionTechnicalDetails", {
                        defaultValue: "Browser details",
                      })}
                      className={styles.settingsDetails}
                    >
                      <p className={styles.lead}>{session.userAgent}</p>
                    </Disclosure>
                  )}
                  {!session.isCurrent && (
                    <div className={styles.settingsActionsRow}>
                      <Button
                        type="button"
                        onClick={() => void revokeSession(session.id)}
                      >
                        {t("revokeSession", { defaultValue: "Sign out" })}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {sessions.some((s) => !s.isCurrent) && (
              <div className={styles.settingsActionsRow}>
                <Button
                  type="button"
                  onClick={() => setConfirmRevokeOthersOpen(true)}
                >
                  {t("revokeOtherSessions", {
                    defaultValue: "Sign out everywhere else",
                  })}
                </Button>
              </div>
            )}
          </>
        )}
        <p className={styles.lead}>
          {t("devicesCrossLink", {
            defaultValue: "Manage registered offline download devices under ",
          })}
          <Link to="/settings/devices">{t("devices")}</Link>.
        </p>
        {sessionMessage && (
          <SettingsFeedbackBanner
            message={sessionMessage.text}
            isError={sessionMessage.isError}
          />
        )}
      </FormSection>
      <ConfirmDialog
        open={confirmUnlinkProvider !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmUnlinkProvider(null);
        }}
        title={t("unlinkAccount", { defaultValue: "Unlink sign-in provider" })}
        description={t("unlinkAccountConfirm", {
          defaultValue:
            "Unlink this sign-in provider from your Feylore account?",
        })}
        confirmLabel={t("unlinkAccount", { defaultValue: "Unlink" })}
        tone="danger"
        busy={savingIdentity}
        onConfirm={() => {
          if (confirmUnlinkProvider) void unlinkOidc(confirmUnlinkProvider);
        }}
      />
      <ConfirmDialog
        open={confirmRevokeOthersOpen}
        onOpenChange={setConfirmRevokeOthersOpen}
        title={t("revokeOtherSessions", {
          defaultValue: "Sign out everywhere else",
        })}
        description={t("revokeOtherSessionsConfirm", {
          defaultValue: "Sign out all other active sessions on your account?",
        })}
        confirmLabel={t("revokeOtherSessions", {
          defaultValue: "Sign out everywhere else",
        })}
        tone="danger"
        onConfirm={revokeOtherSessions}
      />
    </SettingsPageShell>
  );
}
