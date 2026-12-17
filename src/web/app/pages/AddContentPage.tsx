import { useTranslation } from "react-i18next";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../auth-context";
import { IndexedImport } from "../../components/ingest/IndexedImport";

export function AddContentPage() {
  const { t } = useTranslation("ingest");
  const canWrite = usePermission(PERMISSIONS.INGEST_WRITE);
  const canRead = usePermission(PERMISSIONS.INGEST_READ);
  const canReadStorage = usePermission(PERMISSIONS.STORAGE_READ);
  const canImport = canWrite && canRead && canReadStorage;
  if (!canImport) return null;
  return (
    <main>
      <h1>{t("indexedTitle")}</h1>
      <IndexedImport />
    </main>
  );
}
