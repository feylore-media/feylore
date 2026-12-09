import { useSearchParams } from "react-router";
import { useAdminDraftGuard } from "./useAdminDraftGuard";
import { Fragment, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuth, usePermission } from "../../auth-context";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { PERMISSIONS, ROLE_NAMES } from "@shared/permissions";
import ingestStyles from "../../../components/ingest/ingest.module.css";
import pageStyles from "../pages.module.css";
import { AdminExpandChevron } from "./AdminExpandChevron";
import { formatRelativeTime } from "./format-relative-time";
import adminStyles from "./admin.module.css";
import type { RoleWithPermissions } from "./permission-groups";
import { UserDetailPanel, type AdminUserSummary } from "./UserDetailPanel";

interface RoleOption {
  name: string;
  description: string | null;
  permissions?: string[];
}

const emptyCreateForm = {
  email: "",
  username: "",
  displayName: "",
  password: "",
  roleNames: [ROLE_NAMES.MEMBER] as string[],
};

function toggleRole(roleName: string, checked: boolean, target: string[]) {
  if (checked) {
    return [...new Set([...target, roleName])];
  }
  return target.filter((r) => r !== roleName);
}

function UserStatusIndicator({
  disabled,
  activeLabel,
  disabledLabel,
}: {
  disabled: boolean;
  activeLabel: string;
  disabledLabel: string;
}) {
  return (
    <span className={adminStyles.statusIndicator}>
      <span
        className={
          disabled ? adminStyles.statusDotDisabled : adminStyles.statusDotActive
        }
      />
      {disabled ? disabledLabel : activeLabel}
    </span>
  );
}

export function AdminUsersPage() {
  const { t } = useTranslation("admin");
  const { user: currentUser } = useAuth();
  const canWrite = usePermission(PERMISSIONS.USERS_WRITE);
  const canAssignRoles = usePermission(PERMISSIONS.USERS_ROLES_ASSIGN);
  const canReadRoles = usePermission(PERMISSIONS.ROLES_READ);
  const [users, setUsers] = useState<AdminUserSummary[] | null>(null);
  const [roles, setRoles] = useState<RoleOption[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState(emptyCreateForm);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [roleWarning, setRoleWarning] = useState<string | null>(null);

  const [params, setParams] = useSearchParams();
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const [pending, setPending] = useState(false);
  const [detailDirty, setDetailDirty] = useState(false);
  useAdminDraftGuard(
    creating && JSON.stringify(createForm) !== JSON.stringify(emptyCreateForm),
  );
  const query = params.toString();
  const expandedUser = users?.find((u) => u.id === expandedId) ?? null;
  const rolesWithPermissions: RoleWithPermissions[] = roles.map((role) => ({
    name: role.name,
    permissions: role.permissions ?? [],
  }));

  async function loadUsers() {
    try {
      const res = await api<{
        data: AdminUserSummary[];
        nextCursor: string | null;
      }>(`/users?${query}`);
      setUsers(res.data);
      setNextCursor(res.nextCursor);
      if (expandedId && !res.data.some((u) => u.id === expandedId)) {
        setExpandedId(null);
      }
    } catch {
      setError(t("usersLoadError"));
      setUsers([]);
    }
  }

  useEffect(() => {
    void loadUsers();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload bounded page when its URL filters change
  }, [query]);
  useEffect(() => {
    if (!canReadRoles && !canAssignRoles) return;
    void api<{ data: RoleOption[] }>(
      canReadRoles ? "/roles" : "/users/role-options",
    )
      .then((res) => setRoles(res.data))
      .catch(() => setError(t("waveD.rolesUnavailable")));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once on mount
  }, [canReadRoles, canAssignRoles]);

  function toggleExpand(userId: string) {
    if (detailDirty && !window.confirm(t("waveA.unsaved"))) return;
    setExpandedId((prev) => (prev === userId ? null : userId));
    setMessage(null);
    setError(null);
    setRoleWarning(null);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!canWrite || pending) return;
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api<{
        data: { id: string; warnings?: string[] };
      }>("/users", {
        method: "POST",
        body: JSON.stringify({
          email: createForm.email,
          username: createForm.username,
          displayName: createForm.displayName,
          password: createForm.password || undefined,
          roleNames: createForm.roleNames,
        }),
      });
      setMessage(t("usersCreated"));
      setRoleWarning(res.data.warnings?.[0] ?? null);
      setCreating(false);
      setCreateForm(emptyCreateForm);
      await loadUsers();
      setExpandedId(res.data.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("usersLoadError"));
    } finally {
      setPending(false);
    }
  }

  if (users === null) return <p role="status">{t("waveA.loading")}</p>;

  return (
    <div>
      <div className={pageStyles.pageHeader}>
        <div>
          <h2>{t("usersTitle")}</h2>
          <p className={ingestStyles.hint}>{t("usersDescription")}</p>
        </div>
        {canWrite && (
          <Button type="button" onClick={() => setCreating((v) => !v)}>
            {t("usersCreate")}
          </Button>
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setParams({
            ...Object.fromEntries([...params].filter(([k]) => k !== "cursor")),
            q: search,
          });
        }}
      >
        <div className={pageStyles.settingsField}>
          <label htmlFor="user-search">{t("waveD.userSearch")}</label>
          <input
            id="user-search"
            value={search}
            maxLength={120}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <label htmlFor="user-status">{t("colStatus")}</label>
        <select
          id="user-status"
          value={params.get("status") ?? ""}
          onChange={(e) =>
            setParams({
              ...Object.fromEntries(
                [...params].filter(([k]) => k !== "cursor" && k !== "status"),
              ),
              ...(e.target.value ? { status: e.target.value } : {}),
            })
          }
        >
          <option value="">{t("waveD.all")}</option>
          <option value="active">{t("usersStatusActive")}</option>
          <option value="disabled">{t("usersStatusDisabled")}</option>
        </select>
        <label htmlFor="user-role">{t("colRole")}</label>
        <select
          id="user-role"
          value={params.get("role") ?? ""}
          onChange={(e) =>
            setParams({
              ...Object.fromEntries(
                [...params].filter(([k]) => k !== "cursor" && k !== "role"),
              ),
              ...(e.target.value ? { role: e.target.value } : {}),
            })
          }
        >
          <option value="">{t("waveD.all")}</option>
          {roles.map((r) => (
            <option key={r.name} value={r.name}>
              {r.name}
            </option>
          ))}
        </select>
        <Button type="submit">{t("waveD.filter")}</Button>
        <Button
          type="button"
          onClick={() => {
            setParams({});
            setSearch("");
          }}
        >
          {t("waveD.reset")}
        </Button>
      </form>
      {message && <p className={pageStyles.settingsMessage}>{message}</p>}
      {error && <p className={adminStyles.error}>{error}</p>}
      {roleWarning && (
        <p className={adminStyles.hint}>{t("usersRoleWarning")}</p>
      )}

      {creating && canWrite && (
        <form className={pageStyles.settingsSection} onSubmit={handleCreate}>
          <h3>{t("usersCreate")}</h3>
          <div className={pageStyles.settingsField}>
            <label htmlFor="create-email">{t("fieldEmail")}</label>
            <input
              id="create-email"
              type="email"
              required
              value={createForm.email}
              onChange={(e) =>
                setCreateForm((f) => ({ ...f, email: e.target.value }))
              }
            />
          </div>
          <div className={pageStyles.settingsField}>
            <label htmlFor="create-username">{t("fieldUsername")}</label>
            <input
              id="create-username"
              required
              value={createForm.username}
              onChange={(e) =>
                setCreateForm((f) => ({ ...f, username: e.target.value }))
              }
            />
          </div>
          <div className={pageStyles.settingsField}>
            <label htmlFor="create-display">{t("fieldDisplayName")}</label>
            <input
              id="create-display"
              required
              value={createForm.displayName}
              onChange={(e) =>
                setCreateForm((f) => ({ ...f, displayName: e.target.value }))
              }
            />
          </div>
          <div className={pageStyles.settingsField}>
            <label htmlFor="create-password">
              {t("fieldPasswordOptional")}
            </label>
            <input
              id="create-password"
              type="password"
              minLength={8}
              value={createForm.password}
              onChange={(e) =>
                setCreateForm((f) => ({ ...f, password: e.target.value }))
              }
            />
          </div>
          {canAssignRoles && (
            <fieldset className={pageStyles.settingsField}>
              <legend>{t("usersRoles")}</legend>
              {roles.map(({ name: roleName }) => (
                <label key={roleName} style={{ display: "block" }}>
                  <input
                    type="checkbox"
                    checked={createForm.roleNames.includes(roleName)}
                    onChange={(e) =>
                      setCreateForm((f) => ({
                        ...f,
                        roleNames: toggleRole(
                          roleName,
                          e.target.checked,
                          f.roleNames,
                        ),
                      }))
                    }
                  />{" "}
                  {roleName}
                </label>
              ))}
            </fieldset>
          )}
          <Button type="submit" disabled={pending}>
            {t("usersCreate")}
          </Button>{" "}
          <Button
            type="button"
            disabled={pending}
            onClick={() => {
              setCreating(false);
              setCreateForm(emptyCreateForm);
            }}
          >
            {t("waveA.cancel")}
          </Button>
        </form>
      )}

      {nextCursor && (
        <Button
          type="button"
          onClick={() => {
            setExpandedId(null);
            setParams({ ...Object.fromEntries(params), cursor: nextCursor });
          }}
        >
          {t("waveD.next")}
        </Button>
      )}
      {users.length === 0 ? (
        <p className={adminStyles.hint}>{t("usersNoUsers")}</p>
      ) : (
        <div className={adminStyles.adminTableWrap}>
          <table className={adminStyles.adminTable}>
            <thead>
              <tr>
                <th scope="col" className={adminStyles.colChevron} />
                <th scope="col" className={adminStyles.colUser}>
                  {t("colUser")}
                </th>
                <th scope="col" className={adminStyles.colEmail}>
                  {t("colEmail")}
                </th>
                <th scope="col" className={adminStyles.colRoles}>
                  {t("colRoles")}
                </th>
                <th scope="col" className={adminStyles.colStatus}>
                  {t("colStatus")}
                </th>
                <th scope="col" className={adminStyles.colNumeric}>
                  {t("colLastLogin")}
                </th>
                <th scope="col" className={adminStyles.colNumeric}>
                  {t("colMedia")}
                </th>
                <th scope="col" className={adminStyles.colManage}>
                  {t("colManage")}
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => {
                const isExpanded = expandedId === u.id;
                const panelId = `user-detail-${u.id}`;

                return (
                  <Fragment key={u.id}>
                    <tr
                      className={
                        isExpanded
                          ? adminStyles.adminRowExpanded
                          : adminStyles.adminRow
                      }
                      tabIndex={0}
                      role="button"
                      aria-expanded={isExpanded}
                      aria-controls={panelId}
                      onClick={() => toggleExpand(u.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          toggleExpand(u.id);
                        }
                      }}
                    >
                      <td className={adminStyles.colChevron}>
                        <AdminExpandChevron expanded={isExpanded} />
                      </td>
                      <td>
                        <span className={adminStyles.userCellPrimary}>
                          @{u.username}
                        </span>
                      </td>
                      <td>
                        <span className={adminStyles.cellMuted} title={u.email}>
                          {u.email}
                        </span>
                      </td>
                      <td>
                        <span className={adminStyles.cellRoles}>
                          {u.roleNames.join(", ")}
                        </span>
                      </td>
                      <td>
                        <UserStatusIndicator
                          disabled={Boolean(u.disabledAt)}
                          activeLabel={t("usersStatusActive")}
                          disabledLabel={t("usersStatusDisabled")}
                        />
                      </td>
                      <td className={adminStyles.colNumeric}>
                        <span className={adminStyles.cellMuted}>
                          {formatRelativeTime(
                            u.lastLoginAt,
                            t("lastLoginNever"),
                          )}
                        </span>
                      </td>
                      <td className={adminStyles.colNumeric}>
                        <span className={adminStyles.cellMuted}>
                          {t("mediaNotTracked")}
                        </span>
                      </td>
                      <td className={adminStyles.colManage}>
                        <button
                          type="button"
                          className={adminStyles.manageButton}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(u.id);
                          }}
                        >
                          {t("usersManage")}
                        </button>
                      </td>
                    </tr>
                    {isExpanded && expandedUser && (
                      <tr className={adminStyles.adminExpandRow}>
                        <td colSpan={8} className={adminStyles.adminExpandCell}>
                          <div
                            id={panelId}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <UserDetailPanel
                              user={expandedUser}
                              roles={roles}
                              rolesWithPermissions={rolesWithPermissions}
                              canWrite={canWrite}
                              canAssignRoles={canAssignRoles}
                              currentUserId={currentUser?.id}
                              onMutated={loadUsers}
                              onMessage={setMessage}
                              onError={setError}
                              onRoleWarning={setRoleWarning}
                              onDirtyChange={setDetailDirty}
                            />
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
