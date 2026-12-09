import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { useAdminDraftGuard } from "./useAdminDraftGuard";
import pageStyles from "../pages.module.css";
import adminStyles from "./admin.module.css";
import {
  computeEffectivePermissions,
  groupPermissions,
  type RoleWithPermissions,
} from "./permission-groups";

export interface AdminUserSummary {
  id: string;
  email: string;
  username: string;
  displayName: string;
  disabledAt: string | null;
  roleNames: string[];
  lastLoginAt: string | null;
}

interface RoleOption {
  name: string;
  description: string | null;
}

interface UserDetail extends AdminUserSummary {
  token: string;
  effectivePermissions: string[];
  hasPassword: boolean;
  oidcIdentityCount: number;
}

interface UserDetailPanelProps {
  user: AdminUserSummary;
  roles: RoleOption[];
  rolesWithPermissions: RoleWithPermissions[];
  canWrite: boolean;
  canAssignRoles: boolean;
  currentUserId: string | undefined;
  onMutated: () => Promise<void>;
  onMessage: (message: string | null) => void;
  onError: (error: string | null) => void;
  onRoleWarning: (warning: string | null) => void;
  onDirtyChange: (dirty: boolean) => void;
}

function toggleRole(roleName: string, checked: boolean, target: string[]) {
  if (checked) {
    return [...new Set([...target, roleName])];
  }
  return target.filter((r) => r !== roleName);
}

export function UserDetailPanel({
  user,
  roles,
  rolesWithPermissions,
  canWrite,
  canAssignRoles,
  currentUserId,
  onMutated,
  onMessage,
  onError,
  onRoleWarning,
  onDirtyChange,
}: UserDetailPanelProps) {
  const { t } = useTranslation("admin");
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [editForm, setEditForm] = useState({
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    password: "",
  });
  const [editRoles, setEditRoles] = useState(user.roleNames);
  const [impact, setImpact] = useState<{ deletionBlocked: boolean } | null>(
    null,
  );
  const [pending, setPending] = useState(false);
  const original = {
    email: user.email,
    username: user.username,
    displayName: user.displayName,
    password: "",
  };
  const dirty =
    JSON.stringify(editForm) !== JSON.stringify(original) ||
    JSON.stringify(editRoles) !== JSON.stringify(user.roleNames);
  useAdminDraftGuard(dirty);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  const [deleteConfirm, setDeleteConfirm] = useState("");

  useEffect(() => {
    setDetail(null);
    setEditForm({
      email: user.email,
      username: user.username,
      displayName: user.displayName,
      password: "",
    });
    setEditRoles(user.roleNames);
    setDeleteConfirm("");
    setImpact(null);
    void api<{ data: { deletionBlocked: boolean } }>(`/users/${user.id}/impact`)
      .then((r) => setImpact(r.data))
      .catch(() => onError(t("waveD.impactUnavailable")));
    void api<{ data: UserDetail }>(`/users/${user.id}`)
      .then((res) => setDetail(res.data))
      .catch(() => {
        setDetail(null);
        onError(t("usersLoadError"));
      });
  }, [user, onError, t]);

  const effectivePermissions =
    detail?.effectivePermissions ??
    computeEffectivePermissions(user.roleNames, rolesWithPermissions);
  const effectiveGroups = groupPermissions(
    effectivePermissions.map((key) => ({ key, description: null })),
  );

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite || !detail) return;
    if (pending) return;
    setPending(true);
    onError(null);
    onMessage(null);
    try {
      await api(`/users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          email: editForm.email,
          username: editForm.username,
          displayName: editForm.displayName,
          password: editForm.password || undefined,
          token: detail?.token,
        }),
      });
      onMessage(t("usersSaved"));
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : t("usersLoadError"));
    } finally {
      setPending(false);
    }
  }

  async function handleSaveRoles() {
    if (!canAssignRoles || pending || !detail) return;
    if (
      !window.confirm(t("waveD.rolesConfirm", { roles: editRoles.join(", ") }))
    )
      return;
    setPending(true);
    onError(null);
    onMessage(null);
    try {
      const res = await api<{
        data: { warnings?: string[] };
      }>(`/users/${user.id}/roles`, {
        method: "PUT",
        body: JSON.stringify({ roleNames: editRoles, token: detail?.token }),
      });
      onMessage(t("usersRolesSaved"));
      onRoleWarning(res.data.warnings?.[0] ?? null);
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : t("usersLoadError"));
    } finally {
      setPending(false);
    }
  }

  async function handleToggleDisabled() {
    if (!canWrite || pending || !detail) return;
    const disabled = !user.disabledAt;
    if (
      disabled &&
      !window.confirm(t("waveD.disableConfirm", { username: user.username }))
    ) {
      return;
    }
    setPending(true);
    onError(null);
    onMessage(null);
    try {
      await api(`/users/${user.id}/disable`, {
        method: "POST",
        body: JSON.stringify({ disabled, token: detail?.token }),
      });
      onMessage(disabled ? t("usersDisabled") : t("usersEnabled"));
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : t("usersLoadError"));
    } finally {
      setPending(false);
    }
  }

  async function handleDelete() {
    if (
      !canWrite ||
      pending ||
      !detail ||
      deleteConfirm !== user.username ||
      !impact ||
      impact.deletionBlocked
    )
      return;
    setPending(true);
    onError(null);
    onMessage(null);
    try {
      await api(`/users/${user.id}`, {
        method: "DELETE",
        body: JSON.stringify({ confirm: true, token: detail?.token }),
      });
      onMessage(t("usersDeleted"));
      await onMutated();
    } catch (err) {
      onError(err instanceof Error ? err.message : t("usersLoadError"));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={adminStyles.adminPanel} aria-busy={pending}>
      <fieldset
        disabled={pending || !detail}
        style={{ border: 0, padding: 0, minWidth: 0 }}
      >
        <section className={adminStyles.adminPanelSection}>
          <h4 className={adminStyles.adminPanelSectionTitle}>
            {t("sectionProfile")}
          </h4>
          <form id={`edit-user-${user.id}`} onSubmit={handleSaveEdit}>
            <div className={pageStyles.settingsField}>
              <label htmlFor={`edit-display-${user.id}`}>
                {t("fieldDisplayName")}
              </label>
              <input
                id={`edit-display-${user.id}`}
                required
                disabled={!canWrite}
                value={editForm.displayName}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, displayName: e.target.value }))
                }
              />
            </div>
            <div className={pageStyles.settingsField}>
              <label htmlFor={`edit-email-${user.id}`}>{t("fieldEmail")}</label>
              <input
                id={`edit-email-${user.id}`}
                type="email"
                required
                disabled={!canWrite}
                value={editForm.email}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, email: e.target.value }))
                }
              />
            </div>
            <div className={pageStyles.settingsField}>
              <label htmlFor={`edit-username-${user.id}`}>
                {t("fieldUsername")}
              </label>
              <input
                id={`edit-username-${user.id}`}
                required
                disabled={!canWrite}
                value={editForm.username}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, username: e.target.value }))
                }
              />
            </div>
            {canWrite && <Button type="submit">{t("usersSave")}</Button>}
          </form>
        </section>

        {canWrite && (
          <section className={adminStyles.adminPanelSection}>
            <h4 className={adminStyles.adminPanelSectionTitle}>
              {t("sectionPassword")}
            </h4>
            <div className={pageStyles.settingsField}>
              <label htmlFor={`edit-password-${user.id}`}>
                {t("fieldPasswordReset")}
              </label>
              <input
                id={`edit-password-${user.id}`}
                type="password"
                form={`edit-user-${user.id}`}
                minLength={8}
                value={editForm.password}
                onChange={(e) =>
                  setEditForm((f) => ({ ...f, password: e.target.value }))
                }
              />
            </div>
          </section>
        )}

        <section className={adminStyles.adminPanelSection}>
          <h4 className={adminStyles.adminPanelSectionTitle}>
            {t("sectionAccountStatus")}
          </h4>
          {detail && (
            <p className={adminStyles.hint}>
              {detail.hasPassword
                ? t("accountHasPassword")
                : t("accountNoPassword")}
              {detail.oidcIdentityCount > 0
                ? ` ${t("accountOidcCount", { count: detail.oidcIdentityCount })}`
                : ""}
            </p>
          )}
          {canWrite && user.id !== currentUserId && (
            <Button type="button" onClick={() => void handleToggleDisabled()}>
              {user.disabledAt ? t("usersEnable") : t("usersDisable")}
            </Button>
          )}
        </section>

        {canAssignRoles && (
          <section className={adminStyles.adminPanelSection}>
            <h4 className={adminStyles.adminPanelSectionTitle}>
              {t("usersRoles")}
            </h4>
            {roles.map(({ name: roleName }) => (
              <label key={roleName} style={{ display: "block" }}>
                <input
                  type="checkbox"
                  checked={editRoles.includes(roleName)}
                  onChange={(e) =>
                    setEditRoles((prev) =>
                      toggleRole(roleName, e.target.checked, prev),
                    )
                  }
                />{" "}
                {roles.find((r) => r.name === roleName)?.description ??
                  roleName}
              </label>
            ))}
            <p>
              <Button type="button" onClick={() => void handleSaveRoles()}>
                {t("usersSaveRoles")}
              </Button>
            </p>
          </section>
        )}

        {dirty && (
          <Button
            type="button"
            onClick={() => {
              setEditForm(original);
              setEditRoles(user.roleNames);
            }}
          >
            {t("waveA.cancel")}
          </Button>
        )}
        <p>{t("waveD.accessMeaning")}</p>
        <section className={adminStyles.adminPanelSection}>
          <h4 className={adminStyles.adminPanelSectionTitle}>
            {t("sectionEffectivePermissions")}
          </h4>
          <p className={adminStyles.hint}>
            {t("effectivePermissionsCount", {
              count: effectivePermissions.length,
            })}
          </p>
          {effectiveGroups.map((group) => (
            <div key={group.labelKey} className={adminStyles.permissionGroup}>
              <p className={adminStyles.permissionGroupTitle}>
                {t(group.labelKey)}
              </p>
              <ul className={adminStyles.effectivePermissionList}>
                {group.items
                  .sort((a, b) => a.key.localeCompare(b.key))
                  .map((perm) => (
                    <li
                      key={perm.key}
                      className={adminStyles.effectivePermissionTag}
                    >
                      {perm.key}
                    </li>
                  ))}
              </ul>
            </div>
          ))}
        </section>

        {canWrite && user.id !== currentUserId && (
          <section
            className={`${adminStyles.adminPanelSection} ${adminStyles.dangerSection}`}
          >
            <h4 className={adminStyles.adminPanelSectionTitle}>
              {t("sectionDangerZone")}
            </h4>
            <p className={adminStyles.hint}>{t("usersDeletePrompt")}</p>
            <p>
              {impact
                ? t(
                    impact.deletionBlocked
                      ? "waveD.deletionBlocked"
                      : "waveD.deletionImpact",
                  )
                : t("waveD.impactUnavailable")}
            </p>
            <div className={pageStyles.settingsField}>
              <label htmlFor={`delete-confirm-${user.id}`}>
                {t("usersDeleteConfirm")}
              </label>
              <input
                id={`delete-confirm-${user.id}`}
                value={deleteConfirm}
                onChange={(e) => setDeleteConfirm(e.target.value)}
                placeholder={user.username}
              />
            </div>
            <Button
              type="button"
              disabled={
                deleteConfirm !== user.username ||
                !impact ||
                impact.deletionBlocked
              }
              onClick={() => void handleDelete()}
            >
              {t("usersDelete")}
            </Button>
          </section>
        )}
      </fieldset>
    </div>
  );
}
