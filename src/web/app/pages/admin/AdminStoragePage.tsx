import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams, useNavigate } from "react-router";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import type { MountOperations } from "@shared/storage-policy";
import { AdminPage } from "./AdminPage";
import { Button } from "../../../components/primitives";
import { IngestSourcesSection } from "../../../components/admin/storage/IngestSourcesSection";
import { useAdminDraftGuard } from "./useAdminDraftGuard";
import styles from "./admin-configuration.module.css";
type Mount = {
  id: string;
  name: string;
  kind: string;
  rootPath: string;
  roles: string[];
  modules: string[];
  hashEnabled: boolean;
  watchEnabled: boolean;
  processingEnabled: boolean;
  externalManager: string | null;
  operations: MountOperations;
  revision: number;
  health: { exists: boolean; readable: boolean; writable: boolean };
  capacity: { total: number; free: number } | null;
};
type Detail = Mount & {
  impact: {
    token: string;
    canRemove: boolean;
    references: { kind: string; count: number }[];
    profiles: { id: string; version: number }[];
  };
  libraries: { id: string; name: string; intended_domain: string }[];
  sources: { id: string; name: string; enabled: boolean; recursive: boolean }[];
};
export function AdminStoragePage() {
  const { t } = useTranslation("admin");
  const { id } = useParams();
  const navigate = useNavigate();
  const canWrite = usePermission(PERMISSIONS.STORAGE_WRITE),
    canAdmin = usePermission(PERMISSIONS.SYSTEM_SETTINGS_READ);
  const [rows, setRows] = useState<Mount[]>([]),
    [draft, setDraft] = useState<Detail>(),
    [saved, setSaved] = useState<Detail>(),
    [message, setMessage] = useState(""),
    [query, setQuery] = useState(""),
    [cursor, setCursor] = useState<string>(),
    [busy, setBusy] = useState(false),
    [impact, setImpact] = useState(false),
    [create, setCreate] = useState(false),
    [registration, setRegistration] = useState({
      name: "",
      rootPath: "",
      kind: "external",
    });
  const load = async () => {
    if (id) {
      const r = await api<{ data: Detail }>(`/storage/locations/${id}/detail`);
      setDraft(r.data);
      setSaved(r.data);
    } else {
      const r = await api<{ data: Mount[] }>(
        `/storage/locations?limit=32&q=${encodeURIComponent(query)}${cursor ? "&cursor=" + cursor : ""}`,
      );
      setRows(r.data);
    }
  };
  useEffect(() => {
    let active = true;
    void (async () => {
      if (id) {
        const r = await api<{ data: Detail }>(
          `/storage/locations/${id}/detail`,
        );
        if (active) {
          setDraft(r.data);
          setSaved(r.data);
        }
      } else {
        const r = await api<{ data: Mount[] }>(
          `/storage/locations?limit=32&q=${encodeURIComponent(query)}${cursor ? "&cursor=" + cursor : ""}`,
        );
        if (active) setRows(r.data);
      }
    })().catch((e) => setMessage(e.message));
    return () => {
      active = false;
    };
  }, [id, query, cursor]);
  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  useAdminDraftGuard(dirty);
  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      await api(`/storage/locations/${id}`, {
        method: "PATCH",
        body: JSON.stringify({
          revision: draft.revision,
          name: draft.name,
          hashEnabled: draft.hashEnabled,
          processingEnabled: draft.processingEnabled,
          externalManager: draft.externalManager,
          operations: draft.operations,
        }),
      });
      await load();
      setMessage(t("waveA.saved"));
      setImpact(false);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AdminPage
      title={t(id ? "waveA.mountDetail" : "waveA.mounts")}
      description={t("waveA.mountHelp")}
    >
      {message && <p role="status">{message}</p>}
      {id ? (
        <>
          {!draft ? (
            <p role="status">{t("waveA.loading")}</p>
          ) : (
            <>
              <Link to="/admin/library/storage">{t("waveA.back")}</Link>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                <label className={styles.field}>
                  {t("waveA.name")}
                  <input
                    required
                    value={draft.name}
                    disabled={!canWrite}
                    onChange={(e) =>
                      setDraft({ ...draft, name: e.target.value })
                    }
                  />
                </label>
                <p>
                  {t("waveA.path")}: <code>{draft.rootPath}</code>
                </p>
                <p>
                  {t("waveA.kind")}: {draft.kind}
                </p>
                <p>
                  {draft.health.exists
                    ? t("waveA.available")
                    : t("waveA.unavailableMount")}
                </p>
                <p>
                  {t("waveA.capacity")}:{" "}
                  {draft.capacity
                    ? `${draft.capacity.total} / ${draft.capacity.free}`
                    : "?"}
                </p>
                <label className={styles.field}>
                  {t("waveA.manager")}
                  <input
                    value={draft.externalManager ?? ""}
                    disabled={!canWrite || draft.kind === "managed"}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        externalManager: e.target.value || null,
                      })
                    }
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={draft.processingEnabled}
                    disabled={!canWrite}
                    onChange={(e) => {
                      setDraft({
                        ...draft,
                        processingEnabled: e.target.checked,
                      });
                      setImpact(true);
                    }}
                  />
                  {t("waveA.processing")}
                </label>
                <p>{t("waveA.confirmDisable")}</p>
                <label>
                  <input
                    type="checkbox"
                    checked={draft.hashEnabled}
                    disabled={!canWrite || draft.kind === "managed"}
                    onChange={(e) =>
                      setDraft({ ...draft, hashEnabled: e.target.checked })
                    }
                  />
                  {t("waveA.hash")}
                </label>
                <fieldset disabled={!canWrite || draft.kind !== "managed"}>
                  <legend>{t("waveA.permissions")}</legend>
                  {(
                    Object.keys(draft.operations) as (keyof MountOperations)[]
                  ).map((key) => (
                    <label key={key}>
                      <input
                        type="checkbox"
                        checked={draft.operations[key]}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            operations: {
                              ...draft.operations,
                              [key]: e.target.checked,
                            },
                          })
                        }
                      />
                      {key}
                    </label>
                  ))}
                </fieldset>
                <p>{t("waveA.safeCommit")}</p>
                <div className={styles.actions}>
                  <Button type="submit" disabled={!canWrite || !dirty || busy}>
                    {t("waveA.save")}
                  </Button>
                  <Button
                    disabled={!dirty || busy}
                    onClick={() => {
                      setDraft(saved);
                      setImpact(false);
                    }}
                  >
                    {t("waveA.cancel")}
                  </Button>
                </div>
              </form>
              <h3>{t("waveA.references")}</h3>
              <ul>
                {draft.libraries.map((l) => (
                  <li key={l.id}>
                    {l.name} / {l.intended_domain}
                  </li>
                ))}
              </ul>
              <h3>{t("waveA.profiles")}</h3>
              <ul>
                {draft.impact.profiles.map((p) => (
                  <li key={p.id}>
                    <Link
                      to={`/admin/ingestion/policies?mount=${id}&profile=${p.id}`}
                    >
                      {p.id} v{p.version}
                    </Link>
                  </li>
                ))}
              </ul>
              <h3>{t("waveA.routes")}</h3>
              <ul>
                {draft.sources.map((s) => (
                  <li key={s.id}>
                    {s.name} /{" "}
                    {s.enabled ? t("waveA.available") : t("waveA.disabled")}
                  </li>
                ))}
              </ul>
              <p>{t("waveA.stability")}</p>
              <Button onClick={() => setImpact(!impact)}>
                {t("waveA.review")}
              </Button>
              {impact && (
                <section>
                  <ul>
                    {draft.impact.references.map((r) => (
                      <li key={r.kind}>
                        {r.kind}: {r.count}
                      </li>
                    ))}
                  </ul>
                  {!draft.impact.canRemove && <p>{t("waveA.removeBlocked")}</p>}
                  <Button
                    disabled={
                      !canWrite || !draft.impact.canRemove || busy || dirty
                    }
                    onClick={() => {
                      setBusy(true);
                      void api(`/storage/locations/${id}`, {
                        method: "DELETE",
                        body: JSON.stringify({ token: draft.impact.token }),
                      })
                        .then(() => navigate("/admin/library/storage"))
                        .catch((e) => setMessage(e.message))
                        .finally(() => setBusy(false));
                    }}
                  >
                    {t("waveA.remove")}
                  </Button>
                </section>
              )}
              <div className={styles.actions}>
                <Link to={`/admin/ingestion/pipeline?mount=${id}`}>
                  {t("pipeline")}
                </Link>
                <Link to={`/admin/ingestion/stages/organization?mount=${id}`}>
                  {t("waveA.restrictions")}
                </Link>
                <Link to="/admin/operations/tasks">
                  {t("waveA.operations")}
                </Link>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <label className={styles.field}>
            {t("waveA.search")}
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCursor(undefined);
              }}
            />
          </label>
          <ul className={styles.list}>
            {rows.map((r) => (
              <li key={r.id}>
                <Link to={`/admin/library/storage/${r.id}`}>{r.name}</Link>
                <p>
                  {r.kind} /{" "}
                  {r.processingEnabled
                    ? t("waveA.processing")
                    : t("waveA.disabled")}{" "}
                  /{" "}
                  {r.health.exists
                    ? t("waveA.available")
                    : t("waveA.unavailableMount")}
                </p>
                <p>
                  {t("waveA.roles")}: {r.roles.join(", ")} /{" "}
                  {r.modules.join(", ")}
                </p>
                <code>{r.rootPath}</code>
                <p>
                  {t("waveA.capacity")}:{" "}
                  {r.capacity
                    ? `${r.capacity.total} / ${r.capacity.free}`
                    : "?"}
                </p>
              </li>
            ))}
          </ul>
          {!rows.length && <p>{t("waveA.noData")}</p>}
          <div className={styles.actions}>
            {cursor && (
              <Button onClick={() => setCursor(undefined)}>
                {t("waveA.back")}
              </Button>
            )}
            {rows.length === 32 && (
              <Button onClick={() => setCursor(rows.at(-1)?.id)}>
                {t("waveA.more")}
              </Button>
            )}
            {canWrite && (
              <Button onClick={() => setCreate(!create)}>
                {t("waveA.createMount")}
              </Button>
            )}
          </div>
          {create && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                setBusy(true);
                void api("/storage/locations", {
                  method: "POST",
                  body: JSON.stringify(registration),
                })
                  .then(() => {
                    setCreate(false);
                    return load();
                  })
                  .catch((e) => setMessage(e.message))
                  .finally(() => setBusy(false));
              }}
            >
              <label className={styles.field}>
                {t("waveA.name")}
                <input
                  required
                  value={registration.name}
                  onChange={(e) =>
                    setRegistration({ ...registration, name: e.target.value })
                  }
                />
              </label>
              <label className={styles.field}>
                {t("waveA.path")}
                <input
                  required
                  value={registration.rootPath}
                  onChange={(e) =>
                    setRegistration({
                      ...registration,
                      rootPath: e.target.value,
                    })
                  }
                />
              </label>
              <label className={styles.field}>
                {t("waveA.kind")}
                <select
                  value={registration.kind}
                  onChange={(e) =>
                    setRegistration({ ...registration, kind: e.target.value })
                  }
                >
                  {["managed", "external", "read_only"].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
              </label>
              <Button type="submit" disabled={busy}>
                {t("waveA.createMount")}
              </Button>
            </form>
          )}
          {canAdmin && (
            <IngestSourcesSection
              storageLocations={rows.map((r) => ({ id: r.id, name: r.name }))}
            />
          )}
          <Link to="/admin/ingestion/stages/discovery">
            {t("waveA.uploadLimit")}
          </Link>
        </>
      )}
    </AdminPage>
  );
}
