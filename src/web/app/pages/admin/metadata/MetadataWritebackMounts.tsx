import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { api } from "../../../api";
import { usePermission } from "../../../auth-context";
import { PERMISSIONS } from "@shared/permissions";
import styles from "../admin-configuration.module.css";
type Mount = {
  id: string;
  name: string;
  kind: string;
  externalManager: string | null;
  operations: { write: boolean; hardlink: boolean };
  health: { writable: boolean };
};
export function MetadataWritebackMounts() {
  const { t } = useTranslation("metadata");
  const canRead = usePermission(PERMISSIONS.STORAGE_READ);
  const [mounts, setMounts] = useState<Mount[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (canRead)
      void api<{ data: Mount[] }>("/storage/locations?limit=32")
        .then(({ data }) => setMounts(data))
        .catch((e: Error) => setError(e.message));
  }, [canRead]);
  if (!canRead) return null;
  return (
    <details>
      <summary>{t("waveB.mounts")}</summary>
      {error && <p role="alert">{error}</p>}
      <ul className={styles.list}>
        {mounts.map((mount) => (
          <li key={mount.id}>
            <Link to={`/admin/library/storage/${mount.id}`}>{mount.name}</Link>{" "}
            · {mount.kind} · {mount.externalManager ?? "—"}
            <p>
              {t("waveB.mountCapabilities", {
                writable: String(mount.health?.writable ?? false),
                metadata: String(mount.operations.write),
                hardlink: String(mount.operations.hardlink),
              })}
            </p>
          </li>
        ))}
      </ul>
      <p>{t("waveB.mountLimits")}</p>
    </details>
  );
}
