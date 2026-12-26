import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { ComicDetail } from "@shared/comics";
import type { ReadingLocator } from "@shared/books";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import { ErrorState, LoadingState } from "../../../components/states";
import { PdfJsAdapter } from "../../../reader/adapter/PdfJsAdapter";
import { ImagePublicationAdapter } from "../../../reader/adapter/ImagePublicationAdapter";
import type { ReaderAdapter } from "../../../reader/adapter/types";
import readerStyles from "../../../reader/reader.module.css";
import styles from "./comics.module.css";

export function ComicReaderPage() {
  const { ref = "" } = useParams();
  const { t } = useTranslation("comics");
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const containerRef = useRef<HTMLDivElement>(null);
  const adapterRef = useRef<ReaderAdapter | null>(null);
  const progressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingLocator = useRef<ReadingLocator | null>(null);
  const [locator, setLocator] = useState<ReadingLocator | null>(null);
  const [readerError, setReaderError] = useState(false);
  const query = useQuery({
    queryKey: ["account", "comics", "detail", ref],
    queryFn: ({ signal }) => api<{ data: ComicDetail }>(`/comics/${encodeURIComponent(ref)}`, { signal }),
    enabled: !!ref,
  });
  const selected = useMemo(() => {
    const representations = query.data?.data.representations ?? [];
    const wanted = searchParams.get("representation");
    return representations.find((rep) => rep.id === wanted && rep.fileCount > 0 && rep.status === "active") ??
      representations.find((rep) => rep.fileCount > 0 && rep.status === "active" && ["cbz", "cbr", "cb7", "pdf"].includes(rep.format.toLowerCase()));
  }, [query.data, searchParams]);

  useEffect(() => {
    const container = containerRef.current;
    const comic = query.data?.data;
    if (!container || !comic || !selected) return;
    const format = selected.format.toLowerCase();
    const isPdf = format === "pdf";
    if (!isPdf && !["cbz", "cbr", "cb7"].includes(format)) return;
    const root = `/api/v1/comics/${encodeURIComponent(comic.id)}/representations/${encodeURIComponent(selected.id)}`;
    const adapter: ReaderAdapter = isPdf ? new PdfJsAdapter(container) : new ImagePublicationAdapter(container);
    adapterRef.current = adapter;
    adapter.onLocatorChange((next) => {
      setLocator(next);
      pendingLocator.current = next;
      if (progressTimer.current) clearTimeout(progressTimer.current);
      progressTimer.current = setTimeout(() => {
        void api(`/representations/${encodeURIComponent(selected.id)}/reading-progress`, {
          method: "PUT",
          body: JSON.stringify({ locator: next, clientId: `feylore-comic-reader-${selected.id}` }),
        }).catch(() => undefined).finally(() => {
          if (pendingLocator.current === next) pendingLocator.current = null;
        });
      }, 700);
    });
    setReaderError(false);
    const openUrl = isPdf ? `${root}/content` : `${root}/pages`;
    void api<{ data: { locator: ReadingLocator } | null }>(`/representations/${encodeURIComponent(selected.id)}/reading-progress`)
      .catch(() => ({ data: null }))
      .then(({ data }) => adapter.open(openUrl, data?.locator))
      .then(() => setLocator(adapter.getLocator()))
      .catch(() => setReaderError(true));
    return () => {
      if (progressTimer.current) {
        clearTimeout(progressTimer.current);
        const pending = pendingLocator.current;
        if (pending) {
          void api(`/representations/${encodeURIComponent(selected.id)}/reading-progress`, {
            method: "PUT",
            body: JSON.stringify({ locator: pending, clientId: `feylore-comic-reader-${selected.id}` }),
          }).catch(() => undefined);
        }
      }
      adapter.destroy();
      if (adapterRef.current === adapter) adapterRef.current = null;
    };
  }, [query.data, selected]);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowRight") void adapterRef.current?.goNext();
      if (event.key === "ArrowLeft") void adapterRef.current?.goPrevious();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);

  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />;
  if (!selected) return <ErrorState message={t("noReadableRepresentation")} />;

  const count = selected.pageCount;
  const page = locator?.pageIndex == null ? null : locator.pageIndex + 1;
  return (
    <main className={readerStyles.readerShell} data-reader-layout="fixed">
      <header className={readerStyles.readerToolbar}>
        <Button variant="subtle" onPress={() => navigate(`/comics/${query.data.data.slug}`)}>{t("closeReader")}</Button>
        <div className={readerStyles.readerIdentity}>
          <strong className={readerStyles.readerChapter}>{query.data.data.title}</strong>
          <span className={readerStyles.readerChapter}>{selected.format.toUpperCase()}</span>
        </div>
        <span className={readerStyles.readerProgress} aria-live="polite">
          {page != null ? t("pagePosition", { page, total: count ?? "—" }) : t("openingReader")}
        </span>
        <div className={readerStyles.readerControls}>
          <Button variant="subtle" aria-label={t("previousPage")} isDisabled={page === 1} onPress={() => void adapterRef.current?.goPrevious()}>‹</Button>
          <Button variant="subtle" aria-label={t("nextPage")} isDisabled={page != null && count != null && page >= count} onPress={() => void adapterRef.current?.goNext()}>›</Button>
        </div>
      </header>
      <div ref={containerRef} className={readerStyles.readerViewport} aria-label={t("readerViewport")} />
      {readerError ? <div className={styles.readerError}><ErrorState message={t("readerError")} /></div> : null}
    </main>
  );
}
