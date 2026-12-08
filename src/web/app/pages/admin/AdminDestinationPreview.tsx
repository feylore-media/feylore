import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useEffect, useState } from "react";
import type {
  ModuleProcessingPolicy,
  ProcessingModuleId,
} from "@shared/processing-policy";
import { libraryFormatModule } from "@shared/media-formats";
import { api } from "../../api";
import { AdminMountSelect } from "./AdminMountSelector";
import styles from "./admin-configuration.module.css";

type Library = {
  id: string;
  name: string;
  contentType: string;
  intendedDomain?: string;
  enabled: boolean;
};
export function AdminDestinationPreview({
  moduleId,
  override,
}: {
  moduleId: ProcessingModuleId;
  override?: Partial<ModuleProcessingPolicy>;
}) {
  const { t } = useTranslation("admin");
  const [context] = useSearchParams();
  const [libraries, setLibraries] = useState<Library[]>([]),
    [libraryId, setLibraryId] = useState("");
  const [filename, setFilename] = useState(
      "Example." + (context.get("format") || "epub"),
    ),
    [mountId, setMountId] = useState(context.get("mount") || "");
  const [result, setResult] = useState<unknown>(null),
    [error, setError] = useState("");
  useEffect(() => {
    void api<{ data: Library[] }>("/libraries")
      .then(({ data }) => setLibraries(data))
      .catch(() => setError(t("storagePreviewLibrariesFailed")));
  }, [t]);
  useEffect(() => {
    setResult(null);
    setError("");
  }, [moduleId, override, filename, libraryId, mountId]);
  async function preview() {
    try {
      const { data } = await api<{ data: unknown }>(
        "/processing/destination-preview",
        {
          method: "POST",
          body: JSON.stringify({
            moduleId,
            libraryId,
            filename,
            mountId: mountId || undefined,
            override,
          }),
        },
      );
      setResult(data);
      setError("");
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : t("storagePreviewFailed"));
    }
  }
  return (
    <section className={styles.panel} aria-label={t("storagePreviewTitle")}>
      <h3>{t("storagePreviewTitle")}</h3>
      <p className={styles.hint}>{t("storagePreviewHint")}</p>
      <div className={styles.grid}>
        <label className={styles.field}>
          {t("storagePreviewLibrary")}
          <select
            value={libraryId}
            onChange={(event) => setLibraryId(event.target.value)}
          >
            <option value="">{t("storagePreviewChooseLibrary")}</option>
            {libraries
              .filter(
                (library) =>
                  library.enabled && libraryFormatModule(library) === moduleId,
              )
              .map((library) => (
                <option key={library.id} value={library.id}>
                  {library.name}
                </option>
              ))}
          </select>
        </label>
        <label className={styles.field}>
          {t("storagePreviewFilename")}
          <input
            value={filename}
            onChange={(event) => setFilename(event.target.value)}
          />
        </label>
        <AdminMountSelect value={mountId} onChange={setMountId} />
      </div>
      <button
        type="button"
        disabled={!libraryId || !filename}
        onClick={() => void preview()}
      >
        {t("storagePreviewAction")}
      </button>
      {error && <p role="status">{error}</p>}
      {result !== null && (
        <pre className={styles.code}>{JSON.stringify(result, null, 2)}</pre>
      )}
    </section>
  );
}
