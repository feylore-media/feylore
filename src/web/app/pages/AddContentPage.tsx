import { IndexedImport } from "../../components/ingest/IndexedImport";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../api";
import { usePermission } from "../auth-context";
import { UploadPanel } from "../../components/ingest/UploadPanel";
import { PhysicalRegistrationDialog } from "../../components/books/PhysicalRegistrationDialog";
import styles from "../../components/ingest/ingest.module.css";

interface IngestRoot {
  id: string;
  name: string;
  storageLocationId: string;
}

interface StorageLocation {
  id: string;
  name: string;
}

export function AddContentPage() {
  const { t } = useTranslation("ingest");
  const canConfigureIngest = usePermission(PERMISSIONS.INGEST_READ);
  const canUpload = usePermission(PERMISSIONS.INGEST_WRITE);
  const canBrowse = usePermission(PERMISSIONS.STORAGE_READ);
  const canPhysical = usePermission(PERMISSIONS.MEDIA_PHYSICAL_MANAGE);
  const canReadBooks = usePermission(PERMISSIONS.BOOKS_READ);
  const [physicalEnabled, setPhysicalEnabled] = useState(false);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [roots, setRoots] = useState<IngestRoot[]>([]);
  const [locations, setLocations] = useState<StorageLocation[]>([]);

  useEffect(() => {
    let active = true;
    void api<{ data: { physicalMediaManagementEnabled: boolean } }>(
      "/settings/library",
    )
      .then((r) => {
        if (active) setPhysicalEnabled(r.data.physicalMediaManagementEnabled);
      })
      .catch(() => {
        if (active) setPhysicalEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!canConfigureIngest) return;
    void Promise.all([
      api<{ data: IngestRoot[] }>("/ingest/roots"),
      api<{ data: StorageLocation[] }>("/storage/locations"),
    ])
      .then(([rootsRes, locRes]) => {
        setRoots(rootsRes.data);
        setLocations(locRes.data);
      })
      .catch(() => {
        setRoots([]);
        setLocations([]);
      });
  }, [canConfigureIngest]);

  return (
    <div>
      <h1>{t("addContentTitle")}</h1>

      {canConfigureIngest && (
        <section className={styles.addSection}>
          <p className={styles.recommended}>{t("recommended")}</p>
          <h2 className={styles.addSectionTitle}>{t("ingestFilesTitle")}</h2>
          <p className={styles.hint}>{t("ingestFilesDescription")}</p>
          {roots.length === 0 ? (
            <p className={styles.hint}>
              {t("noIngestRoots")}
              {canConfigureIngest ? (
                <>
                  {" "}
                  <Link to="/admin/library/storage">
                    {t("configureIngest")}
                  </Link>
                </>
              ) : null}
            </p>
          ) : (
            <ul className={styles.settingsList}>
              {roots.map((root) => {
                const loc = locations.find(
                  (l) => l.id === root.storageLocationId,
                );
                return (
                  <li key={root.id} className={styles.settingsRow}>
                    <p className={styles.settingsRowTitle}>{root.name}</p>
                    <p className={styles.settingsRowMeta}>
                      {loc?.name ?? root.storageLocationId}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {canUpload && canBrowse && canConfigureIngest && <IndexedImport />}

      {canUpload && (
        <section className={styles.addSection}>
          <h2 className={styles.addSectionTitle}>{t("uploadFilesTitle")}</h2>
          <UploadPanel />
        </section>
      )}

      {canPhysical && canReadBooks && physicalEnabled && (
        <section className={styles.addSection}>
          <PhysicalRegistrationDialog
            open={registerOpen}
            onOpenChange={setRegisterOpen}
          />
        </section>
      )}

      {canConfigureIngest && (
        <section className={styles.addSection}>
          <h2 className={styles.addSectionTitle}>{t("manageTitle")}</h2>
          <p className={styles.hint}>
            <Link to="/admin/library/storage">{t("storageSettings")}</Link>
          </p>
        </section>
      )}
    </div>
  );
}
