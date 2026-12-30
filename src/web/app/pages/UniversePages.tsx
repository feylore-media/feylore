import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { PenIcon } from "@solar-icons/react/outline/pen";
import type {
  UniverseCardAspect,
  UniverseDirectoryCard,
  UniverseMapPublic,
  UniverseOverviewResponse,
  UniverseOverviewSectionConfig,
  UniverseTab,
} from "@shared/universes";
import type { ShelfWorkSummary } from "@shared/shelves";
import { Button, Input } from "../../components/primitives";
import { EmptyState, LoadingState } from "../../components/states";
import {
  CompactMenuItem,
  OverflowMenu,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
} from "../../components/ui";
import { ProgressBar } from "../../components/ui/ProgressBar";
import { useLibraryLayoutPreference } from "../../hooks/useLibraryViewDefaults";
import {
  LibraryLayoutControl,
  LibrarySearch,
  LibraryToolbar,
} from "../../components/ui/LibraryToolbar";
import { useAccountApi } from "../useAccountApi";
import { useAuth } from "../auth-context";
import { accountQueryScope } from "../../query/query-keys";
import { ShelfDetailPage } from "./ShelfDetailPage";
import { ShelfOrdersPanel } from "../components/shelves/ShelfOrdersPanel";
import { UniverseManagementPanel } from "../../components/universes/UniverseManagementPanel";
import { UniverseWorldTab } from "../../components/universes/UniverseWorldTab";
import { UniverseCommunityTab } from "../../components/universes/UniverseCommunityTab";
import { UniversePortabilityModal } from "../../components/universes/UniversePortabilityModal";
import { MapViewerModal } from "../../components/universes/MapViewerModal";
import { Icon } from "../../components/icons/Icon";
import { MediaTypeIcon } from "../../components/universes/MediaTypeIcon";
import pageStyles from "./pages.module.css";
import styles from "../../components/universes/universes.module.css";

function workAspectClass(aspect: UniverseCardAspect, subjectType?: string) {
  if (aspect === "landscape") return styles.workArtLandscape;
  if (aspect === "square") return styles.workArtSquare;
  if (aspect === "portrait") return styles.workArtPortrait;
  if (
    subjectType === "album" ||
    subjectType === "podcast" ||
    subjectType === "audiobook"
  ) {
    return styles.workArtSquare;
  }
  return styles.workArtPortrait;
}

function WorkCard({
  work,
  aspect,
  caption,
}: {
  work: ShelfWorkSummary;
  aspect: UniverseCardAspect;
  caption?: string;
}) {
  return (
    <Link to={work.href ?? "#"} className={styles.workCard}>
      <div className={workAspectClass(aspect, work.subjectType)}>
        {work.coverFileId ? (
          <img
            src={`/api/v1/files/${work.coverFileId}/content`}
            alt={work.title}
            className={styles.workArtImg}
            loading="lazy"
          />
        ) : (
          <span className={styles.workArtFallback}>
            {work.title.slice(0, 1).toUpperCase()}
          </span>
        )}
      </div>
      <div className={styles.workBody}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
          <MediaTypeIcon subjectType={work.subjectType} />
          <span className={styles.workTitle}>{work.title}</span>
        </div>
        {caption && <span className={styles.workMeta}>{caption}</span>}
        {work.creatorNames && work.creatorNames.length > 0 && (
          <span className={styles.workMeta}>
            {work.creatorNames.join(", ")}
          </span>
        )}
      </div>
    </Link>
  );
}

export function UniversesPage() {
  const { t } = useTranslation(["universes", "shelves"]);
  const { user, loading: authLoading } = useAuth();
  const api = useAccountApi();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [layout, setLayout] = useLibraryLayoutPreference("grid");
  const [search, setSearch] = useState("");
  const [cursor, setCursor] = useState<string | undefined>();
  const [cursorHistory, setCursorHistory] = useState<Array<string | undefined>>(
    [],
  );
  const [importOpen, setImportOpen] = useState(false);

  const account = user ? accountQueryScope(user) : null;
  const query = useQuery({
    queryKey: ["universe-directory-rich", account, search, cursor],
    enabled: !authLoading && !!account,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ limit: "30" });
      if (search.trim()) params.set("q", search.trim());
      if (cursor) params.set("cursor", cursor);
      return api<{
        data: { items: UniverseDirectoryCard[]; nextCursor: string | null };
      }>(`/universes/directory?${params}`, { signal });
    },
  });

  const cards = query.data?.data.items ?? [];

  if (authLoading || query.isPending) return <LoadingState />;
  if (query.isError) {
    return <p role="alert">{t("shelves:universesLoadError")}</p>;
  }

  return (
    <div className={pageStyles.page}>
      <h1>{t("universes:title")}</h1>
      <p className={pageStyles.lead}>{t("universes:lead")}</p>
      <LibraryToolbar>
        <LibrarySearch>
          <Input
            type="search"
            value={search}
            placeholder={t("universes:searchPlaceholder")}
            aria-label={t("universes:searchPlaceholder")}
            onChange={(event) => {
              setSearch(event.target.value);
              setCursor(undefined);
              setCursorHistory([]);
            }}
          />
        </LibrarySearch>
        <Link to="/shelves/new?kind=universe">
          <Button variant="primary">{t("universes:createUniverse")}</Button>
        </Link>
        <OverflowMenu label={t("universes:manageMenu")}>
          <CompactMenuItem onClick={() => setImportOpen(true)}>
            {t("universes:importYaml")}
          </CompactMenuItem>
        </OverflowMenu>
        <LibraryLayoutControl
          value={layout}
          onChange={setLayout}
          gridLabel={t("shelves:gridView")}
          listLabel={t("shelves:listView")}
        />
      </LibraryToolbar>

      {cards.length ? (
        <div
          className={
            layout === "list" ? styles.sectionConfigList : styles.directoryGrid
          }
        >
          {cards.map((card) => {
            const bannerSrc = card.heroFileId
              ? `/api/v1/universes/assets/${card.heroFileId}`
              : card.shelf.artworkFileId
                ? `/api/v1/files/${card.shelf.artworkFileId}/content`
                : null;
            return (
              <Link
                key={card.shelf.id}
                to={`/universes/${card.shelf.id}`}
                className={styles.directoryCard}
                style={
                  card.accentColor
                    ? ({
                        "--card-accent": card.accentColor,
                      } as React.CSSProperties)
                    : undefined
                }
              >
                {layout !== "list" && (
                  <div className={styles.directoryCardBanner}>
                    {bannerSrc && (
                      <img
                        src={bannerSrc}
                        alt=""
                        className={styles.directoryCardBannerImg}
                        loading="lazy"
                      />
                    )}
                    {card.emblemFileId && (
                      <img
                        src={`/api/v1/universes/assets/${card.emblemFileId}`}
                        alt=""
                        className={styles.directoryCardEmblem}
                        loading="lazy"
                      />
                    )}
                  </div>
                )}
                <div className={styles.directoryCardBody}>
                  <h2 className={styles.directoryCardTitle}>
                    {card.shelf.name}
                  </h2>
                  {(card.tagline || card.shelf.description) && (
                    <p className={styles.directoryCardTagline}>
                      {card.tagline || card.shelf.description}
                    </p>
                  )}
                  <div className={styles.directoryCardCounts}>
                    <span>
                      {t("universes:itemsCount", { count: card.itemCount })}
                    </span>
                    {card.subShelfCount > 0 && (
                      <span>
                        ·{" "}
                        {t("universes:subShelvesCount", {
                          count: card.subShelfCount,
                        })}
                      </span>
                    )}
                    {card.orderCount > 0 && (
                      <span>
                        ·{" "}
                        {t("universes:ordersCount", {
                          count: card.orderCount,
                        })}
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      ) : (
        <EmptyState
          titleKey="emptyTitle"
          detailKey="emptyDetail"
          ns="universes"
        />
      )}

      <div className={pageStyles.pagination}>
        {cursor && (
          <Button
            onClick={() => {
              setCursor(cursorHistory.at(-1));
              setCursorHistory((history) => history.slice(0, -1));
            }}
          >
            {t("shelves:previousPage")}
          </Button>
        )}
        {query.data?.data.nextCursor && (
          <Button
            onClick={() => {
              setCursorHistory((history) => [...history, cursor]);
              setCursor(query.data!.data.nextCursor ?? undefined);
            }}
          >
            {t("shelves:nextPage")}
          </Button>
        )}
      </div>

      <UniversePortabilityModal
        open={importOpen}
        mode="import"
        onClose={() => setImportOpen(false)}
        onImported={(newId) => {
          void queryClient.invalidateQueries({
            queryKey: ["universe-directory-rich"],
          });
          navigate(`/universes/${newId}`);
        }}
      />
    </div>
  );
}

export function UniverseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useTranslation(["universes", "shelves"]);
  const { user, loading: authLoading } = useAuth();
  const api = useAccountApi();
  const queryClient = useQueryClient();

  const [manageOpen, setManageOpen] = useState(false);
  const [portabilityMode, setPortabilityMode] = useState<
    "import" | "export" | null
  >(null);
  const [activeMap, setActiveMap] = useState<UniverseMapPublic | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | undefined>();

  const account = user ? accountQueryScope(user) : null;
  const overviewQuery = useQuery({
    queryKey: ["universe-overview", account, id],
    enabled: !authLoading && !!account && !!id,
    queryFn: async ({ signal }) =>
      api<{ data: UniverseOverviewResponse }>(`/universes/${id}/overview`, {
        signal,
      }),
  });

  const overview = overviewQuery.data?.data;
  const visibleTabs = overview?.tabs.filter((tab) => tab.visible) ?? [];
  const requestedTab = searchParams.get("tab") as UniverseTab | null;
  const [activeTab, setActiveTab] = useState<UniverseTab>(
    requestedTab ?? "overview",
  );

  useEffect(() => {
    if (!overview) return;
    if (
      requestedTab &&
      visibleTabs.some((tItem) => tItem.tab === requestedTab)
    ) {
      setActiveTab(requestedTab);
      return;
    }
    const defaultTab = overview.profile.defaultTab;
    if (visibleTabs.some((tItem) => tItem.tab === defaultTab)) {
      setActiveTab(defaultTab);
    } else if (visibleTabs[0]) {
      setActiveTab(visibleTabs[0].tab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview?.shelf.id, requestedTab]);

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({
      queryKey: ["universe-overview", account, id],
    });
  }, [queryClient, account, id]);

  if (authLoading || overviewQuery.isPending) return <LoadingState />;
  if (overviewQuery.isError || !overview || !id) {
    return (
      <div className={pageStyles.page}>
        <p role="alert">{t("universes:loadError")}</p>
        <Link to="/universes">{t("universes:backToUniverses")}</Link>
      </div>
    );
  }

  const { shelf, profile } = overview;
  const heroSrc = profile.heroFileId
    ? `/api/v1/universes/assets/${profile.heroFileId}`
    : shelf.artworkFileId
      ? `/api/v1/files/${shelf.artworkFileId}/content`
      : null;

  const renderSection = (section: UniverseOverviewSectionConfig) => {
    if (!section.enabled) return null;
    const title = section.title || t(`universes:sections.${section.type}`);
    const rowClass =
      section.style === "grid"
        ? styles.cardGrid
        : section.cardAspect === "landscape"
          ? `${styles.horizontalRow} ${styles.horizontalRowWide}`
          : styles.horizontalRow;

    switch (section.type) {
      case "continue":
        if (!overview.continueItems.length) return null;
        return (
          <section key={section.id} className={styles.section}>
            <h2 className={styles.sectionTitle}>{title}</h2>
            <div className={rowClass}>
              {overview.continueItems.slice(0, section.maxItems).map((item) => (
                <Link
                  key={`${item.subjectType}:${item.subjectId}`}
                  to={item.href}
                  className={styles.workCard}
                >
                  <div
                    className={workAspectClass(
                      section.cardAspect,
                      item.subjectType,
                    )}
                  >
                    {item.artworkFileId ? (
                      <img
                        src={`/api/v1/files/${item.artworkFileId}/content`}
                        alt={item.title}
                        className={styles.workArtImg}
                        loading="lazy"
                      />
                    ) : (
                      <span className={styles.workArtFallback}>
                        {item.title.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className={styles.workBody}>
                    <span className={styles.workTitle}>{item.title}</span>
                    {item.progressPercent !== null && (
                      <ProgressBar
                        value={item.progressPercent}
                        label={item.title}
                      />
                    )}
                    <span className={styles.workMeta}>
                      {item.progressLabel ?? item.subjectType}
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        );

      case "featured_media": {
        if (!overview.featuredItems.length) return null;
        const featured = overview.featuredItems.slice(0, section.maxItems);
        if (section.style === "spotlight") {
          const [lead, ...rest] = featured;
          if (!lead) return null;
          const leadArtClass =
            lead.aspectRatio === "landscape"
              ? `${styles.spotlightLeadArt} ${styles.spotlightLeadArtLandscape}`
              : lead.aspectRatio === "square" ||
                  lead.subjectType === "album" ||
                  lead.subjectType === "podcast"
                ? `${styles.spotlightLeadArt} ${styles.spotlightLeadArtSquare}`
                : styles.spotlightLeadArt;
          return (
            <section key={section.id} className={styles.section}>
              <h2 className={styles.sectionTitle}>{title}</h2>
              <div className={styles.spotlightGrid}>
                <Link to={lead.href ?? "#"} className={styles.spotlightLead}>
                  <div className={leadArtClass}>
                    {lead.coverFileId ? (
                      <img
                        src={`/api/v1/files/${lead.coverFileId}/content`}
                        alt={lead.title}
                        className={styles.workArtImg}
                        loading="lazy"
                      />
                    ) : (
                      <span className={styles.workArtFallback}>
                        {lead.title.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className={styles.spotlightLeadBody}>
                    <div className={styles.heroMetaRow}>
                      <MediaTypeIcon subjectType={lead.subjectType} />
                      <h3 className={styles.spotlightLeadTitle}>
                        {lead.title}
                      </h3>
                    </div>
                    {lead.creatorNames && lead.creatorNames.length > 0 && (
                      <span className={styles.workMeta}>
                        {lead.creatorNames.join(", ")}
                      </span>
                    )}
                    {lead.caption && (
                      <p className={styles.spotlightCaption}>{lead.caption}</p>
                    )}
                  </div>
                </Link>
                {rest.length > 0 && (
                  <div className={styles.spotlightRail}>
                    {rest.slice(0, 4).map((item) => (
                      <Link
                        key={`${item.subjectType}:${item.subjectId}`}
                        to={item.href ?? "#"}
                        className={styles.spotlightRailCard}
                      >
                        <div className={styles.spotlightRailThumb}>
                          {item.coverFileId ? (
                            <img
                              src={`/api/v1/files/${item.coverFileId}/content`}
                              alt={item.title}
                              className={styles.workArtImg}
                              loading="lazy"
                            />
                          ) : (
                            <span className={styles.workArtFallback}>
                              {item.title.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className={styles.workBody}>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: "0.35rem",
                            }}
                          >
                            <MediaTypeIcon subjectType={item.subjectType} />
                            <span className={styles.workTitle}>
                              {item.title}
                            </span>
                          </div>
                          {item.creatorNames &&
                            item.creatorNames.length > 0 && (
                              <span className={styles.workMeta}>
                                {item.creatorNames.join(", ")}
                              </span>
                            )}
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </section>
          );
        }
        return (
          <section key={section.id} className={styles.section}>
            <h2 className={styles.sectionTitle}>{title}</h2>
            <div className={rowClass}>
              {featured.map((item) => (
                <WorkCard
                  key={`${item.subjectType}:${item.subjectId}`}
                  work={item}
                  aspect={item.aspectRatio}
                  caption={item.caption}
                />
              ))}
            </div>
          </section>
        );
      }

      case "featured_shelves":
        if (!overview.featuredShelves.length) return null;
        return (
          <section key={section.id} className={styles.section}>
            <h2 className={styles.sectionTitle}>{title}</h2>
            <div className={styles.shelfDestinationGrid}>
              {overview.featuredShelves
                .slice(0, section.maxItems)
                .map((sub) => (
                  <Link
                    key={sub.id}
                    to={
                      sub.kind === "universe"
                        ? `/universes/${sub.id}`
                        : `/shelves/${sub.id}`
                    }
                    className={styles.shelfDestinationCard}
                  >
                    <div className={styles.shelfDestinationArt}>
                      {sub.artworkFileId && (
                        <img
                          src={`/api/v1/files/${sub.artworkFileId}/content`}
                          alt=""
                          className={styles.shelfDestinationArtImg}
                          loading="lazy"
                        />
                      )}
                      <div className={styles.shelfDestinationScrim} />
                      <span className={styles.shelfDestinationBadge}>
                        {t("universes:itemsCount", { count: sub.itemCount })}
                      </span>
                    </div>
                    <div className={styles.shelfDestinationBody}>
                      <strong>{sub.name}</strong>
                      {sub.description && (
                        <span className={styles.workMeta}>
                          {sub.description}
                        </span>
                      )}
                    </div>
                  </Link>
                ))}
            </div>
          </section>
        );

      case "thematic_rows":
        if (!overview.thematicRows.length) return null;
        return (
          <div key={section.id} className={styles.overviewStack}>
            {overview.thematicRows.map((row) => (
              <section key={row.shelfId} className={styles.section}>
                <div className={styles.sectionHeader}>
                  <div>
                    <h2 className={styles.sectionTitle}>{row.name}</h2>
                    {row.description && (
                      <p className={styles.sectionSubtitle}>
                        {row.description}
                      </p>
                    )}
                  </div>
                  <Link
                    to={
                      row.kind === "universe"
                        ? `/universes/${row.shelfId}`
                        : `/shelves/${row.shelfId}`
                    }
                    className={styles.heroBackLink}
                  >
                    View all ({row.itemCount})
                  </Link>
                </div>
                <div className={styles.horizontalRow}>
                  {row.items.slice(0, section.maxItems).map((work) => (
                    <WorkCard
                      key={`${work.subjectType}:${work.subjectId}`}
                      work={work}
                      aspect={section.cardAspect}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        );

      case "recommended_orders":
        if (!overview.recommendedOrders.length) return null;
        return (
          <section key={section.id} className={styles.section}>
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>{title}</h2>
              <Button
                type="button"
                size="sm"
                onClick={() => setActiveTab("orders")}
              >
                All orders
              </Button>
            </div>
            <div className={styles.cardGrid}>
              {overview.recommendedOrders
                .slice(0, section.maxItems)
                .map((order) => {
                  const pct =
                    order.requiredEntries > 0
                      ? Math.round(
                          (order.completedEntries / order.requiredEntries) *
                            100,
                        )
                      : 0;
                  return (
                    <article key={order.id} className={styles.orderCard}>
                      <div className={styles.heroTopRow}>
                        <strong>{order.name}</strong>
                        <Tag>{order.type}</Tag>
                      </div>
                      {order.description && (
                        <p className={styles.workMeta}>{order.description}</p>
                      )}
                      <ProgressBar value={pct} label={order.name} />
                      <span className={styles.workMeta}>
                        {t("universes:order.progressSummary", {
                          completed: order.completedEntries,
                          required: order.requiredEntries,
                          percent: pct,
                        })}
                      </span>
                      {order.nextEntry && (
                        <span className={styles.workMeta}>
                          {t("universes:order.nextUp", {
                            title: order.nextEntry.title,
                          })}
                        </span>
                      )}
                      <div>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => {
                            setSelectedOrderId(order.id);
                            setActiveTab("orders");
                          }}
                        >
                          Open order
                        </Button>
                      </div>
                    </article>
                  );
                })}
            </div>
          </section>
        );

      case "world_maps":
        if (!overview.maps.length) return null;
        return (
          <section key={section.id} className={styles.section}>
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>{title}</h2>
              <Button
                type="button"
                size="sm"
                onClick={() => setActiveTab("world")}
              >
                Explore world
              </Button>
            </div>
            <div className={styles.cardGrid}>
              {overview.maps.slice(0, section.maxItems).map((map) => (
                <article key={map.id} className={styles.mapCard}>
                  {map.fileId && !map.spoilerNote && (
                    <button
                      type="button"
                      className={styles.mapCardThumb}
                      onClick={() => setActiveMap(map)}
                    >
                      <img
                        src={`/api/v1/universes/assets/${map.fileId}`}
                        alt={map.name}
                        loading="lazy"
                      />
                    </button>
                  )}
                  <div className={styles.mapCardBody}>
                    <strong>{map.name}</strong>
                    <div className={styles.heroMetaRow}>
                      <Tag>{map.mapType.replace("_", " ")}</Tag>
                      {map.region && <Tag>{map.region}</Tag>}
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        map.spoilerNote
                          ? setActiveTab("world")
                          : setActiveMap(map)
                      }
                    >
                      {t("universes:world.openMap")}
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        );

      case "soundtracks":
        if (!overview.soundtracks.length) return null;
        return (
          <section key={section.id} className={styles.section}>
            <h2 className={styles.sectionTitle}>{title}</h2>
            <div className={styles.cardGrid}>
              {overview.soundtracks.slice(0, section.maxItems).map((pl) => (
                <article key={pl.id} className={styles.resourceCard}>
                  <div className={styles.heroTopRow}>
                    {pl.external ? (
                      <a
                        href={pl.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ fontWeight: 600 }}
                      >
                        {pl.name}
                      </a>
                    ) : (
                      <Link to={pl.href} style={{ fontWeight: 600 }}>
                        {pl.name}
                      </Link>
                    )}
                    <Tag>
                      {pl.external
                        ? "Soundtrack link"
                        : `${pl.trackCount ?? 0} tracks`}
                    </Tag>
                  </div>
                  {pl.description && (
                    <span className={styles.workMeta}>{pl.description}</span>
                  )}
                </article>
              ))}
            </div>
          </section>
        );

      case "upcoming_releases":
        if (!overview.upcomingReleases.length) return null;
        return (
          <section key={section.id} className={styles.section}>
            <h2 className={styles.sectionTitle}>{title}</h2>
            <div className={styles.horizontalRow}>
              {overview.upcomingReleases
                .slice(0, section.maxItems)
                .map((up) => (
                  <Link key={up.id} to={up.href} className={styles.workCard}>
                    <div className={styles.workArtPortrait}>
                      {up.artworkFileId ? (
                        <img
                          src={`/api/v1/files/${up.artworkFileId}/content`}
                          alt={up.title}
                          className={styles.workArtImg}
                          loading="lazy"
                        />
                      ) : (
                        <span className={styles.workArtFallback}>
                          {up.title.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className={styles.workBody}>
                      <span className={styles.workTitle}>{up.title}</span>
                      <span className={styles.workMeta}>{up.releaseLabel}</span>
                      <span className={styles.workMeta}>{up.reason}</span>
                    </div>
                  </Link>
                ))}
            </div>
          </section>
        );

      case "lore_resources":
        if (!overview.resources.length) return null;
        return (
          <section key={section.id} className={styles.section}>
            <h2 className={styles.sectionTitle}>{title}</h2>
            <div className={styles.cardGrid}>
              {overview.resources.slice(0, section.maxItems).map((res) => (
                <article key={res.id} className={styles.resourceCard}>
                  <div className={styles.heroTopRow}>
                    <a
                      href={res.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ fontWeight: 600 }}
                    >
                      {res.name}
                    </a>
                    <Tag>{res.resourceType}</Tag>
                  </div>
                  {res.description && (
                    <span className={styles.workMeta}>{res.description}</span>
                  )}
                </article>
              ))}
            </div>
          </section>
        );

      case "community_highlights":
        if (!overview.communityHighlights.length) return null;
        return (
          <section key={section.id} className={styles.section}>
            <div className={styles.sectionHeader}>
              <h2 className={styles.sectionTitle}>{title}</h2>
              <Button
                type="button"
                size="sm"
                onClick={() => setActiveTab("community")}
              >
                Open community
              </Button>
            </div>
            <div className={styles.cardGrid}>
              {overview.communityHighlights
                .slice(0, section.maxItems)
                .map((c) => (
                  <article key={c.id} className={styles.contributionCard}>
                    <div className={styles.heroTopRow}>
                      <Tag>{t(`universes:community.kinds.${c.kind}`)}</Tag>
                      <span className={styles.workMeta}>
                        {c.authorDisplayName}
                      </span>
                    </div>
                    {c.title && <strong>{c.title}</strong>}
                    {c.spoilerHiddenByProgress ? (
                      <span className={styles.workMeta}>
                        {c.spoilerWarning ||
                          t("universes:community.spoilerHidden")}
                      </span>
                    ) : c.kind === "quote" ? (
                      <blockquote className={styles.quoteBlock}>
                        {c.body}
                      </blockquote>
                    ) : (
                      <p style={{ margin: 0 }}>{c.body}</p>
                    )}
                  </article>
                ))}
            </div>
          </section>
        );

      default:
        return null;
    }
  };

  const renderedOverviewSections = profile.overviewConfig.sections
    .map(renderSection)
    .filter(Boolean);

  return (
    <div
      className={`${pageStyles.page} ${styles.universePage}`}
      style={
        profile.accentColor
          ? ({
              "--universe-accent": profile.accentColor,
            } as React.CSSProperties)
          : undefined
      }
    >
      {/* Immersive Hero Banner */}
      <header
        className={[
          styles.hero,
          heroSrc ? styles.heroWithArtwork : "",
          profile.overviewConfig.heroStyle === "compact" ||
          activeTab !== "overview"
            ? styles.heroCompact
            : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        <div className={styles.heroAccentBar} />
        {heroSrc && (
          <img src={heroSrc} alt="" className={styles.heroBackdrop} />
        )}
        <div className={styles.heroScrim} />
        <div className={styles.heroContent}>
          <div className={styles.heroTopRow}>
            <Link to="/universes" className={styles.heroBackLink}>
              ← {t("universes:backToUniverses")}
            </Link>
            <div className={styles.heroActions}>
              {overview.canEdit && (
                <Button
                  type="button"
                  size="sm"
                  aria-label={t("universes:customize")}
                  title={t("universes:customize")}
                  onClick={() => setManageOpen(true)}
                >
                  <Icon icon={PenIcon} size="sm" />
                </Button>
              )}
              <OverflowMenu label={t("universes:manageMenu")}>
                {overview.canEdit && (
                  <CompactMenuItem onClick={() => setPortabilityMode("import")}>
                    {t("universes:importYaml")}
                  </CompactMenuItem>
                )}
                <CompactMenuItem onClick={() => setPortabilityMode("export")}>
                  {t("universes:exportYaml")}
                </CompactMenuItem>
              </OverflowMenu>
            </div>
          </div>

          <div className={styles.heroIdentity}>
            {profile.emblemFileId && (
              <img
                src={`/api/v1/universes/assets/${profile.emblemFileId}`}
                alt={`${shelf.name} emblem`}
                className={styles.heroEmblem}
              />
            )}
            <div className={styles.heroText}>
              <h1 className={styles.heroTitle}>{shelf.name}</h1>
              {profile.tagline && (
                <p className={styles.heroTagline}>{profile.tagline}</p>
              )}
              {activeTab === "overview" && shelf.description && (
                <p className={styles.heroDescription}>{shelf.description}</p>
              )}
              {activeTab === "overview" && (
                <>
                  <div className={styles.heroMetaRow}>
                    <Tag>
                      {t("universes:itemsCount", {
                        count: overview.totalItemCount,
                      })}
                    </Tag>
                    {overview.featuredShelves.length > 0 && (
                      <Tag>
                        {t("universes:subShelvesCount", {
                          count: overview.featuredShelves.length,
                        })}
                      </Tag>
                    )}
                    {overview.recommendedOrders.length > 0 && (
                      <Tag>
                        {t("universes:ordersCount", {
                          count: overview.recommendedOrders.length,
                        })}
                      </Tag>
                    )}
                  </div>
                  <div className={styles.heroActions}>
                    {overview.continueItems[0] && (
                      <Link to={overview.continueItems[0].href}>
                        <Button type="button" size="sm" variant="primary">
                          {t("universes:continueJourneyAction")}
                        </Button>
                      </Link>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        overview.continueItems[0] ? "default" : "primary"
                      }
                      onClick={() => setActiveTab("collection")}
                    >
                      {t("universes:exploreCollection")}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Progressive-Disclosure Contextual Tabs */}
      <Tabs
        selectedKey={activeTab}
        onSelectionChange={(key) => {
          const next = key as UniverseTab;
          setActiveTab(next);
          setSearchParams(next === "overview" ? {} : { tab: next }, {
            replace: true,
          });
        }}
      >
        <TabList aria-label={t("universes:tabs.ariaLabel")}>
          {visibleTabs.map((tabItem) => (
            <Tab key={tabItem.tab} id={tabItem.tab}>
              {t(`universes:tabs.${tabItem.tab}`)}
              {tabItem.tab !== "overview" && tabItem.count > 0
                ? ` (${tabItem.count})`
                : ""}
            </Tab>
          ))}
        </TabList>

        <TabPanel id="overview">
          {renderedOverviewSections.length > 0 ? (
            <div className={styles.overviewStack}>
              {renderedOverviewSections}
            </div>
          ) : (
            <div className={styles.panelCard}>
              <p className={styles.workMeta}>
                This Universe is ready to explore. Open the Collection tab to
                browse works, or customize presentation sections and add Orders,
                maps, or lore resources.
              </p>
              <div className={styles.heroActions}>
                <Button
                  type="button"
                  variant="primary"
                  onClick={() => setActiveTab("collection")}
                >
                  Open Collection
                </Button>
                {overview.canEdit && (
                  <Button type="button" onClick={() => setManageOpen(true)}>
                    {t("universes:customize")}
                  </Button>
                )}
              </div>
            </div>
          )}
        </TabPanel>

        <TabPanel id="collection">
          <ShelfDetailPage universe embedded />
        </TabPanel>

        <TabPanel id="orders">
          <ShelfOrdersPanel
            shelfId={id}
            canCreate={overview.canEdit}
            initialOrderId={
              selectedOrderId ?? profile.defaultOrderId ?? undefined
            }
          />
        </TabPanel>

        <TabPanel id="world">
          <UniverseWorldTab
            shelfId={id}
            universeName={shelf.name}
            maps={overview.maps}
            resources={overview.resources}
            canEdit={overview.canEdit}
            onChanged={refresh}
          />
        </TabPanel>

        <TabPanel id="community">
          <UniverseCommunityTab
            shelfId={id}
            soundtracks={overview.soundtracks}
            canContribute={overview.canContribute}
            onChanged={refresh}
          />
        </TabPanel>
      </Tabs>

      {overview.canEdit && (
        <UniverseManagementPanel
          open={manageOpen}
          overview={overview}
          onClose={() => setManageOpen(false)}
          onUpdated={refresh}
          onConvertedToShelf={() => navigate(`/shelves/${id}`)}
        />
      )}

      {portabilityMode && (
        <UniversePortabilityModal
          open={true}
          mode={portabilityMode}
          shelfId={id}
          universeName={shelf.name}
          onClose={() => setPortabilityMode(null)}
          onImported={() => {
            void refresh();
          }}
        />
      )}

      <MapViewerModal map={activeMap} onClose={() => setActiveMap(null)} />
    </div>
  );
}
