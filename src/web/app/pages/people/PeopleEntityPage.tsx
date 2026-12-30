import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  PeopleCreditItem,
  PeopleEntityProfile,
  PeopleEntityType,
  PersonActivityItemDto,
  PersonActivitySourceDto,
} from "@shared/people";
import { PERMISSIONS } from "@shared/permissions";
import { api } from "../../api";
import { usePermission } from "../../auth-context";
import { LoadingState } from "../../../components/states";
import {
  Button,
  ButtonLink,
  Checkbox,
  Input,
  Select,
} from "../../../components/primitives";
import { Notice } from "../../../components/ui";
import { Icon } from "../../../components/icons/Icon";
import {
  UiBellFilledIcon,
  UiBellIcon,
  UiHeartFilledIcon,
  UiHeartIcon,
  UiPenIcon,
  UiRefreshIcon,
} from "../../../components/icons/ui-icons";
import {
  albumPath,
  audiobookPath,
  bookPath,
  comicPath,
  moviePath,
  peopleEditPath,
  podcastShowPath,
  tvShowPath,
} from "../../../routes/paths";
import styles from "../../../components/people/people.module.css";

type ProfileTab = "overview" | "works" | "upcoming" | "activity" | "metadata";

const ENTITY_TYPE_KEYS: Record<PeopleEntityType, string> = {
  person: "entityType_person",
  group: "entityType_group",
  organization: "entityType_organization",
};

const TAB_ORDER = [
  "book",
  "comic",
  "audiobook",
  "music",
  "movie",
  "tvShow",
  "podcast",
] as const;

const TAB_LABEL_KEYS: Record<string, string> = {
  book: "tabBooks",
  comic: "tabComics",
  audiobook: "tabAudiobooks",
  music: "tabMusic",
  movie: "tabMovies",
  tvShow: "tabTv",
  podcast: "tabPodcasts",
};

function groupType(targetType: string): string {
  if (targetType === "album" || targetType === "track") return "music";
  return targetType;
}

function mediaPath(targetType: string, slug: string): string | null {
  switch (targetType) {
    case "book":
      return bookPath(slug);
    case "comic":
      return comicPath(slug);
    case "audiobook":
      return audiobookPath(slug);
    case "movie":
      return moviePath(slug);
    case "tvShow":
      return tvShowPath(slug);
    case "album":
      return albumPath(slug);
    case "podcast":
      return podcastShowPath(slug);
    default:
      return null;
  }
}

function formatReleaseDate(date: string): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return date;
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

function formatActivityDate(item: PersonActivityItemDto): string {
  if (item.releaseWindowLabel) return item.releaseWindowLabel;
  if (item.releaseDate) return formatReleaseDate(item.releaseDate);
  if (item.releaseBucket) return item.releaseBucket;
  if (item.publishedAt) return formatReleaseDate(item.publishedAt.slice(0, 10));
  return "TBA";
}

function CreditCover({ credit }: { credit: PeopleCreditItem }) {
  return credit.targetCoverFileId ? (
    <img
      src={`/api/v1/files/${credit.targetCoverFileId}/content`}
      alt={credit.targetTitle}
      loading="lazy"
      className={styles.workCover}
    />
  ) : (
    <div className={styles.workCoverPlaceholder} aria-hidden>
      {credit.targetTitle.charAt(0)}
    </div>
  );
}

function CreditTitle({ credit }: { credit: PeopleCreditItem }) {
  if (credit.targetSlug) {
    const path = mediaPath(credit.targetType, credit.targetSlug);
    if (path) {
      return (
        <Link to={path} className={styles.workTitle}>
          {credit.targetTitle}
        </Link>
      );
    }
  }
  return <span className={styles.workTitle}>{credit.targetTitle}</span>;
}

function CreditMeta({ credit }: { credit: PeopleCreditItem }) {
  return (
    <span className={styles.workRole}>
      {credit.role}
      {credit.character ? ` · ${credit.character}` : ""}
      {credit.seriesPosition != null ? ` · #${credit.seriesPosition}` : ""}
    </span>
  );
}

function CreditRail({
  credits,
  showDate,
}: {
  credits: PeopleCreditItem[];
  showDate?: boolean;
}) {
  return (
    <div className={styles.workRail}>
      {credits.map((credit) => (
        <div key={credit.id} className={styles.workCell}>
          <CreditCover credit={credit} />
          <CreditTitle credit={credit} />
          <CreditMeta credit={credit} />
          {credit.releaseDate && showDate && (
            <span className={styles.workDate}>
              {formatReleaseDate(credit.releaseDate)}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function CreditGrid({ credits }: { credits: PeopleCreditItem[] }) {
  return (
    <div className={styles.workGrid}>
      {credits.map((credit) => (
        <div key={credit.id} className={styles.workCell}>
          <CreditCover credit={credit} />
          <CreditTitle credit={credit} />
          <CreditMeta credit={credit} />
        </div>
      ))}
    </div>
  );
}

function WorksSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className={styles.worksSection}>
      <h2 className={styles.worksSectionTitle}>{title}</h2>
      {children}
    </section>
  );
}

export function PeopleEntityPage() {
  const { t } = useTranslation("people");
  const { slug } = useParams<{ slug: string }>();
  const canEditPeople = usePermission(PERMISSIONS.PEOPLE_WRITE);
  const [profile, setProfile] = useState<PeopleEntityProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profileTab, setProfileTab] = useState<ProfileTab>("overview");
  const [activeMediaTab, setActiveMediaTab] = useState<string | null>(null);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [fetchStatus, setFetchStatus] = useState<"idle" | "fetching" | "done">(
    "idle",
  );
  const [activityRefreshState, setActivityRefreshState] = useState<
    "idle" | "refreshing" | "done" | "throttled"
  >("idle");
  const [prefBusy, setPrefBusy] = useState(false);
  const [followOptsOpen, setFollowOptsOpen] = useState(false);
  const [sources, setSources] = useState<PersonActivitySourceDto[]>([]);
  const [newSourceKind, setNewSourceKind] = useState("rss");
  const [newSourceUrl, setNewSourceUrl] = useState("");
  const [newSourceLabel, setNewSourceLabel] = useState("");
  const [sourceError, setSourceError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    void Promise.all([
      api<{ data: PeopleEntityProfile }>(`/people/${slug}`),
      api<{
        data: {
          sources: PersonActivitySourceDto[];
        };
      }>(`/people/${slug}/activity`),
    ])
      .then(([profRes, actRes]) => {
        setProfile(profRes.data);
        setSources(actRes.data.sources);
        const groups = new Set(
          Object.keys(profRes.data.creditCounts).map(groupType),
        );
        const ordered = TAB_ORDER.filter((key) => groups.has(key));
        setActiveMediaTab(ordered[0] ?? [...groups][0] ?? null);
      })
      .catch((e: Error) => {
        setError(e.message);
        setProfile(null);
      })
      .finally(() => setLoading(false));
  }, [slug]);

  const groupedTabs = useMemo(() => {
    if (!profile) return [];
    const counts: Record<string, number> = {};
    for (const [type, cnt] of Object.entries(profile.creditCounts)) {
      const group = groupType(type);
      counts[group] = (counts[group] ?? 0) + cnt;
    }
    return TAB_ORDER.filter((tab) => counts[tab] !== undefined).map((tab) => ({
      key: tab,
      count: counts[tab] as number,
    }));
  }, [profile]);

  const creditsByGroup = useMemo(() => {
    if (!profile) return new Map<string, PeopleCreditItem[]>();
    const map = new Map<string, PeopleCreditItem[]>();
    for (const credit of profile.credits) {
      const group = groupType(credit.targetType);
      const list = map.get(group) ?? [];
      list.push(credit);
      map.set(group, list);
    }
    return map;
  }, [profile]);

  const activeCredits = creditsByGroup.get(activeMediaTab ?? "") ?? [];

  const lastPublished = activeCredits
    .filter((c) => c.releaseDate !== null)
    .sort((a, b) => (b.releaseDate ?? "").localeCompare(a.releaseDate ?? ""))
    .slice(0, 10);

  const seriesGroups = activeCredits.reduce<Map<string, PeopleCreditItem[]>>(
    (map, credit) => {
      if (!credit.seriesName) return map;
      const list = map.get(credit.seriesName) ?? [];
      list.push(credit);
      map.set(credit.seriesName, list);
      return map;
    },
    new Map(),
  );
  const seriesGroupsSorted = [...seriesGroups.entries()]
    .map(([name, list]) => ({
      name,
      credits: list.sort(
        (a, b) =>
          (a.seriesPosition ?? Number.MAX_SAFE_INTEGER) -
          (b.seriesPosition ?? Number.MAX_SAFE_INTEGER),
      ),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const otherWorks = activeCredits.filter(
    (c) => c.releaseDate === null && !c.seriesName,
  );

  if (loading) return <LoadingState />;
  if (!slug || error || !profile) {
    return <Notice tone="danger">{error ?? "Not found."}</Notice>;
  }

  const upcoming = profile.upcoming ?? [];
  const recentActivity = profile.recentActivity ?? [];
  const bioTruncated =
    profile.bio && profile.bio.length > 240 && !bioExpanded
      ? `${profile.bio.slice(0, 240)}…`
      : profile.bio;

  function triggerMetadataFetch() {
    if (!slug || fetchStatus === "fetching") return;
    setFetchStatus("fetching");
    void api<{ data: { jobId: string } }>(`/people/${slug}/metadata/fetch`, {
      method: "POST",
    })
      .then(() => setFetchStatus("done"))
      .catch(() => setFetchStatus("idle"));
  }

  function triggerActivityRefresh() {
    if (!slug || activityRefreshState === "refreshing") return;
    setActivityRefreshState("refreshing");
    void api<{ data: { jobId: string; throttled: boolean } }>(
      `/people/${slug}/activity/refresh`,
      { method: "POST" },
    )
      .then((res) =>
        setActivityRefreshState(res.data.throttled ? "throttled" : "done"),
      )
      .catch(() => setActivityRefreshState("idle"));
  }

  async function toggleFavorite() {
    if (!slug || !profile || prefBusy) return;
    setPrefBusy(true);
    const next = !profile.favorite;
    try {
      await api(`/people/${encodeURIComponent(slug)}/favorite`, {
        method: "PUT",
        body: JSON.stringify({ favorite: next }),
      });
      setProfile((prev) => (prev ? { ...prev, favorite: next } : prev));
    } finally {
      setPrefBusy(false);
    }
  }

  async function toggleTracked() {
    if (!slug || !profile || prefBusy) return;
    setPrefBusy(true);
    const next = !profile.tracked;
    try {
      const res = await api<{
        data: {
          tracked: boolean;
          mediaDomains: string[] | null;
          roleCategories: string[] | null;
          showInCalendar: boolean;
          notifyReleases: boolean;
          notifyEvents: boolean;
        };
      }>(`/people/${encodeURIComponent(slug)}/follow`, {
        method: "PUT",
        body: JSON.stringify({ tracked: next }),
      });
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              tracked: res.data.tracked,
              followPreferences: res.data,
            }
          : prev,
      );
    } finally {
      setPrefBusy(false);
    }
  }

  async function updateFollowPref(
    patch: Partial<NonNullable<PeopleEntityProfile["followPreferences"]>>,
  ) {
    if (!slug || !profile || prefBusy) return;
    setPrefBusy(true);
    try {
      const res = await api<{
        data: NonNullable<PeopleEntityProfile["followPreferences"]> & {
          tracked: boolean;
        };
      }>(`/people/${encodeURIComponent(slug)}/follow`, {
        method: "PUT",
        body: JSON.stringify({ tracked: true, ...patch }),
      });
      setProfile((prev) =>
        prev
          ? { ...prev, tracked: res.data.tracked, followPreferences: res.data }
          : prev,
      );
    } finally {
      setPrefBusy(false);
    }
  }

  async function toggleCalendarPin(item: PersonActivityItemDto) {
    if (!slug || !profile) return;
    const next = !item.addedToCalendar;
    await api(`/people/${encodeURIComponent(slug)}/activity/${item.id}/state`, {
      method: "PUT",
      body: JSON.stringify({ addedToCalendar: next }),
    });
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            upcoming: (prev.upcoming ?? []).map((u) =>
              u.id === item.id ? { ...u, addedToCalendar: next } : u,
            ),
          }
        : prev,
    );
  }

  async function toggleReleaseWishlist(item: PersonActivityItemDto) {
    if (!slug || !profile) return;
    const next = !item.wishlisted;
    await api(
      `/people/${encodeURIComponent(slug)}/releases/${item.id}/wishlist`,
      {
        method: "PUT",
        body: JSON.stringify({ wishlisted: next }),
      },
    );
    setProfile((prev) =>
      prev
        ? {
            ...prev,
            upcoming: (prev.upcoming ?? []).map((u) =>
              u.id === item.id ? { ...u, wishlisted: next } : u,
            ),
          }
        : prev,
    );
  }

  async function handleAddSource(e: React.FormEvent) {
    e.preventDefault();
    if (!slug || !newSourceUrl.trim()) return;
    setSourceError(null);
    try {
      const res = await api<{ data: { source: PersonActivitySourceDto } }>(
        `/people/${encodeURIComponent(slug)}/sources`,
        {
          method: "POST",
          body: JSON.stringify({
            sourceKind: newSourceKind,
            url: newSourceUrl.trim(),
            label: newSourceLabel.trim() || null,
          }),
        },
      );
      setSources((prev) => [...prev, res.data.source]);
      setNewSourceUrl("");
      setNewSourceLabel("");
    } catch (err) {
      setSourceError(
        err instanceof Error ? err.message : "Could not add source",
      );
    }
  }

  return (
    <div>
      <header className={styles.profileHeader}>
        {profile.photoFileId ? (
          <img
            src={`/api/v1/files/${profile.photoFileId}/content`}
            alt={profile.name}
            loading="lazy"
            className={styles.profilePhoto}
          />
        ) : (
          <div className={styles.profilePhotoPlaceholder}>
            {profile.name.charAt(0)}
          </div>
        )}
        <div className={styles.profileInfo}>
          <div className={styles.profileTopActions}>
            <Button
              type="button"
              onClick={() => void toggleFavorite()}
              aria-pressed={Boolean(profile.favorite)}
              disabled={prefBusy}
            >
              <Icon
                icon={profile.favorite ? UiHeartFilledIcon : UiHeartIcon}
                size="sm"
              />
              <span>
                {profile.favorite
                  ? t("favorited", { defaultValue: "Favorited" })
                  : t("favorite", { defaultValue: "Favorite" })}
              </span>
            </Button>
            <Button
              type="button"
              variant={profile.tracked ? "primary" : "default"}
              onClick={() => void toggleTracked()}
              aria-pressed={Boolean(profile.tracked)}
              disabled={prefBusy}
            >
              <Icon
                icon={profile.tracked ? UiBellFilledIcon : UiBellIcon}
                size="sm"
              />
              <span>
                {profile.tracked
                  ? t("following", { defaultValue: "Following" })
                  : t("follow", { defaultValue: "Follow" })}
              </span>
            </Button>
            {profile.tracked && (
              <Button
                type="button"
                onClick={() => setFollowOptsOpen((v) => !v)}
              >
                Follow options
              </Button>
            )}
            {canEditPeople && (
              <>
                <ButtonLink to={peopleEditPath(slug)}>
                  <Icon icon={UiPenIcon} size="sm" />
                  <span>{t("editMetadata")}</span>
                </ButtonLink>
                <Button
                  type="button"
                  onClick={triggerMetadataFetch}
                  disabled={fetchStatus === "fetching"}
                >
                  <Icon icon={UiRefreshIcon} size="sm" />
                  <span>{t("fetchMetadata")}</span>
                </Button>
              </>
            )}
          </div>

          {followOptsOpen && profile.tracked && profile.followPreferences && (
            <div className={styles.followPrefsPanel}>
              <Checkbox
                isSelected={profile.followPreferences.showInCalendar}
                onChange={(val) =>
                  void updateFollowPref({ showInCalendar: val })
                }
              >
                Show upcoming works in Calendar
              </Checkbox>
              <Checkbox
                isSelected={profile.followPreferences.notifyReleases}
                onChange={(val) =>
                  void updateFollowPref({ notifyReleases: val })
                }
              >
                Notify on new releases
              </Checkbox>
              <Checkbox
                isSelected={profile.followPreferences.notifyEvents}
                onChange={(val) => void updateFollowPref({ notifyEvents: val })}
              >
                Notify on public events
              </Checkbox>
            </div>
          )}

          <h1 className={styles.profileName}>
            {profile.name}
            {profile.pronouns && (
              <span className={styles.profilePronouns}>
                {" "}
                ({profile.pronouns})
              </span>
            )}
          </h1>
          <div className={styles.profileRoles}>
            {t(ENTITY_TYPE_KEYS[profile.entityType])}
          </div>
          {profile.bio && (
            <div className={styles.profileBioWrap}>
              <p className={styles.profileBio}>{bioTruncated}</p>
              {profile.bio.length > 240 && (
                <Button type="button" onClick={() => setBioExpanded((v) => !v)}>
                  {bioExpanded ? t("bioLess") : t("bioMore")}
                </Button>
              )}
            </div>
          )}
        </div>

        {profile.links.length > 0 || profile.personalUrl ? (
          <aside className={styles.profileLinksColumn}>
            <h2 className={styles.profileLinksTitle}>{t("linksTitle")}</h2>
            <ul className={styles.profileLinksList}>
              {profile.personalUrl && (
                <li>
                  <a
                    href={profile.personalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("personalSite")} ↗
                  </a>
                </li>
              )}
              {profile.links.map((link) => (
                <li key={link.id}>
                  <a href={link.url} target="_blank" rel="noopener noreferrer">
                    {link.label || link.kind} ↗
                  </a>
                </li>
              ))}
            </ul>
          </aside>
        ) : null}
      </header>

      <nav
        className={styles.profileHubTabs}
        aria-label="Person profile sections"
      >
        {(
          [
            { key: "overview", label: "Overview" },
            { key: "works", label: `Works (${profile.credits.length})` },
            { key: "upcoming", label: `Upcoming (${upcoming.length})` },
            { key: "activity", label: `Activity (${recentActivity.length})` },
            { key: "metadata", label: "Metadata" },
          ] as Array<{ key: ProfileTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setProfileTab(tab.key)}
            className={`${styles.mediaTab} ${profileTab === tab.key ? styles.mediaTabActive : ""}`}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {profileTab === "overview" && (
        <div className={styles.overviewGrid}>
          <section className={styles.profileSection}>
            <div className={styles.sectionHeaderRow}>
              <h2 className={styles.profileSectionTitle}>Upcoming</h2>
              <Button
                type="button"
                onClick={triggerActivityRefresh}
                disabled={activityRefreshState === "refreshing"}
              >
                <Icon icon={UiRefreshIcon} size="sm" />
                <span>
                  {activityRefreshState === "refreshing"
                    ? "Refreshing…"
                    : activityRefreshState === "throttled"
                      ? "Recently checked"
                      : "Refresh activity"}
                </span>
              </Button>
            </div>
            {upcoming.length === 0 ? (
              <p className={styles.empty}>
                No upcoming works or events cached.
              </p>
            ) : (
              <ul className={styles.activityList}>
                {upcoming.slice(0, 4).map((item) => (
                  <li key={item.id} className={styles.activityCard}>
                    <div className={styles.activityDateBadge}>
                      {formatActivityDate(item)}
                    </div>
                    <div className={styles.activityBody}>
                      <strong>{item.title}</strong>
                      <div className={styles.activityMeta}>
                        {item.activityType.replace(/_/g, " ")} ·{" "}
                        {item.sourceKey}
                        {item.status !== "confirmed" && ` · ${item.status}`}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.profileSection}>
            <h2 className={styles.profileSectionTitle}>In your library</h2>
            {groupedTabs.length === 0 ? (
              <p className={styles.empty}>
                No accessible works in your library.
              </p>
            ) : (
              <div className={styles.librarySummaryChips}>
                {groupedTabs.map(({ key, count }) => (
                  <button
                    key={key}
                    type="button"
                    className={styles.filterChip}
                    onClick={() => {
                      setActiveMediaTab(key);
                      setProfileTab("works");
                    }}
                  >
                    {t(TAB_LABEL_KEYS[key])} ({count})
                  </button>
                ))}
              </div>
            )}

            {recentActivity.length > 0 && (
              <>
                <h2 className={styles.profileSectionTitle}>Recent activity</h2>
                <ul className={styles.activityList}>
                  {recentActivity.slice(0, 3).map((item) => (
                    <li key={item.id} className={styles.activityCard}>
                      <div className={styles.activityBody}>
                        {item.url ? (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {item.title} ↗
                          </a>
                        ) : (
                          <strong>{item.title}</strong>
                        )}
                        <div className={styles.activityMeta}>
                          {item.sourceKey} · {formatActivityDate(item)}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      )}

      {profileTab === "works" && (
        <section className={styles.profileSection}>
          {groupedTabs.length === 0 ? (
            <p className={styles.empty}>No accessible works in your library.</p>
          ) : (
            <>
              <div className={styles.mediaTabs}>
                {groupedTabs.map(({ key, count }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveMediaTab(key)}
                    className={`${styles.mediaTab} ${activeMediaTab === key ? styles.mediaTabActive : ""}`}
                  >
                    {t(TAB_LABEL_KEYS[key])} ({count})
                  </button>
                ))}
              </div>

              {activeMediaTab && (
                <div>
                  {lastPublished.length > 0 && (
                    <WorksSection title={t("lastPublishedTitle")}>
                      <CreditRail credits={lastPublished} showDate />
                    </WorksSection>
                  )}
                  {seriesGroupsSorted.map((series) => (
                    <WorksSection key={series.name} title={series.name}>
                      <CreditRail credits={series.credits} />
                    </WorksSection>
                  ))}
                  {otherWorks.length > 0 && (
                    <WorksSection title={t("otherWorksTitle")}>
                      <CreditRail credits={otherWorks} />
                    </WorksSection>
                  )}
                  <WorksSection title={t("allWorksTitle")}>
                    <CreditGrid credits={activeCredits} />
                  </WorksSection>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {profileTab === "upcoming" && (
        <section className={styles.profileSection}>
          <div className={styles.sectionHeaderRow}>
            <h2 className={styles.profileSectionTitle}>
              Upcoming releases & events
            </h2>
            <Button
              type="button"
              onClick={triggerActivityRefresh}
              disabled={activityRefreshState === "refreshing"}
            >
              <Icon icon={UiRefreshIcon} size="sm" />
              <span>Refresh activity</span>
            </Button>
          </div>
          {upcoming.length === 0 ? (
            <p className={styles.empty}>
              No upcoming releases or public appearances cached yet.
            </p>
          ) : (
            <ul className={styles.activityList}>
              {upcoming.map((item) => (
                <li key={item.id} className={styles.activityCard}>
                  <div className={styles.activityDateBadge}>
                    {formatActivityDate(item)}
                  </div>
                  <div className={styles.activityBody}>
                    <strong>{item.title}</strong>
                    <div className={styles.activityMeta}>
                      {item.activityType.replace(/_/g, " ")}
                      {item.mediaDomain ? ` · ${item.mediaDomain}` : ""}
                      {item.location ? ` · ${item.location}` : ""}
                      {` · ${item.status}`}
                      {` · ${item.sourceKey}`}
                    </div>
                    {item.summary && (
                      <p className={styles.activitySummary}>{item.summary}</p>
                    )}
                  </div>
                  <div className={styles.activityActions}>
                    {item.kind === "external_release" ? (
                      <Button
                        type="button"
                        variant={item.wishlisted ? "primary" : "default"}
                        onClick={() => void toggleReleaseWishlist(item)}
                      >
                        {item.wishlisted ? "Wishlisted" : "Wishlist"}
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant={item.addedToCalendar ? "primary" : "default"}
                        onClick={() => void toggleCalendarPin(item)}
                      >
                        <span>
                          {item.addedToCalendar
                            ? "In Calendar"
                            : "Add to Calendar"}
                        </span>
                      </Button>
                    )}
                    {item.url && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={styles.externalLinkBtn}
                      >
                        Official link ↗
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {profileTab === "activity" && (
        <section className={styles.profileSection}>
          <h2 className={styles.profileSectionTitle}>
            Announcements & RSS activity
          </h2>
          {recentActivity.length === 0 ? (
            <p className={styles.empty}>
              No announcements or RSS entries cached yet.
            </p>
          ) : (
            <ul className={styles.activityList}>
              {recentActivity.map((item) => (
                <li key={item.id} className={styles.activityCard}>
                  <div className={styles.activityBody}>
                    {item.url ? (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {item.title} ↗
                      </a>
                    ) : (
                      <strong>{item.title}</strong>
                    )}
                    <div className={styles.activityMeta}>
                      {item.sourceKey} · {formatActivityDate(item)}
                    </div>
                    {item.summary && (
                      <p className={styles.activitySummary}>{item.summary}</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}

          <h3 className={styles.worksSectionTitle}>Activity & RSS sources</h3>
          {sources.length > 0 && (
            <ul className={styles.relationshipList}>
              {sources.map((src) => (
                <li key={src.id} className={styles.relationshipRow}>
                  <a href={src.url} target="_blank" rel="noopener noreferrer">
                    {src.label || src.url} ↗
                  </a>
                  <span className={styles.relationshipType}>
                    {src.sourceKind}
                    {src.lastError ? ` · ${src.lastError}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          )}

          <form onSubmit={handleAddSource} className={styles.addSourceForm}>
            <Select
              aria-label="Source kind"
              value={newSourceKind}
              onChange={(e) => setNewSourceKind(e.target.value)}
            >
              <option value="rss">RSS / Atom feed</option>
              <option value="website">Official website</option>
              <option value="substack">Substack</option>
              <option value="youtube_rss">YouTube channel RSS</option>
              <option value="bluesky_rss">Bluesky RSS</option>
              <option value="mastodon_rss">Mastodon RSS</option>
              <option value="eventbrite_link">Eventbrite link</option>
              <option value="ticketmaster_link">Ticketmaster link</option>
            </Select>
            <Input
              type="url"
              required
              placeholder="https://…"
              value={newSourceUrl}
              onChange={(e) => setNewSourceUrl(e.target.value)}
              aria-label="Source URL"
            />
            <Input
              type="text"
              placeholder="Label (optional)"
              value={newSourceLabel}
              onChange={(e) => setNewSourceLabel(e.target.value)}
              aria-label="Source label"
            />
            <Button type="submit">Add source</Button>
          </form>
          {sourceError && <Notice tone="danger">{sourceError}</Notice>}
        </section>
      )}

      {profileTab === "metadata" && (
        <section className={styles.profileSection}>
          <h2 className={styles.profileSectionTitle}>Identity & provenance</h2>
          <p className={styles.activityMeta}>
            Enrichment status: {profile.enrichment?.status ?? "idle"}
            {profile.enrichment?.lastCheckedAt
              ? ` · Last checked ${formatReleaseDate(profile.enrichment.lastCheckedAt.slice(0, 10))}`
              : ""}
          </p>
          {profile.alternateNames.length > 0 && (
            <p className={styles.activityMeta}>
              Also known as: {profile.alternateNames.join(", ")}
            </p>
          )}
          {canEditPeople && (
            <div className={styles.profileTopActions}>
              <ButtonLink to={peopleEditPath(slug)}>
                <Icon icon={UiPenIcon} size="sm" />
                <span>Open metadata & identity matrix</span>
              </ButtonLink>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
