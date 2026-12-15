import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { CampaignResource, CampaignResourceChange } from "@shared/ttrpg";
import type { ClubListItem } from "@shared/clubs";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { api } from "../../api";
import { Button, TextField } from "../../../components/primitives";
import styles from "./CampaignLibrary.module.css";

export function CampaignLinks() {
  const { t } = useTranslation("ttrpg");
  const allowed = usePermission(PERMISSIONS.CLUBS_READ);
  const [clubs, setClubs] = useState<ClubListItem[]>([]);
  useEffect(() => {
    if (!allowed) return;
    const controller = new AbortController();
    void api<{ data: ClubListItem[] }>("/clubs", { signal: controller.signal })
      .then(({ data }) =>
        setClubs(data.filter((c) => c.isMember && c.context === "ttrpg")),
      )
      .catch(() => setClubs([]));
    return () => controller.abort();
  }, [allowed]);
  if (!allowed) return null;
  return (
    <nav className={styles.row} aria-label={t("campaigns")}>
      <strong>{t("campaigns")}</strong>
      {clubs.map((c) => (
        <Link key={c.id} to={`/clubs/${c.id}/library`}>
          {c.name}
        </Link>
      ))}
      <Link to="/clubs">{t("manageCampaigns")}</Link>
    </nav>
  );
}

interface Results {
  items: CampaignResource[];
  next: number | null;
  editable: boolean;
}
interface BookChoice {
  id: string;
  title: string;
}

export function CampaignLibrary({ clubId }: { clubId: string }) {
  const { t } = useTranslation("ttrpg");
  const [page, setPage] = useState<Results>();
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<BookChoice[]>([]);
  const [section, setSection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [revision, refresh] = useState(0);
  const [offset, setOffset] = useState(0);
  const base = `/clubs/${clubId}/resources`;
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError(false);
    void api<{ data: Results }>(
      base + "?offset=" + offset + "&q=" + encodeURIComponent(filter.trim()),
      {
        signal: controller.signal,
      },
    )
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          if (offset && !data.items.length) setOffset(offset - 50);
          else setPage(data);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setPage(undefined);
          setError(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [base, offset, revision, filter]);
  async function change(id: string, update: CampaignResourceChange) {
    setBusy(true);
    setError(false);
    try {
      await api(base + "/" + id, {
        method: "PUT",
        body: JSON.stringify(update),
      });
      setOptions([]);
      setQuery("");
      refresh((n) => n + 1);
    } catch {
      setError(true);
      setBusy(false);
    }
  }
  async function search() {
    if (!query.trim()) return;
    setBusy(true);
    setError(false);
    try {
      const res = await api<{ data: BookChoice[] }>(
        "/books?availability=accessible-digital&limit=25&q=" +
          encodeURIComponent(query.trim()),
      );
      setOptions(res.data);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  const rows = page?.items ?? [];
  return (
    <section aria-busy={busy}>
      <h2>{t("campaignLibrary")}</h2>
      <p>{t("campaignVisibility")}</p>
      {error && (
        <p role="alert">
          {t("campaignError")}{" "}
          <Button type="button" onClick={() => refresh((n) => n + 1)}>
            {t("retry")}
          </Button>
        </p>
      )}
      {page?.editable && (
        <>
          <form
            className={styles.row}
            onSubmit={(e) => {
              e.preventDefault();
              void search();
            }}
          >
            <TextField
              id="campaign-search"
              label={t("searchBooks")}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOptions([]);
              }}
              maxLength={200}
            />
            <TextField
              id="campaign-section"
              label={t("section")}
              value={section}
              onChange={(e) => setSection(e.target.value)}
              maxLength={100}
            />
            <Button type="submit" disabled={busy || !query.trim()}>
              {t("find")}
            </Button>
          </form>
          {options.map((book) => (
            <div key={book.id} className={styles.row}>
              <span>{book.title}</span>
              <Button
                disabled={busy}
                onClick={() =>
                  void change(book.id, { action: "assign", section })
                }
              >
                {t("assign")}
              </Button>
            </div>
          ))}
        </>
      )}
      <TextField
        id="campaign-filter"
        label={t("filterCampaign")}
        value={filter}
        maxLength={200}
        onChange={(e) => {
          setFilter(e.target.value);
          setOffset(0);
        }}
      />
      {!busy && page && !rows.length && (
        <p>{t(filter.trim() ? "noMatches" : "emptyCampaign")}</p>
      )}
      {rows.map((row, i) => (
        <div key={row.bookId}>
          {rows[i - 1]?.section !== row.section && (
            <h3>{row.section || t("unsectioned")}</h3>
          )}
          <div className={styles.resource}>
            <Link to={`/books/${row.slug}`}>{row.title}</Link>
            {page?.editable && (
              <div className={styles.row}>
                {(["up", "down"] as const).map((direction) => {
                  const neighbor = i + (direction === "up" ? -1 : 1);
                  const canMove = rows[neighbor]
                    ? rows[neighbor].section === row.section
                    : neighbor < 0
                      ? offset > 0
                      : page.next !== null;
                  return (
                    <Button
                      key={direction}
                      disabled={busy || !!filter.trim() || !canMove}
                      aria-label={t(direction) + " " + row.title}
                      onClick={() =>
                        void change(row.bookId, { action: "move", direction })
                      }
                    >
                      {t(direction)}
                    </Button>
                  );
                })}
                <Button
                  disabled={busy}
                  aria-label={t("remove") + " " + row.title}
                  onClick={() => void change(row.bookId, { action: "remove" })}
                >
                  {t("remove")}
                </Button>
              </div>
            )}
          </div>
        </div>
      ))}
      <div className={styles.row}>
        {offset > 0 && (
          <Button disabled={busy} onClick={() => setOffset(offset - 50)}>
            {t("previous")}
          </Button>
        )}
        {page?.next != null && (
          <Button disabled={busy} onClick={() => setOffset(page.next!)}>
            {t("next")}
          </Button>
        )}
      </div>
    </section>
  );
}
