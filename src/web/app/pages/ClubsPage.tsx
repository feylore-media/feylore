import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ClubListItem } from "@shared/clubs";
import { api } from "../api";
import { Button, Input } from "../../components/primitives";
import { EmptyState, LoadingState } from "../../components/states";
import { SegmentedControl } from "../../components/ui";
import {
  ClubCreateModal,
  type ClubCreateValues,
} from "../components/clubs/ClubCreateModal";
import { ClubListRow } from "../components/clubs/ClubListRow";
import clubStyles from "../components/clubs/clubs.module.css";
import pageStyles from "./pages.module.css";

export function ClubsPage() {
  const { t } = useTranslation("clubs");
  const [clubs, setClubs] = useState<ClubListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [scope, setScope] = useState<"all" | "member" | "discover">("all");
  const [query, setQuery] = useState("");

  const load = useCallback(() => {
    setLoading(true);
    void api<{ data: ClubListItem[] }>("/clubs")
      .then((r) => setClubs(r.data))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(values: ClubCreateValues) {
    await api("/clubs", {
      method: "POST",
      body: JSON.stringify({
        name: values.name,
        description: values.description || undefined,
        visibility: values.visibility,
        context: values.context,
      }),
    });
    load();
  }

  async function handleJoin(clubId: string) {
    setJoiningId(clubId);
    try {
      await api(`/clubs/${clubId}/join`, { method: "POST" });
      load();
    } finally {
      setJoiningId(null);
    }
  }

  const normalizedQuery = query.trim().toLowerCase();
  const filtered = normalizedQuery
    ? clubs.filter(
        (c) =>
          c.name.toLowerCase().includes(normalizedQuery) ||
          (c.description ?? "").toLowerCase().includes(normalizedQuery),
      )
    : clubs;
  const memberClubs = filtered.filter((c) => c.isMember);
  const joinableClubs = filtered.filter((c) => c.canJoin);

  if (loading) {
    return (
      <div className={pageStyles.page}>
        <LoadingState />
      </div>
    );
  }

  return (
    <div className={pageStyles.page}>
      <header className={clubStyles.pageHeader}>
        <h1 className={clubStyles.pageTitle}>{t("title")}</h1>
        <div
          style={{
            display: "flex",
            gap: "var(--space-2)",
            flexWrap: "wrap",
            alignItems: "center",
          }}
        >
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("searchClubsPlaceholder", {
              defaultValue: "Filter clubs...",
            })}
            aria-label={t("searchClubsPlaceholder", {
              defaultValue: "Filter clubs...",
            })}
          />
          <SegmentedControl
            name="clubScopeFilter"
            aria-label={t("clubScopeFilter", { defaultValue: "Filter clubs" })}
            value={scope}
            onChange={(v) => setScope(v as "all" | "member" | "discover")}
            options={[
              { value: "all", label: t("filterAll", { defaultValue: "All" }) },
              { value: "member", label: t("yourClubs") },
              { value: "discover", label: t("joinableClubs") },
            ]}
          />
          <Button
            type="button"
            variant="primary"
            onClick={() => setCreateOpen(true)}
          >
            {t("createClub")}
          </Button>
        </div>
      </header>

      {(scope === "all" || scope === "member") && (
        <section
          className={clubStyles.section}
          aria-labelledby="your-clubs-heading"
        >
          <h2 id="your-clubs-heading" className={clubStyles.sectionTitle}>
            {t("yourClubs")}
          </h2>
          {memberClubs.length === 0 ? (
            <EmptyState title={t("noYourClubs")} />
          ) : (
            <ul className={clubStyles.list}>
              {memberClubs.map((club) => (
                <ClubListRow key={club.id} club={club} variant="member" />
              ))}
            </ul>
          )}
        </section>
      )}

      {(scope === "all" || scope === "discover") && (
        <section
          className={clubStyles.section}
          aria-labelledby="joinable-clubs-heading"
        >
          <h2 id="joinable-clubs-heading" className={clubStyles.sectionTitle}>
            {t("joinableClubs")}
          </h2>
          {joinableClubs.length === 0 ? (
            <EmptyState title={t("noJoinableClubs")} />
          ) : (
            <ul className={clubStyles.list}>
              {joinableClubs.map((club) => (
                <ClubListRow
                  key={club.id}
                  club={club}
                  variant="joinable"
                  onJoin={handleJoin}
                  joining={joiningId === club.id}
                />
              ))}
            </ul>
          )}
        </section>
      )}

      <ClubCreateModal
        open={createOpen}
        onOpenChange={setCreateOpen}
        onSubmit={handleCreate}
      />
    </div>
  );
}
