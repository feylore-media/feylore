import { Button } from "../../../components/primitives";
import { useAdminDraftGuard } from "./useAdminDraftGuard";
import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { PERMISSIONS, ROLE_NAMES } from "@shared/permissions";
import ingestStyles from "../../../components/ingest/ingest.module.css";
import pageStyles from "../pages.module.css";
import { AdminExpandChevron } from "./AdminExpandChevron";
import adminStyles from "./admin.module.css";
import { RolePermissionEditor } from "./RolePermissionEditor";

interface RoleRow {
  id: string;
  token: string;
  name: string;
  description: string | null;
  permissions: string[];
}

interface PermissionRow {
  id: string;
  key: string;
  description: string | null;
}

export function AdminRolesPage() {
  const { t } = useTranslation("admin");
  const canWrite = usePermission(PERMISSIONS.ROLES_WRITE);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [allPermissions, setAllPermissions] = useState<PermissionRow[]>([]);
  const [expandedName, setExpandedName] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [roleDirty, setRoleDirty] = useState(false);

  const [creating, setCreating] = useState<{
    name: string;
    description: string;
    permissions: string[];
  } | null>(null);
  const [pending, setPending] = useState(false);
  useAdminDraftGuard(!!creating);
  const expandedRole = roles.find((r) => r.name === expandedName) ?? null;
  const isAdminRole = expandedName === ROLE_NAMES.ADMIN;

  async function loadRoles() {
    const res = await api<{ data: RoleRow[] }>("/roles");
    setRoles(res.data);
    setLoaded(true);
    if (expandedName && !res.data.some((r) => r.name === expandedName)) {
      setExpandedName(null);
    }
  }

  useEffect(() => {
    void loadRoles().catch((e) => setError(e.message));
    void api<{ data: PermissionRow[] }>("/permissions")
      .then((res) => setAllPermissions(res.data))
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once on mount
  }, []);

  function toggleExpand(roleName: string) {
    if (roleDirty && !window.confirm(t("waveA.unsaved"))) return;
    setExpandedName((prev) => (prev === roleName ? null : roleName));
    setMessage(null);
    setError(null);
  }

  async function handleSavePermissions(permissions: string[]) {
    if (!canWrite || !expandedName || isAdminRole) return;
    setError(null);
    setMessage(null);
    try {
      const { data: impact } = await api<{
        data: { token: string; assignedUsers: number };
      }>(`/roles/${expandedName}/impact`);
      if (impact.token !== expandedRole?.token)
        throw new Error(t("waveD.roleStale"));
      if (
        !window.confirm(t("waveD.roleImpact", { count: impact.assignedUsers }))
      )
        throw new Error(t("waveD.cancelled"));
      await api(`/roles/${expandedName}/permissions`, {
        method: "PUT",
        body: JSON.stringify({ permissions, token: expandedRole?.token }),
      });
      setMessage(t("rolesSaved"));
      await loadRoles();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
      throw err;
    }
  }

  async function create() {
    if (!creating || pending) return;
    setPending(true);
    setError(null);
    try {
      await api("/roles", { method: "POST", body: JSON.stringify(creating) });
      setCreating(null);
      await loadRoles();
      setMessage(t("rolesSaved"));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  async function remove(role: RoleRow) {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const { data: impact } = await api<{
        data: { token: string; assignedUsers: number; builtIn: boolean };
      }>(`/roles/${role.name}/impact`);
      if (impact.token !== role.token) throw new Error(t("waveD.roleStale"));
      if (
        !window.confirm(
          t("waveD.removeRoleImpact", {
            role: role.name,
            count: impact.assignedUsers,
          }),
        )
      )
        return;
      await api(`/roles/${role.name}`, {
        method: "DELETE",
        body: JSON.stringify({ token: impact.token, confirm: true }),
      });
      await loadRoles();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <div>
      <h2>{t("rolesTitle")}</h2>
      <p className={ingestStyles.hint}>{t("rolesDescription")}</p>
      <p>
        <Link to="/admin/access/permissions">{t("rolesViewPermissions")}</Link>
      </p>
      {message && <p className={pageStyles.settingsMessage}>{message}</p>}
      {error && <p className={adminStyles.error}>{error}</p>}
      {!loaded && !error && <p role="status">{t("waveA.loading")}</p>}

      {canWrite && (
        <Button
          type="button"
          disabled={pending}
          onClick={() =>
            setCreating({ name: "", description: "", permissions: [] })
          }
        >
          {t("waveD.createRole")}
        </Button>
      )}
      {creating && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
          className={pageStyles.settingsSection}
        >
          <div className={pageStyles.settingsField}>
            <label htmlFor="role-name">{t("waveD.roleName")}</label>
            <input
              id="role-name"
              required
              minLength={2}
              maxLength={64}
              pattern="[a-z][a-z0-9-]{1,63}"
              value={creating.name}
              onChange={(e) =>
                setCreating({ ...creating, name: e.target.value })
              }
            />
          </div>
          <div className={pageStyles.settingsField}>
            <label htmlFor="role-description">{t("colDescription")}</label>
            <input
              id="role-description"
              maxLength={500}
              value={creating.description}
              onChange={(e) =>
                setCreating({ ...creating, description: e.target.value })
              }
            />
          </div>
          <p>
            {t("effectivePermissionsCount", {
              count: creating.permissions.length,
            })}
          </p>
          <Button type="submit" disabled={pending}>
            {t("waveD.createRole")}
          </Button>{" "}
          <Button
            type="button"
            disabled={pending}
            onClick={() => setCreating(null)}
          >
            {t("waveA.cancel")}
          </Button>
        </form>
      )}
      <div className={adminStyles.adminTableWrap}>
        <table className={adminStyles.adminTable}>
          <thead>
            <tr>
              <th scope="col" className={adminStyles.colChevron} />
              <th scope="col" className={adminStyles.colRole}>
                {t("colRole")}
              </th>
              <th scope="col" className={adminStyles.colDescription}>
                {t("colDescription")}
              </th>
              <th scope="col" className={adminStyles.colPermissionCount}>
                {t("colPermissions")}
              </th>
            </tr>
          </thead>
          <tbody>
            {roles.map((role) => {
              const isExpanded = expandedName === role.name;
              const panelId = `role-detail-${role.name}`;

              return (
                <Fragment key={role.id}>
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
                    onClick={() => toggleExpand(role.name)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleExpand(role.name);
                      }
                    }}
                  >
                    <td className={adminStyles.colChevron}>
                      <AdminExpandChevron expanded={isExpanded} />
                    </td>
                    <td>
                      <span className={adminStyles.userCellPrimary}>
                        {role.name}
                      </span>
                    </td>
                    <td>
                      <span className={adminStyles.cellMuted}>
                        {role.description ?? "—"}
                      </span>
                    </td>
                    <td className={adminStyles.colPermissionCount}>
                      <span className={adminStyles.cellMuted}>
                        {role.permissions.length}
                      </span>
                    </td>
                  </tr>
                  {isExpanded && expandedRole && (
                    <tr className={adminStyles.adminExpandRow}>
                      <td colSpan={4} className={adminStyles.adminExpandCell}>
                        <div id={panelId} onClick={(e) => e.stopPropagation()}>
                          {canWrite && (
                            <p>
                              <Button
                                type="button"
                                disabled={pending}
                                onClick={() =>
                                  setCreating({
                                    name: "",
                                    description: expandedRole.description ?? "",
                                    permissions: expandedRole.permissions,
                                  })
                                }
                              >
                                {t("waveD.cloneRole")}
                              </Button>
                              {!Object.values(ROLE_NAMES).includes(
                                expandedRole.name as never,
                              ) && (
                                <Button
                                  type="button"
                                  disabled={pending}
                                  onClick={() => void remove(expandedRole)}
                                >
                                  {t("waveD.removeRole")}
                                </Button>
                              )}
                            </p>
                          )}
                          {isAdminRole ? (
                            <div className={adminStyles.adminPanel}>
                              <p className={adminStyles.hint}>
                                {t("rolesAdminReadOnly")}
                              </p>
                            </div>
                          ) : (
                            <RolePermissionEditor
                              roleName={expandedRole.name}
                              initialPermissions={expandedRole.permissions}
                              allPermissions={allPermissions}
                              canWrite={canWrite && allPermissions.length > 0}
                              onSave={handleSavePermissions}
                              onDirtyChange={setRoleDirty}
                            />
                          )}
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
    </div>
  );
}
