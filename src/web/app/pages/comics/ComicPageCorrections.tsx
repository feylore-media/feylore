import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import type { ComicPageEdit, ComicLayout } from "@shared/comics";
import {
  Button,
  Checkbox,
  Input,
  Select,
} from "../../../components/primitives";
import { FormField, FormSection } from "../../../components/ui";
import styles from "./comics.module.css";

interface PageManifest {
  pageCount: number;
  sourceCount: number;
  layout: ComicLayout | null;
  revisionMismatch: boolean;
  contentRevision: string;
  manualCoverPageIndex: number | null;
  pages: Array<{ pageIndex: number; href: string; excluded: boolean }>;
}

export function ComicPageCorrections({
  comicId,
  representationId,
  canEdit,
}: {
  comicId: string;
  representationId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation("comics");
  const client = useQueryClient();
  const [excluded, setExcluded] = useState<number[]>([]);
  const [coverIndex, setCoverIndex] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [order, setOrder] = useState<number[]>([]);
  const [edits, setEdits] = useState<ComicPageEdit[]>([]);
  const [index, setIndex] = useState(0);
  const edit = edits.find((e) => e.index === index) ?? { index };
  function change(update: Partial<ComicPageEdit>) {
    setEdits((current) => [
      ...current.filter((e) => e.index !== index),
      { ...edit, ...update },
    ]);
  }
  const query = useQuery({
    queryKey: ["account", "comics", "page-manifest", comicId, representationId],
    queryFn: ({ signal }) =>
      api<{ data: PageManifest }>(
        `/comics/${encodeURIComponent(comicId)}/representations/${encodeURIComponent(representationId)}/pages`,
        { signal },
      ),
  });
  useEffect(() => {
    if (!query.data?.data) return;
    const data = query.data.data;
    setOrder(
      data.layout?.order ??
        Array.from({ length: data.sourceCount }, (_, i) => i),
    );
    setEdits(data.layout?.edits ?? []);
    setExcluded(
      data.pages
        .filter((p) => p.excluded && p.pageIndex < data.sourceCount)
        .map((p) => p.pageIndex),
    );
    setCoverIndex(
      query.data.data.manualCoverPageIndex == null
        ? ""
        : String(query.data.data.manualCoverPageIndex + 1),
    );
  }, [query.data]);

  async function save() {
    const cover = coverIndex.trim() ? Number(coverIndex) - 1 : null;
    if (
      cover != null &&
      (!Number.isInteger(cover) ||
        cover < 0 ||
        cover >= (query.data?.data.sourceCount ?? 0))
    ) {
      setMessage(t("invalidCoverPage"));
      return;
    }
    try {
      await api(
        `/comics/${encodeURIComponent(comicId)}/representations/${encodeURIComponent(representationId)}/page-corrections`,
        {
          method: "PUT",
          body: JSON.stringify({
            order,
            edits,
            contentRevision: query.data?.data.contentRevision,
            excludedPageIndices: excluded,
            manualCoverPageIndex: cover,
          }),
        },
      );
      setMessage(t("pageCorrectionsSaved"));
      await query.refetch();
      await client.invalidateQueries({ queryKey: ["account", "comics"] });
    } catch {
      setMessage(t("pageCorrectionsError"));
    }
  }

  if (query.isPending) return <p role="status">{t("loadingPages")}</p>;
  if (query.isError || !query.data)
    return <p role="alert">{t("pageCorrectionsError")}</p>;
  return (
    <FormSection
      title={t("pageCorrections")}
      description={t("pageCorrectionsHint", {
        count: query.data.data.sourceCount,
      })}
    >
      <FormField
        htmlFor={representationId + "-coverPageNumber"}
        label={t("coverPageNumber")}
      >
        <Input
          id={representationId + "-coverPageNumber"}
          type="number"
          min={1}
          max={query.data.data.sourceCount}
          value={coverIndex}
          disabled={!canEdit}
          onChange={(event) => setCoverIndex(event.currentTarget.value)}
        />
      </FormField>
      {coverIndex &&
        Number(coverIndex) > 0 &&
        Number(coverIndex) <= query.data.data.sourceCount && (
          <img
            className={styles.coverPreview}
            alt={t("coverPreview")}
            src={`/api/v1/comics/${encodeURIComponent(comicId)}/representations/${encodeURIComponent(representationId)}/pages/${Number(coverIndex) - 1}`}
            loading="lazy"
          />
        )}
      {query.data.data.revisionMismatch && (
        <p role="alert">{t("revisionChanged")}</p>
      )}
      <div className={styles.archiveActions}>
        <FormField
          htmlFor={representationId + "-sourcePage"}
          label={t("sourcePage")}
        >
          <Input
            id={representationId + "-sourcePage"}
            type="number"
            min={1}
            max={order.length}
            value={index + 1}
            onChange={(e) =>
              setIndex(
                Math.min(
                  order.length - 1,
                  Math.max(0, Number(e.target.value) - 1),
                ),
              )
            }
          />
        </FormField>
        <Button
          variant="subtle"
          isDisabled={index === 0}
          onPress={() => setIndex(index - 1)}
        >
          {t("previousPage")}
        </Button>
        <Button
          variant="subtle"
          isDisabled={index >= order.length - 1}
          onPress={() => setIndex(index + 1)}
        >
          {t("nextPage")}
        </Button>
      </div>
      <img
        className={styles.coverPreview}
        src={`/api/v1/comics/${comicId}/representations/${representationId}/pages/${index}`}
        alt={t("sourcePage")}
      />
      <div className={styles.archiveActions}>
        <FormField
          htmlFor={representationId + "-readingOrder"}
          label={t("readingOrder")}
        >
          <Input
            id={representationId + "-readingOrder"}
            type="number"
            disabled={!canEdit}
            min={1}
            max={order.length}
            value={order.indexOf(index) + 1}
            onChange={(e) => {
              const position = Number(e.target.value);
              if (
                !Number.isInteger(position) ||
                position < 1 ||
                position > order.length
              )
                return;
              const next = order.filter((i) => i !== index);
              next.splice(position - 1, 0, index);
              setOrder(next);
            }}
          />
        </FormField>
        <FormField
          htmlFor={representationId + "-rotation"}
          label={t("rotation")}
        >
          <Select
            id={representationId + "-rotation"}
            disabled={!canEdit}
            value={String(edit.rotation ?? 0)}
            onChange={(e) =>
              change({
                rotation: Number(e.target.value) as ComicPageEdit["rotation"],
              })
            }
          >
            {[0, 90, 180, 270].map((n) => (
              <option key={n} value={n}>
                {n}&deg;
              </option>
            ))}
          </Select>
        </FormField>
        <FormField
          htmlFor={representationId + "-splitPage"}
          label={t("splitPage")}
        >
          <Select
            id={representationId + "-splitPage"}
            disabled={!canEdit}
            value={edit.split ?? ""}
            onChange={(e) =>
              change({
                split: (e.target.value || undefined) as ComicPageEdit["split"],
              })
            }
          >
            <option value="">{t("wholePage")}</option>
            <option value="ltr">{t("leftFirst")}</option>
            <option value="rtl">{t("rightFirst")}</option>
          </Select>
        </FormField>
        {(["left", "top", "right", "bottom"] as const).map((side) => (
          <FormField
            htmlFor={representationId + side}
            key={side}
            label={t("cropEdge." + side)}
          >
            <Input
              id={representationId + side}
              type="number"
              disabled={!canEdit}
              min={0}
              max={45}
              value={edit.crop?.[side] ?? 0}
              onChange={(e) =>
                change({
                  crop: {
                    ...(edit.crop ?? { left: 0, top: 0, right: 0, bottom: 0 }),
                    [side]: Number(e.target.value),
                  },
                })
              }
            />
          </FormField>
        ))}
      </div>
      <Checkbox
        isSelected={!!edit.solo}
        isDisabled={!canEdit}
        onChange={(solo) => change({ solo })}
      >
        {t("soloPage")}
      </Checkbox>
      <Checkbox
        isSelected={excluded.includes(index)}
        isDisabled={!canEdit}
        onChange={(checked) =>
          setExcluded((current) =>
            checked ? [...current, index] : current.filter((i) => i !== index),
          )
        }
      >
        {t("excludePage", { page: index + 1 })}
      </Checkbox>
      {canEdit && (
        <Button
          variant="subtle"
          onPress={() => {
            setEdits(edits.filter((e) => e.index !== index));
            setExcluded(excluded.filter((i) => i !== index));
          }}
        >
          {t("resetPage")}
        </Button>
      )}
      {canEdit ? (
        <Button onPress={() => void save()}>{t("savePageCorrections")}</Button>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </FormSection>
  );
}
