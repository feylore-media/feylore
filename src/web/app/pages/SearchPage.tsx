import { ManageTags, ResultTags, TagBrowser } from "./ItemTags";
import { useRef, useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { useAccountApi } from "../useAccountApi";
import { Button } from "../../components/primitives";
import styles from "./pages.module.css";

interface SearchResultRow {
  type: string;
  id: string;
  title: string;
  snippet?: string;
  personalTags?: string[];
  catalogTags?: string[];
  slug?: string;
  href?: string;
}

export function SearchPage() {
  const { t } = useTranslation("search");
  const api = useAccountApi();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const [query, setQuery] = useState(q);
  const [results, setResults] = useState<SearchResultRow[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ type: string; id: string }[]>(
    [],
  );
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);

  const current = useRef(0);
  const runSearch = useCallback(
    async (term: string, cursor?: string | null, append = false) => {
      const request = ++current.current;
      setFailed(false);
      if (!term.trim()) {
        setLoading(false);
        setResults([]);
        setNextCursor(null);
        return;
      }
      setLoading(true);
      try {
        const searchParams = new URLSearchParams({ q: term.trim() });
        if (cursor) searchParams.set("cursor", cursor);
        const res = await api<{
          data: SearchResultRow[];
          page: { nextCursor: string | null };
        }>(`/search?${searchParams.toString()}`);
        if (request !== current.current) return;
        setResults((prev) => (append ? [...prev, ...res.data] : res.data));
        setNextCursor(res.page.nextCursor);
      } catch {
        if (current.current !== request) return;
        setFailed(true);
        if (!append) {
          setResults([]);
          setNextCursor(null);
        }
      } finally {
        if (current.current === request) setLoading(false);
      }
    },
    [api],
  );

  useEffect(() => {
    setSelection([]);
    setQuery(q);
    void runSearch(q);
  }, [q, runSearch]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = query.trim();
    if (trimmed === q) {
      void runSearch(q);
      return;
    }
    setParams(trimmed ? { q: trimmed } : {});
  }

  return (
    <div>
      <h1>{t("title")}</h1>
      <form className={styles.searchForm} onSubmit={submit}>
        <input
          className={styles.searchInputWide}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("placeholder")}
          aria-label={t("title")}
        />
        <Button type="submit" variant="primary" disabled={loading}>
          {t("title")}
        </Button>
      </form>

      <ManageTags
        items={selection}
        revision={revision}
        clear={() => setSelection([])}
        done={() => {
          setSelection([]);
          setRevision((n) => n + 1);
          void runSearch(q);
        }}
      />
      <TagBrowser
        query={q}
        revision={revision}
        choose={(value) => setParams(value ? { q: value } : {})}
      />
      {!q.trim() && <p className={styles.lead}>{t("emptyQuery")}</p>}

      {failed && <p role="alert">{t("loadError")}</p>}
      {q.trim() && !failed && !loading && results.length === 0 && (
        <p className={styles.lead}>{t("noResults", { query: q })}</p>
      )}

      {results.length > 0 && (
        <ul className={styles.list}>
          {results.map((row) => (
            <li key={`${row.type}-${row.id}`} className={styles.listItem}>
              {row.personalTags && (
                <input
                  type="checkbox"
                  aria-label={t("selectItem", { title: row.title })}
                  checked={selection.some(
                    (s) => s.id === row.id && s.type === row.type,
                  )}
                  disabled={
                    loading ||
                    (selection.length >= 100 &&
                      !selection.some(
                        (s) => s.id === row.id && s.type === row.type,
                      ))
                  }
                  onChange={(e) =>
                    setSelection(
                      e.target.checked
                        ? [...selection, { id: row.id, type: row.type }]
                        : selection.filter(
                            (s) => s.id !== row.id || s.type !== row.type,
                          ),
                    )
                  }
                />
              )}
              <span className={styles.searchType}>
                {t(`type_${row.type}`, { defaultValue: row.type })}
              </span>
              {" — "}
              {row.href ? <Link to={row.href}>{row.title}</Link> : row.title}
              {row.snippet && (
                <p className={styles.searchSnippet}>{row.snippet}</p>
              )}
              <ResultTags
                row={row}
                onSave={(personalTags) => {
                  setRevision((value) => value + 1);
                  setResults((prev) =>
                    prev.map((item) =>
                      item.type === row.type && item.id === row.id
                        ? { ...item, personalTags }
                        : item,
                    ),
                  );
                  if (/^(#|tag:)/i.test(q)) void runSearch(q);
                }}
              />
            </li>
          ))}
        </ul>
      )}

      {nextCursor && (
        <Button
          type="button"
          disabled={loading}
          onClick={() => void runSearch(q, nextCursor, true)}
        >
          {t("loadMore")}
        </Button>
      )}
    </div>
  );
}
