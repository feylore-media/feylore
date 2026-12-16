import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { usePermission } from "../../auth-context";
import { useModules } from "../../modules-context";
import { PERMISSIONS } from "@shared/permissions";
import type { CapabilityDescriptor } from "@shared/ingestion-capabilities";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { ForbiddenPage, NotFoundPage } from "../../../components/StatusPage";
import { AdminPage } from "./AdminPage";
import { useAdminDraftGuard } from "./useAdminDraftGuard";
import styles from "./admin-configuration.module.css";
type ModuleRow = {
  id: string;
  name: string;
  enabled: boolean;
  kind: "media" | "feature";
};
type Impact = {
  token: string;
  disabled: string[];
  activeOperations: number;
  schedules: { id: string; name: string; task: string }[];
  profiles: { id: string; version: number }[];
  capabilities: { id: string; available: boolean; reason: string | null }[];
};
export function AdminModulesPage() {
  const { t } = useTranslation(["admin", "metadata"]);
  const { moduleId } = useParams();
  const { refresh: refreshModules } = useModules();
  const read = usePermission(PERMISSIONS.SYSTEM_SETTINGS_READ),
    write = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [saved, setSaved] = useState<ModuleRow[]>(),
    [draft, setDraft] = useState<ModuleRow[]>(),
    [caps, setCaps] = useState<CapabilityDescriptor[]>([]),
    [impact, setImpact] = useState<Impact>(),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!read) return;
    let active = true;
    void Promise.all([
      api<{ data: ModuleRow[] }>("/admin/system/modules"),
      api<{ data: CapabilityDescriptor[] }>("/ingest/capabilities"),
    ])
      .then(([rows, cap]) => {
        if (active) {
          setSaved(rows.data);
          setDraft(rows.data);
          setCaps(cap.data);
        }
      })
      .catch((e) => setMessage(e.message));
    return () => {
      active = false;
    };
  }, [read]);
  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  useAdminDraftGuard(dirty);
  if (!read)
    return <ForbiddenPage detail={t("admin:configurationPermissionDenied")} />;
  if (!draft) return <p role="status">{message || t("admin:waveA.loading")}</p>;
  const selected = moduleId ? draft.filter((m) => m.id === moduleId) : draft;
  if (moduleId && selected.length === 0) {
    return (
      <NotFoundPage
        title={t("admin:moduleNotFoundTitle", {
          defaultValue: "Module not found",
        })}
        detail={t("admin:moduleNotFoundDetail", {
          defaultValue: "No registered module matches that identifier.",
        })}
      />
    );
  }
  return (
    <AdminPage
      title={t("admin:waveA.modules")}
      description={t("admin:waveA.moduleHelp")}
    >
      <p>{t("admin:waveA.stateHelp")}</p>
      {moduleId && (
        <Link to="/admin/library/modules">{t("admin:waveA.back")}</Link>
      )}
      <ul className={styles.list}>
        {selected.map((m) => {
          const moduleCaps = caps.filter(
            (c) =>
              c.modules.includes(m.id) ||
              (m.id === "video" &&
                c.modules.some((v) => ["movies", "tv"].includes(v))) ||
              (m.id === "audiobooks" && c.modules.includes("podcasts")),
          );
          return (
            <li key={m.id}>
              <label>
                <input
                  type="checkbox"
                  checked={m.enabled}
                  disabled={!write || busy}
                  onChange={(e) => {
                    setDraft(
                      draft.map((row) =>
                        row.id === m.id
                          ? { ...row, enabled: e.target.checked }
                          : row,
                      ),
                    );
                    setImpact(undefined);
                  }}
                />
                {t(`metadata:modules.${m.id}`, { defaultValue: m.name })}
              </label>
              <p>
                {m.enabled
                  ? t("admin:waveA.enabled")
                  : t("admin:waveA.disabled")}
              </p>
              {!moduleId ? (
                <Link to={`/admin/library/modules/${m.id}`}>
                  {t("admin:waveA.details")}
                </Link>
              ) : (
                <>
                  <Link
                    to={`/admin/ingestion/pipeline?module=${m.id === "video" ? "movies" : m.id}&format=${m.id === "books" ? "epub" : m.id === "comics" ? "cbz" : m.id === "music" ? "flac" : "mp3"}`}
                  >
                    {t("admin:pipeline")}
                  </Link>
                  <ul>
                    {moduleCaps.map((c) => (
                      <li key={c.id}>
                        {c.id}:{" "}
                        {c.available
                          ? t("admin:waveA.available")
                          : (c.unavailableReason ??
                            t("admin:waveA.unavailable"))}
                      </li>
                    ))}
                  </ul>
                  {!moduleCaps.length && <p>{t("admin:waveA.planned")}</p>}
                </>
              )}
            </li>
          );
        })}
      </ul>
      <div className={styles.actions}>
        <Button
          disabled={!write || !dirty || busy}
          onClick={() => {
            setBusy(true);
            void api<{ data: Impact }>("/admin/system/modules/preview", {
              method: "POST",
              body: JSON.stringify({
                enabled: draft.filter((m) => m.enabled).map((m) => m.id),
              }),
            })
              .then((r) => setImpact(r.data))
              .catch((e) => setMessage(e.message))
              .finally(() => setBusy(false));
          }}
        >
          {t("admin:waveA.review")}
        </Button>
        <Button
          disabled={!dirty || busy}
          onClick={() => {
            setDraft(saved);
            setImpact(undefined);
            setMessage("");
          }}
        >
          {t("admin:waveA.cancel")}
        </Button>
      </div>
      {impact && (
        <section>
          <h3>{t("admin:waveA.review")}</h3>
          <p>
            {t("admin:waveA.disabled")}: {impact.disabled.join(", ") || "0"}
          </p>
          <p>
            {t("admin:waveA.active")}: {impact.activeOperations}
          </p>
          <h4>{t("admin:waveA.schedules")}</h4>
          <ul>
            {impact.schedules.map((s) => (
              <li key={s.id}>
                {s.name} / {s.task}
              </li>
            ))}
          </ul>
          <h4>{t("admin:waveA.profiles")}</h4>
          <ul>
            {impact.profiles.map((p) => (
              <li key={p.id}>
                {p.id} v{p.version}
              </li>
            ))}
          </ul>
          <Button
            disabled={!write || busy}
            onClick={() => {
              setBusy(true);
              void api<{ data: ModuleRow[] }>("/admin/system/modules", {
                method: "PATCH",
                body: JSON.stringify({
                  enabled: draft.filter((m) => m.enabled).map((m) => m.id),
                  token: impact.token,
                }),
              })
                .then((r) => {
                  setSaved(r.data);
                  setDraft(r.data);
                  setImpact(undefined);
                  setMessage(t("admin:waveA.saved"));
                  void refreshModules();
                })
                .catch((e) => setMessage(e.message))
                .finally(() => setBusy(false));
            }}
          >
            {t("admin:waveA.confirm")}
          </Button>
        </section>
      )}
      {message && <p role="status">{message}</p>}
      {!moduleId && (
        <section style={{ marginTop: "1.5rem" }}>
          <h3>
            {t("admin:deferredModulesTitle", {
              defaultValue: "Deferred & unavailable modules",
            })}
          </h3>
          <p>
            <strong>Photos</strong> —{" "}
            {t("admin:photosDeferredV2", {
              defaultValue:
                "Disabled and unavailable in V1 (planned for V2). Unfinished Photos features cannot be enabled in this release.",
            })}
          </p>
        </section>
      )}
    </AdminPage>
  );
}
