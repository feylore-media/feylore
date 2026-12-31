import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ShelfPublic } from "@shared/shelves";
import { api } from "../../api";
import { Button, Input, Select } from "../../../components/primitives";
import { FormField } from "../../../components/ui";
import { ShelfArtworkView } from "../../../components/shelves/ShelfArtworkView";
import { LoadingState } from "../../../components/states";
import styles from "./clubs.module.css";

interface ClubShelfEntry {
  shelf: ShelfPublic;
  clubScoped: boolean;
  canManage: boolean;
}

export function ClubShelves({
  clubId,
  canManage,
}: {
  clubId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation("clubs");
  const [entries, setEntries] = useState<ClubShelfEntry[]>([]);
  const [available, setAvailable] = useState<ShelfPublic[]>([]);
  const [name, setName] = useState("");
  const [selectedShelfId, setSelectedShelfId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    setError(false);
    void Promise.all([
      api<{ data: ClubShelfEntry[] }>(`/clubs/${clubId}/shelves`),
      api<{ data: ShelfPublic[] }>("/shelves"),
    ])
      .then(([clubShelves, shelves]) => {
        setEntries(clubShelves.data);
        setAvailable(
          shelves.data.filter((shelf) => shelf.visibility !== "club"),
        );
      })
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [clubId]);

  useEffect(load, [load]);

  const linkedIds = new Set(entries.map((entry) => entry.shelf.id));
  const linkable = available.filter((shelf) => !linkedIds.has(shelf.id));

  async function createClubShelf(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    await api(`/clubs/${clubId}/shelves`, {
      method: "POST",
      body: JSON.stringify({ name: name.trim(), scope: "global" }),
    });
    setName("");
    load();
  }

  async function linkShelf(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedShelfId) return;
    await api(`/clubs/${clubId}/shelf-links`, {
      method: "POST",
      body: JSON.stringify({ shelfId: selectedShelfId }),
    });
    setSelectedShelfId("");
    load();
  }

  async function unlinkShelf(shelfId: string) {
    await api(`/clubs/${clubId}/shelf-links/${shelfId}`, { method: "DELETE" });
    load();
  }

  if (loading) return <LoadingState />;

  return (
    <section className={styles.section} aria-labelledby="club-shelves-title">
      <h2 id="club-shelves-title" className={styles.sectionTitle}>
        {t("shelvesTitle")}
      </h2>
      <p>{t("shelvesVisibilityHelp")}</p>
      {error && <p role="alert">{t("shelvesLoadError")}</p>}
      {entries.length === 0 ? (
        <p className={styles.sectionEmpty}>{t("shelvesEmpty")}</p>
      ) : (
        <ul className={styles.list}>
          {entries.map(({ shelf, clubScoped }) => (
            <li className={styles.listItem} key={shelf.id}>
              <div className={styles.listRow}>
                <ShelfArtworkView
                  shelf={shelf}
                  className={styles.shelfArtwork}
                />
                <div className={styles.listRowBody}>
                  <Link className={styles.clubName} to={`/shelves/${shelf.id}`}>
                    {shelf.name}
                  </Link>
                  <p>
                    {clubScoped ? t("shelfClubScoped") : t("shelfIndependent")}
                  </p>
                </div>
                {canManage && !clubScoped && (
                  <Button
                    variant="default"
                    onClick={() => void unlinkShelf(shelf.id)}
                  >
                    {t("shelfUnlink")}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {canManage && (
        <>
          <form className={styles.shelfActionForm} onSubmit={createClubShelf}>
            <FormField label={t("shelfCreateName")} htmlFor="club-shelf-name">
              <Input
                id="club-shelf-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
                required
              />
            </FormField>
            <Button type="submit">{t("shelfCreate")}</Button>
          </form>
          {linkable.length > 0 && (
            <form className={styles.shelfActionForm} onSubmit={linkShelf}>
              <FormField
                label={t("shelfLinkIndependent")}
                htmlFor="club-shelf-link"
              >
                <Select
                  id="club-shelf-link"
                  value={selectedShelfId}
                  onChange={(event) => setSelectedShelfId(event.target.value)}
                >
                  <option value="">{t("shelfChoose")}</option>
                  {linkable.map((shelf) => (
                    <option key={shelf.id} value={shelf.id}>
                      {shelf.name} ·{" "}
                      {t(`shelves:visibility_${shelf.visibility}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <Button type="submit" disabled={!selectedShelfId}>
                {t("shelfLink")}
              </Button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
