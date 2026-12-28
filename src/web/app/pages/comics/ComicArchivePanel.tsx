import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ComicArchiveAction } from "@shared/comics";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { ComicPageCorrections } from "./ComicPageCorrections";
import styles from "./comics.module.css";

type Preview = {
  preview: string;
  xml: string;
  original?: string;
  actions: ComicArchiveAction[];
  backupCount: number;
  interrupted: boolean;
  converted: boolean;
};
export function ComicArchivePanel({
  comicId,
  representationId,
  canEdit,
  format,
}: {
  comicId: string;
  representationId: string;
  canEdit: boolean;
  format: string;
}) {
  const { t } = useTranslation("comics");
  const [open, setOpen] = useState(false);
  return (
    <details
      className={styles.archive}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>{t("archiveMenu", { format: format.toUpperCase() })}</summary>
      {open && (
        <>
          <Operations comicId={comicId} rep={representationId} />
          <ComicPageCorrections
            comicId={comicId}
            representationId={representationId}
            canEdit={canEdit}
          />
        </>
      )}
    </details>
  );
}
function Operations({ comicId, rep }: { comicId: string; rep: string }) {
  const { t } = useTranslation("comics"),
    client = useQueryClient();
  const [pending, setPending] = useState(false),
    [failed, setFailed] = useState(false);
  const base = "/comics/" + comicId + "/representations/" + rep + "/archive";
  const key = ["account", "comics", "archive", comicId, rep];
  const preview = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      (await api<{ data: Preview }>(base, { signal })).data,
    retry: false,
  });
  const status = useQuery({
    queryKey: [...key, "status"],
    queryFn: async ({ signal }) =>
      (
        await api<{ data: { status: string | null } }>(base + "/status", {
          signal,
        })
      ).data.status,
    refetchInterval: (q) =>
      ["queued", "running"].includes(q.state.data ?? "") ? 2000 : false,
  });
  useEffect(() => {
    if (
      status.data === "completed" ||
      status.data === "failed" ||
      status.data === "cancelled"
    )
      void client.invalidateQueries({ queryKey: ["account", "comics"] });
  }, [client, status.data]);
  const data = preview.data;
  if (!data)
    return (
      <p role="status">
        {t(preview.isError ? "archiveUnavailable" : "loadingPages")}
      </p>
    );
  async function run(archiveAction: ComicArchiveAction) {
    setPending(true);
    setFailed(false);
    try {
      await api(base, {
        method: "POST",
        body: JSON.stringify({ archiveAction, preview: data!.preview }),
      });
      await status.refetch();
    } catch {
      setFailed(true);
      await preview.refetch();
    } finally {
      setPending(false);
    }
  }
  const busy = pending || status.data === "queued" || status.data === "running";
  return (
    <>
      <p>{t("archiveHint")}</p>
      <a href={"/api/v1" + base + "/comicinfo.xml"} download="ComicInfo.xml">
        {t("exportComicInfo")}
      </a>
      <details>
        <summary>{t("archivePreview")}</summary>
        {data.original && (
          <>
            <h4>{t("embedded")}</h4>
            <pre>{data.original}</pre>
          </>
        )}
        <h4>{t("proposed")}</h4>
        <pre>{data.xml}</pre>
      </details>
      {data.backupCount > 0 && (
        <p>{t("archiveBackups", { count: data.backupCount })}</p>
      )}
      {data.converted && <p>{t("archiveConverted")}</p>}
      {data.interrupted && !busy && (
        <p role="alert">{t("archiveInterrupted")}</p>
      )}
      {status.data && <p role="status">{t("archiveStatus." + status.data)}</p>}
      {failed && <p role="alert">{t("archiveFailed")}</p>}
      <div className={styles.archiveActions}>
        {data.actions.map((a) => (
          <Button key={a} isDisabled={busy} onPress={() => void run(a)}>
            {t("archiveAction." + a)}
          </Button>
        ))}
      </div>
    </>
  );
}
