import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import { Button, Checkbox, Input } from "../../../components/primitives";
import { FormField, FormSection } from "../../../components/ui";
import styles from "./comics.module.css";

interface PageManifest {
  pageCount: number;
  manualCoverPageIndex: number | null;
  pages: Array<{ pageIndex: number; href: string; excluded: boolean }>;
}

export function ComicPageCorrections({ comicId, representationId, canEdit }: { comicId: string; representationId: string; canEdit: boolean }) {
  const { t } = useTranslation("comics");
  const client=useQueryClient();
  const [excluded, setExcluded] = useState<number[]>([]);
  const [coverIndex, setCoverIndex] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(200);
  const query = useQuery({
    queryKey: ["account", "comics", "page-manifest", comicId, representationId],
    queryFn: ({ signal }) => api<{ data: PageManifest }>(`/comics/${encodeURIComponent(comicId)}/representations/${encodeURIComponent(representationId)}/pages`, { signal }),
  });
  useEffect(() => {
    if (!query.data?.data) return;
    setExcluded(query.data.data.pages.filter((page) => page.excluded).map((page) => page.pageIndex));
    setCoverIndex(query.data.data.manualCoverPageIndex == null ? "" : String(query.data.data.manualCoverPageIndex + 1));
  }, [query.data]);

  async function save() {
    const cover = coverIndex.trim() ? Number(coverIndex) - 1 : null;
    if (cover != null && (!Number.isInteger(cover) || cover < 0 || cover >= (query.data?.data.pageCount ?? 0))) {
      setMessage(t("invalidCoverPage"));
      return;
    }
    try {
      await api(`/comics/${encodeURIComponent(comicId)}/representations/${encodeURIComponent(representationId)}/page-corrections`, {
        method: "PUT",
        body: JSON.stringify({ excludedPageIndices: excluded, manualCoverPageIndex: cover }),
      });
      setMessage(t("pageCorrectionsSaved"));
      await query.refetch();
      await client.invalidateQueries({queryKey:["account","comics"]});
    } catch {
      setMessage(t("pageCorrectionsError"));
    }
  }

  if (query.isPending) return <p role="status">{t("loadingPages")}</p>;
  if (query.isError || !query.data) return <p role="alert">{t("pageCorrectionsError")}</p>;
  return (
    <FormSection title={t("pageCorrections")} description={t("pageCorrectionsHint", { count: query.data.data.pageCount })}>
      <FormField label={t("coverPageNumber")}>
        <Input type="number" min={1} max={query.data.data.pageCount} value={coverIndex} disabled={!canEdit} onChange={(event) => setCoverIndex(event.currentTarget.value)} />
      </FormField>
      {coverIndex && Number(coverIndex)>0 && Number(coverIndex)<=query.data.data.pageCount && <img className={styles.coverPreview} alt={t("coverPreview")} src={`/api/v1/comics/${encodeURIComponent(comicId)}/representations/${encodeURIComponent(representationId)}/pages/${Number(coverIndex)-1}` } loading="lazy" />}
      <div className={styles.pageCorrectionList}>
        {query.data.data.pages.slice(0, visibleLimit).map((page) => (
          <Checkbox key={page.pageIndex} isSelected={excluded.includes(page.pageIndex)} isDisabled={!canEdit} onChange={(checked) => setExcluded((current) => checked ? [...current, page.pageIndex].sort((a, b) => a - b) : current.filter((index) => index !== page.pageIndex))}>
            {t("excludePage", { page: page.pageIndex + 1 })}
          </Checkbox>
        ))}
      </div>
      {query.data.data.pages.length > visibleLimit ? <Button variant="subtle" onPress={() => setVisibleLimit((limit) => limit + 200)}>{t("showMorePages")}</Button> : null}
      {canEdit ? <Button onPress={() => void save()}>{t("savePageCorrections")}</Button> : null}
      {message ? <p role="status">{message}</p> : null}
    </FormSection>
  );
}
