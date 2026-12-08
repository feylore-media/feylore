import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { Button } from "../../../components/primitives";
import { useAdminDraftGuard } from "./useAdminDraftGuard";
import styles from "./admin-configuration.module.css";
export function AdminInstanceControls({
  upload = false,
}: {
  upload?: boolean;
}) {
  const { t } = useTranslation("admin");
  const write = usePermission(PERMISSIONS.SYSTEM_SETTINGS_WRITE);
  const [saved, setSaved] = useState<{
      timezone?: string;
      revision?: number;
      maxUploadFiles?: number;
    }>(),
    [draft, setDraft] = useState<typeof saved>(),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const endpoint = upload ? "/ingest/upload-limits" : "/admin/system/timezone";
  useEffect(() => {
    let active = true;
    void api<{ data: NonNullable<typeof saved> }>(endpoint)
      .then((r) => {
        if (active) {
          setSaved(r.data);
          setDraft(r.data);
        }
      })
      .catch(() => setMessage(t("waveA.error")));
    return () => {
      active = false;
    };
  }, [endpoint, t]);
  const dirty = JSON.stringify(saved) !== JSON.stringify(draft);
  useAdminDraftGuard(dirty);
  if (!draft) return <p role="status">{message || t("waveA.loading")}</p>;
  return (
    <section>
      <h3>{t(upload ? "waveA.uploadLimit" : "waveA.timezone")}</h3>
      <p>{t(upload ? "waveA.uploadHelp" : "waveA.timezoneHelp")}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true);
          void api<{ data: NonNullable<typeof saved> }>(endpoint, {
            method: "PUT",
            body: JSON.stringify(
              upload
                ? { maxUploadFiles: draft.maxUploadFiles }
                : { timezone: draft.timezone, revision: draft.revision },
            ),
          })
            .then((r) => {
              setSaved(r.data);
              setDraft(r.data);
              setMessage(t("waveA.saved"));
            })
            .catch((e) => setMessage(e.message))
            .finally(() => setBusy(false));
        }}
      >
        <label className={styles.field}>
          {t(upload ? "waveA.uploadLimit" : "waveA.timezone")}
          <input
            type={upload ? "number" : "text"}
            min={upload ? 1 : undefined}
            max={upload ? 1000 : undefined}
            required
            disabled={!write || busy}
            value={upload ? draft.maxUploadFiles : draft.timezone}
            onChange={(e) =>
              setDraft({
                ...draft,
                ...(upload
                  ? { maxUploadFiles: Number(e.target.value) }
                  : { timezone: e.target.value }),
              })
            }
          />
        </label>
        <div className={styles.actions}>
          <Button type="submit" disabled={!write || !dirty || busy}>
            {t("waveA.save")}
          </Button>
          <Button
            disabled={!dirty || busy}
            onClick={() => {
              setDraft(saved);
              setMessage("");
            }}
          >
            {t("waveA.cancel")}
          </Button>
          {!upload && (
            <Link to="/admin/operations/schedules">{t("waveA.schedules")}</Link>
          )}
        </div>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  );
}
