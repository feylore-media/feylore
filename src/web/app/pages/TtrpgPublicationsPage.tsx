import { CampaignLinks } from "../components/clubs/CampaignLibrary";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { TtrpgPublication } from "@shared/ttrpg";
import { api } from "../api";
import { useLibraryLayoutPreference } from "../../hooks/useLibraryViewDefaults";
import { BookCover } from "../../components/books/BookCover";
import {
  Button,
  Input,
  SearchField,
  Select,
} from "../../components/primitives";
import {
  LibraryLayoutControl,
  LibrarySearch,
  LibraryToolbar,
} from "../../components/ui/LibraryToolbar";
import { VirtualizedGrid } from "../../components/ui/VirtualizedGrid";
import { VirtualizedList } from "../../components/ui/VirtualizedList";
import styles from "../../components/books/books.module.css";

export function TtrpgPublicationsPage() {
  const { t } = useTranslation("ttrpg");
  const [items, setItems] = useState<TtrpgPublication[]>([]);
  const [filters, setFilters] = useState({
    q: "",
    system: "",
    publisher: "",
    edition: "",
    resourceType: "",
  });
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string>();
  const [next, setNext] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [layout, setLayout] = useLibraryLayoutPreference("grid");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    const params = new URLSearchParams(query);
    if (cursor) params.set("cursor", cursor);
    void api<{ data: { items: TtrpgPublication[]; nextCursor?: string } }>(
      `/ttrpg/publications?${params}`,
      { signal: controller.signal },
    )
      .then((r) => {
        if (controller.signal.aborted) return;
        setItems((old) => (cursor ? [...old, ...r.data.items] : r.data.items));
        setNext(r.data.nextCursor);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [query, cursor]);

  function applyFilters() {
    setCursor(undefined);
    setQuery(
      new URLSearchParams(
        Object.entries(filters)
          .map(([key, value]) => [key, value.trim()])
          .filter(([, value]) => value),
      ).toString(),
    );
  }

  const resourceTypes = [...new Set(items.map((item) => item.resourceType))];

  return (
    <section>
      <h1 className={styles.pageTitle}>{t("title")}</h1>
      <CampaignLinks />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          applyFilters();
        }}
      >
        <LibraryToolbar>
          <LibrarySearch>
            <SearchField
              value={filters.q}
              onChange={(q) => setFilters({ ...filters, q })}
              label={t("search")}
              clearLabel={t("clearSearch")}
            />
          </LibrarySearch>
          {(["system", "publisher", "edition"] as const).map((field) => (
            <Input
              key={field}
              maxLength={200}
              value={filters[field]}
              placeholder={t(field)}
              aria-label={t(field)}
              onChange={(event) =>
                setFilters({ ...filters, [field]: event.target.value })
              }
            />
          ))}
          <Select
            value={filters.resourceType}
            onChange={(event) =>
              setFilters({ ...filters, resourceType: event.target.value })
            }
            aria-label={t("resourceType")}
          >
            <option value="">{t("all")}</option>
            {[
              "core-rulebook",
              "adventure",
              "supplement",
              "setting",
              "bestiary",
              "map",
              "handout",
              "publication",
            ].map((value) => (
              <option key={value} value={value}>
                {t(`types.${value}`)}
              </option>
            ))}
          </Select>
          <Button type="submit">{t("apply")}</Button>
          <LibraryLayoutControl
            value={layout}
            onChange={setLayout}
            gridLabel={t("gridView")}
            listLabel={t("listView")}
          />
        </LibraryToolbar>
      </form>
      {error ? <p role="alert">{t("error")}</p> : null}
      {loading ? <p role="status">{t("loading")}</p> : null}
      {!loading && !error && !items.length ? <p>{t("empty")}</p> : null}
      {resourceTypes.map((type) => {
        const groupItems = items.filter((item) => item.resourceType === type);
        const label = t(`types.${type}`);
        return (
          <section key={type}>
            <h2>{label}</h2>
            {layout === "grid" ? (
              <VirtualizedGrid
                items={groupItems}
                label={label}
                getItemKey={(item) => item.bookId}
                resetKey={`${query}:${type}`}
                renderItem={(item) => (
                  <article className={styles.card}>
                    <Link to={item.href} className={styles.cardBodyLink}>
                      <BookCover
                        title={item.title}
                        coverFileId={item.coverFileId}
                      />
                      <span className={styles.cardTitle}>{item.title}</span>
                    </Link>
                    <span className={styles.cardMeta}>
                      {[
                        item.metadata.edition,
                        item.metadata.system,
                        item.metadata.publisher,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </article>
                )}
              />
            ) : (
              <VirtualizedList
                items={groupItems}
                label={label}
                resetKey={`${query}:${type}`}
                estimateSize={84}
                renderItem={(item, _index, row) => (
                  <li
                    key={item.bookId}
                    ref={row.measureRef}
                    data-index={row.index}
                    data-virtual-index={row.index}
                    style={row.style}
                  >
                    <Link to={item.href} className={styles.listRow}>
                      <BookCover
                        title={item.title}
                        coverFileId={item.coverFileId}
                        size="small"
                      />
                      <span className={styles.listRowBody}>
                        <span className={styles.cardTitle}>{item.title}</span>
                        <span className={styles.cardMeta}>
                          {[
                            label,
                            item.metadata.edition,
                            item.metadata.system,
                            item.metadata.publisher,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                    </Link>
                  </li>
                )}
              />
            )}
          </section>
        );
      })}
      {next ? (
        <Button disabled={loading} onClick={() => setCursor(next)}>
          {t("more")}
        </Button>
      ) : null}
    </section>
  );
}
