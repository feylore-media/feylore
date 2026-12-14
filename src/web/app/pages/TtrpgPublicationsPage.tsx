import { CampaignLinks } from "../components/clubs/CampaignLibrary";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { TtrpgPublication } from "@shared/ttrpg";
import { api } from "../api";
import { BookCover } from "../../components/books/BookCover";
import { BookGrid } from "../../components/books/BookGrid";
import { Button } from "../../components/primitives";
import styles from "../../components/books/books.module.css";

export function TtrpgPublicationsPage() {
  const { t } = useTranslation("ttrpg");
  const [items, setItems] = useState<TtrpgPublication[]>([]),
    [filters, setFilters] = useState({
      q: "",
      system: "",
      publisher: "",
      edition: "",
      resourceType: "",
    }),
    [query, setQuery] = useState(""),
    [cursor, setCursor] = useState<string>(),
    [next, setNext] = useState<string>(),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(false);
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
  return (
    <section>
      <h1 className={styles.pageTitle}>{t("title")}</h1>
      <CampaignLinks />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setCursor(undefined);
          setQuery(
            new URLSearchParams(
              Object.entries(filters)
                .map(([k, v]) => [k, v.trim()])
                .filter(([, v]) => v),
            ).toString(),
          );
        }}
      >
        <label>
          {t("search")}
          <input
            type="search"
            value={filters.q}
            onChange={(e) => setFilters({ ...filters, q: e.target.value })}
          />
        </label>
        {(["system", "publisher", "edition"] as const).map((field) => (
          <label key={field}>
            {t(field)}
            <input
              maxLength={200}
              value={filters[field]}
              onChange={(e) =>
                setFilters({ ...filters, [field]: e.target.value })
              }
            />
          </label>
        ))}
        <label>
          {t("resourceType")}
          <select
            value={filters.resourceType}
            onChange={(e) =>
              setFilters({ ...filters, resourceType: e.target.value })
            }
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
          </select>
        </label>
        <Button type="submit">{t("apply")}</Button>
      </form>
      {error ? <p role="alert">{t("error")}</p> : null}
      {loading ? <p role="status">{t("loading")}</p> : null}
      {!loading && !error && !items.length ? <p>{t("empty")}</p> : null}
      {Array.from(new Set(items.map((item) => item.resourceType))).map(
        (type) => (
          <section key={type}>
            <h2>{t(`types.${type}`)}</h2>
            <BookGrid>
              {items
                .filter((item) => item.resourceType === type)
                .map((item) => (
                  <article key={item.bookId}>
                    <Link to={item.href}>
                      <BookCover
                        title={item.title}
                        coverFileId={item.coverFileId}
                      />
                      <h3>{item.title}</h3>
                    </Link>
                    <p>
                      {t(`types.${item.resourceType}`)}
                      {item.metadata.edition
                        ? " · " + item.metadata.edition
                        : ""}
                      {item.metadata.system ? ` · ${item.metadata.system}` : ""}
                    </p>
                    {item.metadata.publisher ? (
                      <p>{item.metadata.publisher}</p>
                    ) : null}
                  </article>
                ))}
            </BookGrid>
          </section>
        ),
      )}
      {next ? (
        <Button disabled={loading} onClick={() => setCursor(next)}>
          {t("more")}
        </Button>
      ) : null}
    </section>
  );
}
