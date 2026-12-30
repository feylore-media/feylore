import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import {
  PEOPLE_LIBRARY_RELATIONSHIPS,
  PEOPLE_ACTIVITY_FILTERS,
  PEOPLE_METADATA_FILTERS,
  PEOPLE_SCOPES,
  PEOPLE_SORTS,
  type PeopleDirectoryPreferences,
  type PeopleScope,
  type PeopleSort,
  type PeopleLibraryRelationship,
  type PeopleActivityFilter,
  type PeopleMetadataFilter,
} from "@shared/people";
import {
  MODULE_ROLE_OPTIONS,
  VIDEO_CREDIT_GROUPS,
  type PeopleMediaFilter,
  type RoleCategory,
  type VideoCreditGroup,
} from "@shared/people-roles";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { useModules } from "../../modules-context";
import { usePeopleList } from "../../hooks/usePeopleList";
import { PeopleEntityCollection } from "../../../components/people/PeopleEntityCollection";
import { PeopleAlphabetNav } from "../../../components/people/PeopleAlphabetNav";
import { PeoplePagination } from "../../../components/people/PeoplePagination";
import { LibraryLayoutControl } from "../../../components/ui/LibraryToolbar";
import { Button, Input, Select } from "../../../components/primitives";
import { Notice, SegmentedControl } from "../../../components/ui";
import { EmptyState, LoadingState } from "../../../components/states";
import styles from "../../../components/people/people.module.css";

const MEDIA_LABEL: Record<PeopleMediaFilter, string> = {
  book: "Books",
  audiobook: "Audiobooks",
  comic: "Comics",
  movie: "Movies",
  tvShow: "TV",
  music: "Music",
  podcast: "Podcasts",
  live_tv: "Live TV",
};

const GROUP_LABEL: Record<VideoCreditGroup, string> = {
  principal_cast: "Principal cast",
  all_cast: "All cast",
  directors_creators: "Directors & creators",
  writers: "Writers",
  production: "Production",
  music: "Music",
  technical_crew: "Technical crew",
};

const SORT_LABEL: Record<PeopleSort, string> = {
  az: "Name A–Z",
  za: "Name Z–A",
  most_works: "Most library works",
  most_consumed: "Most consumed works",
  recently_added: "Recently added",
  upcoming_release: "Upcoming release",
  upcoming_event: "Upcoming event",
  recent_activity: "Recent activity",
  recently_favorited: "Recently favorited",
};

function labelFromKey(key: string): string {
  return key.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export function PeopleDirectoryPage() {
  const { t } = useTranslation("people");
  const [searchParams, setSearchParams] = useSearchParams();
  const { isModuleEnabled } = useModules();
  const canBooks = usePermission(PERMISSIONS.BOOKS_READ);
  const canComics = usePermission(PERMISSIONS.COMICS_READ);
  const canAudio = usePermission(PERMISSIONS.AUDIOBOOKS_READ);
  const canPodcasts = usePermission(PERMISSIONS.PODCASTS_READ);
  const canMusic = usePermission(PERMISSIONS.MUSIC_READ);
  const canMovies = usePermission(PERMISSIONS.MOVIES_READ);
  const canTv = usePermission(PERMISSIONS.TV_READ);
  const canWritePeople = usePermission(PERMISSIONS.PEOPLE_WRITE);

  const accessibleMedia = useMemo(() => {
    const out: PeopleMediaFilter[] = [];
    if (isModuleEnabled("books") && canBooks) out.push("book");
    if (isModuleEnabled("audiobooks") && canAudio) out.push("audiobook");
    if (isModuleEnabled("comics") && canComics) out.push("comic");
    if (isModuleEnabled("video") && canMovies) out.push("movie");
    if (isModuleEnabled("video") && canTv) out.push("tvShow");
    if (isModuleEnabled("music") && canMusic) out.push("music");
    if (isModuleEnabled("audiobooks") && canPodcasts) out.push("podcast");
    if (isModuleEnabled("video") && canTv) out.push("live_tv");
    return out;
  }, [
    isModuleEnabled,
    canBooks,
    canAudio,
    canComics,
    canMovies,
    canTv,
    canMusic,
    canPodcasts,
  ]);

  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [layout, setLayout] = useState<"grid" | "list">(
    searchParams.get("layout") === "list" ? "list" : "grid",
  );
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [searchInput, setSearchInput] = useState(searchParams.get("q") ?? "");

  const initialScope = (
    PEOPLE_SCOPES.includes(searchParams.get("scope") as PeopleScope)
      ? searchParams.get("scope")
      : "favorites"
  ) as PeopleScope;
  const initialSort = (
    PEOPLE_SORTS.includes(searchParams.get("sort") as PeopleSort)
      ? searchParams.get("sort")
      : "az"
  ) as PeopleSort;

  const {
    data,
    loading,
    error,
    query,
    setPage,
    setLetter,
    setSort,
    patchQuery,
  } = usePeopleList("/people", {
    page: Math.max(1, Number(searchParams.get("page") ?? 1) || 1),
    size: 42,
    scope: initialScope,
    sort: initialSort,
    letter: searchParams.get("letter") || undefined,
    q: searchParams.get("q") || undefined,
  });

  // Load saved directory preferences on mount when URL hasn't explicitly overridden them
  useEffect(() => {
    let active = true;
    void api<{ data: PeopleDirectoryPreferences }>("/people/preferences")
      .then((res) => {
        if (!active) return;
        const p = res.data;
        if (!searchParams.has("layout")) setLayout(p.view);
        patchQuery({
          scope: searchParams.has("scope") ? query.scope : p.scope,
          sort: searchParams.has("sort") ? query.sort : p.sort,
          media: p.media.length > 0 ? p.media : undefined,
          roles: p.roles.length > 0 ? p.roles : undefined,
          excludeGroups:
            p.excludeGroups.length > 0 ? p.excludeGroups : undefined,
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setPrefsLoaded(true);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function savePreferences(next: Partial<PeopleDirectoryPreferences>) {
    if (!prefsLoaded) return;
    const payload: PeopleDirectoryPreferences = {
      scope: (next.scope ?? query.scope ?? "favorites") as PeopleScope,
      view: next.view ?? layout,
      sort: next.sort ?? query.sort,
      media: (next.media ?? query.media ?? []) as PeopleMediaFilter[],
      roles: (next.roles ?? query.roles ?? []) as RoleCategory[],
      excludeGroups: (next.excludeGroups ??
        query.excludeGroups ??
        []) as VideoCreditGroup[],
    };
    void api("/people/preferences", {
      method: "PUT",
      body: JSON.stringify(payload),
    }).catch(() => {});
  }

  // Debounce local search input
  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchInput.trim() || undefined;
      if (trimmed !== query.q) {
        patchQuery({ q: trimmed });
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [searchInput, query.q, patchQuery]);

  const activeMedia = useMemo(() => query.media ?? [], [query.media]);
  const activeRoles = query.roles ?? [];
  const activeExcludeGroups = query.excludeGroups ?? [];
  const activeIncludeGroups = query.includeGroups ?? [];

  const availableRoleOptions = useMemo(() => {
    const sources = activeMedia.length > 0 ? activeMedia : accessibleMedia;
    const set = new Set<RoleCategory>();
    for (const m of sources) {
      for (const r of MODULE_ROLE_OPTIONS[m] ?? []) set.add(r);
    }
    return [...set];
  }, [activeMedia, accessibleMedia]);

  function toggleMedia(m: PeopleMediaFilter) {
    const next = activeMedia.includes(m)
      ? activeMedia.filter((x) => x !== m)
      : [...activeMedia, m];
    patchQuery({ media: next.length > 0 ? next : undefined });
    savePreferences({ media: next });
  }

  function toggleRole(r: RoleCategory) {
    const next = activeRoles.includes(r)
      ? activeRoles.filter((x) => x !== r)
      : [...activeRoles, r];
    patchQuery({ roles: next.length > 0 ? next : undefined });
    savePreferences({ roles: next });
  }

  function toggleExcludeGroup(g: VideoCreditGroup) {
    const next = activeExcludeGroups.includes(g)
      ? activeExcludeGroups.filter((x) => x !== g)
      : [...activeExcludeGroups, g];
    patchQuery({ excludeGroups: next.length > 0 ? next : undefined });
    savePreferences({ excludeGroups: next });
  }

  function toggleIncludeGroup(g: VideoCreditGroup) {
    const next = activeIncludeGroups.includes(g)
      ? activeIncludeGroups.filter((x) => x !== g)
      : [...activeIncludeGroups, g];
    patchQuery({ includeGroups: next.length > 0 ? next : undefined });
  }

  function handleScopeChange(nextScope: PeopleScope) {
    patchQuery({ scope: nextScope });
    const params = new URLSearchParams(searchParams);
    params.set("scope", nextScope);
    params.delete("page");
    setSearchParams(params, { replace: true });
    savePreferences({ scope: nextScope });
  }

  function handleSortChange(nextSort: PeopleSort) {
    setSort(nextSort);
    savePreferences({ sort: nextSort });
  }

  function handleLayoutChange(nextLayout: "grid" | "list") {
    setLayout(nextLayout);
    savePreferences({ view: nextLayout });
  }

  const showVideoGroups =
    activeMedia.length === 0
      ? accessibleMedia.includes("movie") || accessibleMedia.includes("tvShow")
      : activeMedia.includes("movie") || activeMedia.includes("tvShow");

  return (
    <div>
      <header className={styles.directoryHeader}>
        <div>
          <h1 className={styles.pageTitle}>
            {t("title", { defaultValue: "People" })}
          </h1>
          {data && (
            <p className={styles.directoryCount}>
              {data.pagination.total}{" "}
              {data.pagination.total === 1 ? "person" : "people"}
            </p>
          )}
        </div>
        <LibraryLayoutControl
          value={layout}
          onChange={handleLayoutChange}
          gridLabel={t("gridView")}
          listLabel={t("listView")}
        />
      </header>

      <div className={styles.directoryControls}>
        <SegmentedControl
          name="people-scope"
          aria-label="People scope"
          value={(query.scope ?? "favorites") as PeopleScope}
          onChange={handleScopeChange}
          options={[
            { value: "favorites", label: "Favorites" },
            { value: "following", label: "Following" },
            { value: "all", label: "All People" },
            { value: "upcoming", label: "Upcoming" },
          ]}
        />

        <div className={styles.directoryToolbarRight}>
          <Input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search directory…"
            aria-label="Search People directory"
          />

          <Select
            aria-label="Sort People"
            value={query.sort}
            onChange={(e) => handleSortChange(e.target.value as PeopleSort)}
          >
            {PEOPLE_SORTS.map((s) => (
              <option key={s} value={s}>
                {SORT_LABEL[s]}
              </option>
            ))}
          </Select>

          <Button
            type="button"
            variant={filtersOpen ? "primary" : "default"}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            Filters
          </Button>
        </div>
      </div>

      {accessibleMedia.length > 0 && (
        <div className={styles.chipRow} role="group" aria-label="Media modules">
          <button
            type="button"
            className={`${styles.filterChip} ${activeMedia.length === 0 ? styles.filterChipActive : ""}`}
            onClick={() => {
              patchQuery({ media: undefined });
              savePreferences({ media: [] });
            }}
          >
            All enabled media
          </button>
          {accessibleMedia.map((m) => (
            <button
              key={m}
              type="button"
              className={`${styles.filterChip} ${activeMedia.includes(m) ? styles.filterChipActive : ""}`}
              onClick={() => toggleMedia(m)}
            >
              {MEDIA_LABEL[m]}
            </button>
          ))}
        </div>
      )}

      {filtersOpen && (
        <section className={styles.filtersDrawer} aria-label="Advanced filters">
          <div className={styles.filterGroup}>
            <span className={styles.filterGroupTitle}>Roles</span>
            <div className={styles.chipRow}>
              {availableRoleOptions.map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`${styles.filterChip} ${activeRoles.includes(r) ? styles.filterChipActive : ""}`}
                  onClick={() => toggleRole(r)}
                >
                  {labelFromKey(r)}
                </button>
              ))}
            </div>
          </div>

          {showVideoGroups && (
            <div className={styles.filterGroup}>
              <span className={styles.filterGroupTitle}>
                Movies & TV Credit Groups
              </span>
              <div className={styles.chipRow}>
                {VIDEO_CREDIT_GROUPS.map((g) => (
                  <button
                    key={`inc-${g}`}
                    type="button"
                    className={`${styles.filterChip} ${activeIncludeGroups.includes(g) ? styles.filterChipActive : ""}`}
                    onClick={() => toggleIncludeGroup(g)}
                  >
                    Only {GROUP_LABEL[g]}
                  </button>
                ))}
                {(["technical_crew", "production"] as VideoCreditGroup[]).map(
                  (g) => (
                    <button
                      key={`exc-${g}`}
                      type="button"
                      className={`${styles.filterChip} ${activeExcludeGroups.includes(g) ? styles.filterChipDanger : ""}`}
                      onClick={() => toggleExcludeGroup(g)}
                    >
                      Exclude {GROUP_LABEL[g]}
                    </button>
                  ),
                )}
              </div>
            </div>
          )}

          <div className={styles.filterSelectRow}>
            <label className={styles.filterSelectLabel}>
              <span>Library relationship</span>
              <Select
                value={query.relationship ?? ""}
                onChange={(e) =>
                  patchQuery({
                    relationship: (e.target.value || undefined) as
                      PeopleLibraryRelationship | undefined,
                  })
                }
              >
                <option value="">Any</option>
                {PEOPLE_LIBRARY_RELATIONSHIPS.map((r) => (
                  <option key={r} value={r}>
                    {labelFromKey(r)}
                  </option>
                ))}
              </Select>
            </label>

            <label className={styles.filterSelectLabel}>
              <span>Activity</span>
              <Select
                value={query.activity ?? ""}
                onChange={(e) =>
                  patchQuery({
                    activity: (e.target.value || undefined) as
                      PeopleActivityFilter | undefined,
                  })
                }
              >
                <option value="">Any</option>
                {PEOPLE_ACTIVITY_FILTERS.map((a) => (
                  <option key={a} value={a}>
                    {labelFromKey(a)}
                  </option>
                ))}
              </Select>
            </label>

            {canWritePeople && (
              <label className={styles.filterSelectLabel}>
                <span>Metadata health</span>
                <Select
                  value={query.metadata ?? ""}
                  onChange={(e) =>
                    patchQuery({
                      metadata: (e.target.value || undefined) as
                        PeopleMetadataFilter | undefined,
                    })
                  }
                >
                  <option value="">Any</option>
                  {PEOPLE_METADATA_FILTERS.map((m) => (
                    <option key={m} value={m}>
                      {labelFromKey(m)}
                    </option>
                  ))}
                </Select>
              </label>
            )}
          </div>
        </section>
      )}

      {error && <Notice tone="danger">{error}</Notice>}

      {data && (
        <>
          <PeopleAlphabetNav
            activeLetter={query.letter}
            availableLetters={data.availableLetters}
            onSelect={(l) => setLetter(l)}
          />

          {loading ? (
            <LoadingState />
          ) : data.items.length === 0 && query.scope === "favorites" ? (
            <EmptyState
              title="No favorited people yet"
              detail="Favorite authors, narrators, actors, or creators from their profile pages to curate your default People hub."
              action={
                <div className={styles.emptyActionRow}>
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => handleScopeChange("all")}
                  >
                    Browse All People
                  </Button>
                  <Button
                    type="button"
                    onClick={() => handleScopeChange("following")}
                  >
                    View Following
                  </Button>
                </div>
              }
            />
          ) : (
            <PeopleEntityCollection items={data.items} layout={layout} />
          )}

          <PeoplePagination
            page={data.pagination.page}
            totalPages={data.pagination.totalPages}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}
