import { useMemo, useState, type CSSProperties } from "react";
import type { SortDescriptor } from "react-aria-components";
import {
  Button,
  Checkbox,
  Input,
  ProgressBar,
  SearchField,
  SegmentedControl,
  Switch,
} from "../../../components/primitives";
import { EmptyState } from "../../../components/states";
import {
  AvatarGroup,
  Badge,
  ConfirmDialog,
  Counter,
  DataTable,
  Disclosure,
  FilterChip,
  GRID_SCALE_DEFAULT,
  GridScaleControl,
  gridScaleToMinWidth,
  Menu,
  Notice,
  Popover,
  StatusIndicator,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Tag,
  Tooltip,
  type DataTableColumn,
} from "../../../components/ui";
import { AudioItemRow } from "../../../components/ui/AudioItemRow";
import { Icon } from "../../../components/icons/Icon";
import { NavIcon } from "../../../components/icons/NavIcon";
import {
  UiAddIcon,
  UiAdminIcon,
  UiBellIcon,
  UiBookmarkFilledIcon,
  UiBookmarkIcon,
  UiDownloadIcon,
  UiFilterIcon,
  UiFullscreenEnterIcon,
  UiFullscreenExitIcon,
  UiGoalIcon,
  UiGridScaleIcon,
  UiGridViewIcon,
  UiHeartFilledIcon,
  UiHeartIcon,
  UiLiveIcon,
  UiMenuDotsIcon,
  UiOfflineAvailableFilledIcon,
  UiOfflineAvailableIcon,
  UiPauseIcon,
  UiPenIcon,
  UiPlayFilledIcon,
  UiPlayIcon,
  UiQueueIcon,
  UiReadIcon,
  UiRefreshIcon,
  UiSaveIcon,
  UiSearchIcon,
  UiSelectedIcon,
  UiShareIcon,
  UiSortIcon,
  UiStarFilledIcon,
  UiStarIcon,
  UiTrashIcon,
  UiTrendingIcon,
  UiWishlistFilledIcon,
  UiWishlistIcon,
} from "../../../components/icons/ui-icons";
import {
  AnimatedNumber,
  ContinuousShelf,
  MotionSurface,
  SlidingBubbleGroup,
  type MotionProfile,
} from "../../../motion";
import {
  builtInThemes,
  DEFAULT_DARK_THEME_ID,
  DEFAULT_LIGHT_THEME_ID,
  getThemesForAppearance,
  getThemeTokenStyle,
} from "../../../theme/registry";
import {
  ADMIN_SOURCE_ROWS,
  ALBUM_TRACKS,
  REFERENCE_MEDIA,
  TV_EPISODES,
  type AdminJobRow,
  type ReferenceMediaItem,
} from "./reference-fixtures";
import { ReferenceArtwork } from "./ReferenceArtwork";
import styles from "./visual-reference.module.css";

type SurfaceId =
  "home" | "library" | "detail" | "social" | "admin" | "foundations";
type FrameWidth = "wide" | "intermediate" | "narrow";
type UiFontChoice = "inter" | "source-sans";
type DetailDomain = "book" | "album" | "tv";

const UI_FONT_STACKS: Record<UiFontChoice, string> = {
  inter: '"Inter", "Source Sans 3", system-ui, sans-serif',
  "source-sans": '"Source Sans 3", system-ui, sans-serif',
};

const SURFACE_OPTIONS = [
  { value: "home", label: "Home" },
  { value: "library", label: "Library" },
  { value: "detail", label: "Media Detail" },
  { value: "social", label: "Social" },
  { value: "admin", label: "Administration" },
  { value: "foundations", label: "Icons, States & Motion" },
];

const WIDTH_OPTIONS = [
  { value: "wide", label: "Wide · 1320" },
  { value: "intermediate", label: "Intermediate · 860" },
  { value: "narrow", label: "Narrow · 390" },
];

const FONT_OPTIONS = [
  { value: "inter", label: "Inter (Default)" },
  { value: "source-sans", label: "Source Sans 3" },
];

const DATA_OPTIONS = [
  { value: "populated", label: "Populated" },
  { value: "empty", label: "Empty" },
];

const MOTION_PROFILE_OPTIONS = [
  { value: "full", label: "Full" },
  { value: "reduced", label: "Reduced" },
  { value: "off", label: "Off" },
];

const ICON_VOCABULARY = [
  {
    name: "Favorite",
    resting: UiHeartIcon,
    active: UiHeartFilledIcon,
    note: "Outline → Bold",
  },
  {
    name: "Wishlist",
    resting: UiWishlistIcon,
    active: UiWishlistFilledIcon,
    note: "Distinct from Bookmark",
  },
  {
    name: "Bookmark / Save media",
    resting: UiBookmarkIcon,
    active: UiBookmarkFilledIcon,
    note: "Outline → Bold",
  },
  {
    name: "Download action",
    resting: UiDownloadIcon,
    active: null,
    note: "Initiates transfer",
  },
  {
    name: "Offline available",
    resting: UiOfflineAvailableIcon,
    active: UiOfflineAvailableFilledIcon,
    note: "Local copy state",
  },
  {
    name: "Save changes",
    resting: UiSaveIcon,
    active: null,
    note: "Form/settings commit",
  },
  { name: "Edit", resting: UiPenIcon, active: null, note: "Metadata / entry" },
  { name: "Share", resting: UiShareIcon, active: null, note: "Link / circle" },
  {
    name: "Overflow",
    resting: UiMenuDotsIcon,
    active: null,
    note: "Replaces boxy More",
  },
  {
    name: "Filter / Sort",
    resting: UiFilterIcon,
    active: UiSortIcon,
    note: "Utility toolbars",
  },
  {
    name: "View mode / Grid scale",
    resting: UiGridViewIcon,
    active: UiGridScaleIcon,
    note: "Grid, List & Scale slider",
  },
  {
    name: "Fullscreen enter / exit",
    resting: UiFullscreenEnterIcon,
    active: UiFullscreenExitIcon,
    note: "Outward / inward arrows",
  },
  {
    name: "Rating",
    resting: UiStarIcon,
    active: UiStarFilledIcon,
    note: "Outline → Bold",
  },
  {
    name: "Play / Read",
    resting: UiPlayIcon,
    active: UiReadIcon,
    note: "Primary consumption",
  },
  {
    name: "Live / Trends / Goal",
    resting: UiLiveIcon,
    active: UiTrendingIcon,
    note: "Widget markers",
  },
];

export function VisualReferenceStudio() {
  const [activeThemeId, setActiveThemeId] = useState<string>(
    DEFAULT_DARK_THEME_ID,
  );
  const [preferredDarkId, setPreferredDarkId] = useState<string>(
    DEFAULT_DARK_THEME_ID,
  );
  const [preferredLightId] = useState<string>(DEFAULT_LIGHT_THEME_ID);
  const [uiFont, setUiFont] = useState<UiFontChoice>("inter");
  const [frameWidth, setFrameWidth] = useState<FrameWidth>("wide");
  const [surface, setSurface] = useState<SurfaceId>("home");
  const [dataState, setDataState] = useState<"populated" | "empty">(
    "populated",
  );

  // Home interactive widget customization & discovery shelf state
  const [editingWidgets, setEditingWidgets] = useState(false);
  const [discoveryPaused, setDiscoveryPaused] = useState(false);
  const [motionProfile, setMotionProfile] = useState<MotionProfile>("full");

  // Library interactive state
  const [libLayout, setLibLayout] = useState<"grid" | "list">("grid");
  const [gridScale, setGridScale] = useState<number>(GRID_SCALE_DEFAULT);
  const [libQuery, setLibQuery] = useState("");
  const [activeChips, setActiveChips] = useState<string[]>(["Fantasy", "EPUB"]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(["priory", "psalm"]),
  );

  // Media Detail interactive state
  const [detailDomain, setDetailDomain] = useState<DetailDomain>("book");
  const [favorited, setFavorited] = useState(true);
  const [wishlisted, setWishlisted] = useState(false);
  const [bookmarked, setBookmarked] = useState(true);
  const [offlineSaved, setOfflineSaved] = useState(true);
  const [detailDeleteOpen, setDetailDeleteOpen] = useState(false);

  // Social interactive state
  const [statusInput, setStatusInput] = useState("Just one more chapter…");
  const [inviteAccepted, setInviteAccepted] = useState(false);

  // Admin interactive state
  const [adminFilter, setAdminFilter] = useState<string>("all");
  const [adminQuery, setAdminQuery] = useState("");
  const [adminSort, setAdminSort] = useState<SortDescriptor>({
    column: "items",
    direction: "descending",
  });
  const [adminDeleteTarget, setAdminDeleteTarget] =
    useState<AdminJobRow | null>(null);

  // Foundations motion lab state
  const [sampleChecked, setSampleChecked] = useState(true);

  const selectedTheme =
    builtInThemes.find((entry) => entry.id === activeThemeId) ??
    builtInThemes[0];
  const darkThemes = useMemo(() => getThemesForAppearance("dark"), []);
  const lightThemes = useMemo(() => getThemesForAppearance("light"), []);

  const frameStyle: CSSProperties = useMemo(
    () => ({
      ...getThemeTokenStyle(selectedTheme.id),
      "--font-ui": UI_FONT_STACKS[uiFont],
      colorScheme: selectedTheme.appearance === "light" ? "light" : "dark",
    }),
    [selectedTheme, uiFont],
  );

  const handleSelectTheme = (id: string) => {
    setActiveThemeId(id);
    const match = builtInThemes.find((entry) => entry.id === id);
    if (match?.appearance === "dark") {
      setPreferredDarkId(id);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const continueItems = REFERENCE_MEDIA.slice(0, 5);
  const recentItems = REFERENCE_MEDIA.slice(5, 10);
  const recommendationItems = [
    REFERENCE_MEDIA[6],
    REFERENCE_MEDIA[5],
    REFERENCE_MEDIA[8],
  ];

  const bookLibraryItems = useMemo(() => {
    if (dataState === "empty") return [];
    const books = REFERENCE_MEDIA.filter(
      (item) => item.kind === "book" || item.kind === "comic",
    );
    const q = libQuery.trim().toLowerCase();
    return books.filter((item) => {
      if (
        q &&
        !item.title.toLowerCase().includes(q) &&
        !item.creator.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (activeChips.includes("Fantasy") && !item.genres.includes("Fantasy")) {
        return false;
      }
      return true;
    });
  }, [dataState, libQuery, activeChips]);

  const filteredAdminRows = useMemo(() => {
    if (dataState === "empty") return [];
    const q = adminQuery.trim().toLowerCase();
    const list = ADMIN_SOURCE_ROWS.filter((row) => {
      if (adminFilter === "healthy" && row.status !== "completed") return false;
      if (adminFilter === "attention" && row.status !== "paused") return false;
      if (adminFilter === "disabled" && row.status !== "abandoned")
        return false;
      if (
        q &&
        !row.source.toLowerCase().includes(q) &&
        !row.domain.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
    return [...list].sort((a, b) => {
      const dir = adminSort.direction === "ascending" ? 1 : -1;
      if (adminSort.column === "items") return (a.items - b.items) * dir;
      if (adminSort.column === "size") return (a.sizeGb - b.sizeGb) * dir;
      if (adminSort.column === "source")
        return a.source.localeCompare(b.source) * dir;
      return a.domain.localeCompare(b.domain) * dir;
    });
  }, [dataState, adminFilter, adminQuery, adminSort]);

  const adminColumns: DataTableColumn<AdminJobRow>[] = [
    {
      id: "source",
      name: "Storage Volume",
      isRowHeader: true,
      allowsSorting: true,
      render: (row) => (
        <div>
          <strong style={{ fontWeight: 600 }}>{row.source}</strong>
          <div className={styles.circleItemSub}>{row.notes}</div>
        </div>
      ),
    },
    {
      id: "domain",
      name: "Domain",
      allowsSorting: true,
      render: (row) => row.domain,
    },
    {
      id: "mode",
      name: "Access",
      render: (row) => <Tag variant="outline">{row.mode}</Tag>,
    },
    {
      id: "items",
      name: "Works",
      allowsSorting: true,
      render: (row) => (
        <span className={styles.numericCell}>{row.items.toLocaleString()}</span>
      ),
    },
    {
      id: "size",
      name: "Size",
      allowsSorting: true,
      render: (row) => (
        <span className={styles.numericCell}>
          {row.sizeGb >= 1000
            ? `${(row.sizeGb / 1000).toFixed(2)} TB`
            : `${row.sizeGb.toFixed(1)} GB`}
        </span>
      ),
    },
    {
      id: "status",
      name: "Health",
      render: (row) => (
        <StatusIndicator
          label={row.statusLabel}
          role={
            row.status === "completed"
              ? "success"
              : row.status === "paused"
                ? "warning"
                : row.status === "active"
                  ? "info"
                  : "neutral"
          }
          variant="dot"
        />
      ),
    },
    {
      id: "actions",
      name: "Actions",
      render: (row) => (
        <div className={styles.tableActionCell}>
          <Tooltip content={`Scan ${row.source}`}>
            <Button
              size="sm"
              variant="subtle"
              iconOnly
              aria-label={`Scan ${row.source}`}
            >
              <Icon icon={UiRefreshIcon} size="sm" />
            </Button>
          </Tooltip>
          <Menu
            label={`More actions for ${row.source}`}
            variant="icon"
            size="sm"
            items={[
              {
                id: "inspect",
                label: "Inspect paths & rules",
                icon: UiFilterIcon,
              },
              {
                id: "edit",
                label: "Edit scan policy",
                icon: UiPenIcon,
              },
              {
                id: "remove",
                label: "Remove storage source…",
                icon: UiTrashIcon,
                tone: "danger",
                separatorBefore: true,
              },
            ]}
            onAction={(key) => {
              if (key === "remove") setAdminDeleteTarget(row);
            }}
          />
        </div>
      ),
    },
  ];

  const featuredBook = REFERENCE_MEDIA[0];
  const featuredAlbum = REFERENCE_MEDIA[4];
  const featuredTv = REFERENCE_MEDIA[1];

  return (
    <section id="visual-reference" className={styles.studio}>
      <div>
        <h2 className={styles.editorialDisplay}>
          Visual Direction Reference Studio
        </h2>
        <p className={styles.quietSubtle}>
          Real Feylore React Aria components, Solar iconography, categorized
          themes, heterogeneous artwork fixtures, and container-query responsive
          validation. Visual fixtures include illustrative widgets distinct from
          currently shipped backend modules.
        </p>
      </div>

      {/* Sticky Studio Control Bar */}
      <div
        className={styles.controlDock}
        role="region"
        aria-label="Reference controls"
      >
        <div className={styles.controlGroup}>
          <span className={styles.controlLabel}>Theme</span>
          <SegmentedControl
            name="ref-theme"
            aria-label="Reference theme"
            value={activeThemeId}
            onChange={handleSelectTheme}
            options={builtInThemes.map((entry) => ({
              value: entry.id,
              label:
                entry.id === DEFAULT_DARK_THEME_ID
                  ? `${entry.name} (Default)`
                  : entry.name,
            }))}
          />
        </div>

        <div className={styles.controlGroup}>
          <span className={styles.controlLabel}>UI Font</span>
          <SegmentedControl
            name="ref-font"
            aria-label="UI font family"
            value={uiFont}
            onChange={(value) => setUiFont(value as UiFontChoice)}
            options={FONT_OPTIONS}
          />
        </div>

        <div className={styles.controlGroup}>
          <span className={styles.controlLabel}>Width</span>
          <SegmentedControl
            name="ref-width"
            aria-label="Viewport width"
            value={frameWidth}
            onChange={(value) => setFrameWidth(value as FrameWidth)}
            options={WIDTH_OPTIONS}
          />
        </div>

        <div className={styles.controlGroup}>
          <span className={styles.controlLabel}>Motion</span>
          <SegmentedControl
            name="ref-motion-profile"
            aria-label="Motion profile"
            value={motionProfile}
            onChange={(value) => setMotionProfile(value as MotionProfile)}
            options={MOTION_PROFILE_OPTIONS}
          />
        </div>

        <div className={styles.controlGroup}>
          <span className={styles.controlLabel}>State</span>
          <SegmentedControl
            name="ref-data"
            aria-label="Data state"
            value={dataState}
            onChange={(value) => setDataState(value as "populated" | "empty")}
            options={DATA_OPTIONS}
          />
        </div>
      </div>

      {/* Categorized Theme Architecture Status Strip */}
      <div className={styles.systemPairingNote}>
        <span>
          Categories: <strong>{darkThemes.length} Dark</strong> (preferred:{" "}
          <strong>
            {darkThemes.find((t) => t.id === preferredDarkId)?.name}
          </strong>
          ) · <strong>{lightThemes.length} Light</strong> (preferred:{" "}
          <strong>
            {lightThemes.find((t) => t.id === preferredLightId)?.name}
          </strong>
          ) · Open registry for declarative plugin themes.
        </span>
        <SegmentedControl
          name="ref-surface"
          aria-label="Representative surface"
          value={surface}
          onChange={(value) => setSurface(value as SurfaceId)}
          options={SURFACE_OPTIONS}
        />
      </div>

      {/* Container-Query Responsive Frame */}
      <div className={styles.viewportStage}>
        <div
          className={styles.frame}
          data-width={frameWidth}
          data-atmosphere={selectedTheme.decorativeAtmosphere ?? "none"}
          data-theme={
            selectedTheme.appearance === "light" ? "light" : undefined
          }
          data-motion-profile={motionProfile}
          data-decorative-motion={
            motionProfile !== "full" ? "disabled" : undefined
          }
          style={frameStyle}
        >
          <div className={styles.miniShell}>
            {/* Recessed Reference Sidebar Harness */}
            <aside
              className={styles.miniSidebar}
              aria-label="Reference surface harness navigation"
            >
              <div className={styles.miniBrand}>
                <span className={styles.miniBrandMark} aria-hidden="true">
                  <NavIcon name="universes" active />
                </span>
                <span>Feylore</span>
              </div>

              <SlidingBubbleGroup
                activeKey={surface}
                variant="tonal"
                className={styles.miniNavList}
              >
                <button
                  type="button"
                  className={styles.miniNavItem}
                  data-active={surface === "home" ? "true" : undefined}
                  onClick={() => setSurface("home")}
                >
                  <span className={styles.miniNavItemLeft}>
                    <NavIcon name="home" active={surface === "home"} />
                    <span className={styles.miniNavLabel}>Home</span>
                  </span>
                </button>

                <button
                  type="button"
                  className={styles.miniNavItem}
                  data-active={surface === "social" ? "true" : undefined}
                  onClick={() => setSurface("social")}
                >
                  <span className={styles.miniNavItemLeft}>
                    <NavIcon name="clubs" active={surface === "social"} />
                    <span className={styles.miniNavLabel}>Social</span>
                  </span>
                  <span className={styles.miniNavCount}>2</span>
                </button>

                <div className={styles.miniNavGroupLabel}>Library</div>

                <button
                  type="button"
                  className={styles.miniNavItem}
                  data-active={surface === "library" ? "true" : undefined}
                  onClick={() => setSurface("library")}
                >
                  <span className={styles.miniNavItemLeft}>
                    <NavIcon name="books" active={surface === "library"} />
                    <span className={styles.miniNavLabel}>Books</span>
                  </span>
                  <span className={styles.miniNavCount}>428</span>
                </button>

                <button
                  type="button"
                  className={styles.miniNavItem}
                  data-active={surface === "detail" ? "true" : undefined}
                  onClick={() => setSurface("detail")}
                >
                  <span className={styles.miniNavItemLeft}>
                    <NavIcon name="audiobooks" active={surface === "detail"} />
                    <span className={styles.miniNavLabel}>Work Detail</span>
                  </span>
                </button>

                <button
                  type="button"
                  className={styles.miniNavItem}
                  onClick={() => {
                    setDetailDomain("album");
                    setSurface("detail");
                  }}
                >
                  <span className={styles.miniNavItemLeft}>
                    <NavIcon name="music" />
                    <span className={styles.miniNavLabel}>Music</span>
                  </span>
                  <span className={styles.miniNavCount}>84</span>
                </button>

                <button
                  type="button"
                  className={styles.miniNavItem}
                  onClick={() => {
                    setDetailDomain("tv");
                    setSurface("detail");
                  }}
                >
                  <span className={styles.miniNavItemLeft}>
                    <NavIcon name="tv" />
                    <span className={styles.miniNavLabel}>Movies &amp; TV</span>
                  </span>
                  <span className={styles.miniNavCount}>126</span>
                </button>

                <div className={styles.miniNavGroupLabel}>System</div>

                <button
                  type="button"
                  className={styles.miniNavItem}
                  data-active={surface === "admin" ? "true" : undefined}
                  onClick={() => setSurface("admin")}
                >
                  <span className={styles.miniNavItemLeft}>
                    <Icon
                      icon={UiAdminIcon}
                      size="md"
                      treatment={surface === "admin" ? "identity" : "default"}
                    />
                    <span className={styles.miniNavLabel}>Administration</span>
                  </span>
                </button>
              </SlidingBubbleGroup>

              <div className={styles.harnessFootnote}>
                Reference harness nav · production sidebar follows enabled
                modules &amp; permissions.
              </div>
            </aside>

            {/* Content Column */}
            <div className={styles.miniBody}>
              {/* Seamless Responsive Header */}
              <header className={styles.miniHeader}>
                <div className={styles.miniSearchWrap}>
                  <div className={styles.miniSearchField}>
                    <Icon icon={UiSearchIcon} size="sm" />
                    <input
                      type="search"
                      aria-label="Global search preview"
                      placeholder="Search books, albums, shows, people…"
                    />
                    <span className={styles.miniSearchKbd}>Ctrl K</span>
                  </div>
                </div>
                <div className={styles.miniHeaderActions}>
                  <Tooltip content="Notifications">
                    <Button
                      size="sm"
                      variant="subtle"
                      iconOnly
                      aria-label="Notifications"
                    >
                      <Icon icon={UiBellIcon} size="sm" />
                    </Button>
                  </Tooltip>
                  <Button
                    size="sm"
                    variant="tonal"
                    aria-label="Import or create"
                  >
                    <Icon icon={UiAddIcon} size="sm" />
                    Add
                  </Button>
                  <span className={styles.miniAvatar} aria-label="Allie">
                    AL
                  </span>
                </div>
              </header>

              {/* Main Surface Area */}
              <div className={styles.miniMain}>
                {/* 1. HOME SURFACE */}
                {surface === "home" && (
                  <>
                    <div className={styles.homeGreetingBar}>
                      <div>
                        <span className={styles.eyebrow}>
                          Thursday, December 31
                        </span>
                        <h3 className={styles.editorialDisplay}>
                          Good evening, Allie.
                        </h3>
                      </div>
                      <Button
                        size="sm"
                        variant={editingWidgets ? "tonal" : "subtle"}
                        aria-pressed={editingWidgets}
                        onClick={() => setEditingWidgets((v) => !v)}
                      >
                        <Icon icon={UiGridViewIcon} size="sm" />
                        {editingWidgets ? "Done customizing" : "Customize"}
                      </Button>
                    </div>

                    {dataState === "empty" ? (
                      <EmptyState
                        title="Your library is ready"
                        detail="Import your first EPUB, audiobook, album, or film—or connect an existing read-only storage folder. Your reading progress and shelves will appear here."
                        action={
                          <div className={styles.actionStrip}>
                            <Button variant="primary">Import media</Button>
                            <Button variant="tonal">Connect storage</Button>
                          </div>
                        }
                      />
                    ) : (
                      <div className={styles.homeGrid}>
                        <div className={styles.homePrimary}>
                          {/* Continue Widget — differentiated resume interaction */}
                          <section
                            className={styles.framelessWidget}
                            data-editing={editingWidgets ? "true" : undefined}
                            aria-label="Continue"
                          >
                            <div className={styles.sectionHead}>
                              <h4 className={styles.editorialSection}>
                                Continue
                              </h4>
                              <button
                                type="button"
                                className={styles.quietLink}
                                onClick={() => setSurface("library")}
                              >
                                View all
                              </button>
                            </div>
                            <div className={styles.mediaRow}>
                              {continueItems.map((item) => (
                                <MediaArtworkCard
                                  key={item.id}
                                  item={item}
                                  continueMode
                                  onOpen={() => {
                                    setDetailDomain(
                                      item.kind === "music"
                                        ? "album"
                                        : item.kind === "tv"
                                          ? "tv"
                                          : "book",
                                    );
                                    setSurface("detail");
                                  }}
                                />
                              ))}
                            </div>
                          </section>

                          {/* Recommendations Widget — opt-in slow-moving discovery shelf with pause control */}
                          <section
                            className={styles.framelessWidget}
                            data-editing={editingWidgets ? "true" : undefined}
                            aria-label="Recommended for you"
                          >
                            <div className={styles.sectionHead}>
                              <h4 className={styles.editorialSection}>
                                Recommended for You
                              </h4>
                              <div className={styles.controlGroup}>
                                <span className={styles.circleItemSub}>
                                  {motionProfile === "full" && !discoveryPaused
                                    ? "Slow discovery shelf · pauses on hover"
                                    : "Stationary discovery shelf"}
                                </span>
                                {motionProfile === "full" ? (
                                  <Button
                                    size="sm"
                                    variant="subtle"
                                    iconOnly
                                    aria-label={
                                      discoveryPaused
                                        ? "Resume slow discovery shelf"
                                        : "Pause slow discovery shelf"
                                    }
                                    aria-pressed={discoveryPaused}
                                    onClick={() =>
                                      setDiscoveryPaused((v) => !v)
                                    }
                                  >
                                    <Icon
                                      icon={
                                        discoveryPaused
                                          ? UiPlayIcon
                                          : UiPauseIcon
                                      }
                                      size="sm"
                                    />
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                            <ContinuousShelf
                              ariaLabel="Recommended works"
                              items={recommendationItems}
                              motionProfile={motionProfile}
                              paused={discoveryPaused}
                              speedSeconds={38}
                              renderItem={(index) => {
                                const item = recommendationItems[index];
                                return (
                                  <div className={styles.recCard}>
                                    <div className={styles.recThumb}>
                                      <ReferenceArtwork
                                        item={item}
                                        className={styles.coverSvg}
                                      />
                                    </div>
                                    <div style={{ minWidth: 0 }}>
                                      <div className={styles.recReason}>
                                        {item.rationale}
                                      </div>
                                      <div className={styles.circleItemTitle}>
                                        {item.title}
                                      </div>
                                      <div className={styles.circleItemSub}>
                                        {item.creator}
                                      </div>
                                    </div>
                                  </div>
                                );
                              }}
                            />
                          </section>

                          {/* Live Programming Widget (illustrative TV/Channels fixture) */}
                          <section
                            className={styles.framelessWidget}
                            data-editing={editingWidgets ? "true" : undefined}
                            aria-label="Live programming"
                          >
                            <div className={styles.liveStrip}>
                              <div className={styles.controlGroup}>
                                <span className={styles.liveBadge}>
                                  <span className={styles.livePulse} />
                                  <Icon icon={UiLiveIcon} size="sm" />
                                  On Now
                                </span>
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    Criterion Channel · Solaris (1972)
                                  </div>
                                  <div className={styles.circleItemSub}>
                                    42m remaining · Next: Stalker at 10:30 PM
                                  </div>
                                </div>
                              </div>
                              <Button size="sm" variant="tonal">
                                <Icon icon={UiPlayIcon} size="sm" />
                                Tune in
                              </Button>
                            </div>
                          </section>

                          {/* Recently Added & Finished — includes explicit missing-artwork fallback */}
                          <section
                            className={styles.framelessWidget}
                            data-editing={editingWidgets ? "true" : undefined}
                            aria-label="Recently added and finished"
                          >
                            <div className={styles.sectionHead}>
                              <h4 className={styles.editorialSection}>
                                Recently Added &amp; Finished
                              </h4>
                              <button
                                type="button"
                                className={styles.quietLink}
                                onClick={() => setSurface("library")}
                              >
                                View library
                              </button>
                            </div>
                            <div className={styles.mediaRow}>
                              {recentItems.map((item) => (
                                <MediaArtworkCard
                                  key={item.id}
                                  item={item}
                                  onOpen={() => {
                                    setDetailDomain("book");
                                    setSurface("detail");
                                  }}
                                />
                              ))}
                            </div>
                          </section>
                        </div>

                        {/* Visually frameless contextual widget column */}
                        <aside
                          className={styles.homeAside}
                          aria-label="Personal context widgets"
                        >
                          <div
                            className={styles.framelessWidget}
                            data-editing={editingWidgets ? "true" : undefined}
                          >
                            <div
                              className={styles.sectionHead}
                              style={{ marginBottom: 0 }}
                            >
                              <h4 className={styles.operationalSection}>
                                Goals · December
                              </h4>
                              <Icon icon={UiGoalIcon} size="sm" />
                            </div>
                            <div className={styles.statPair}>
                              <div>
                                <AnimatedNumber
                                  value={8}
                                  motionProfile={motionProfile}
                                  className={styles.statNumber}
                                />
                                <span className={styles.statCaption}>
                                  Finished
                                </span>
                              </div>
                              <div>
                                <AnimatedNumber
                                  value={14}
                                  motionProfile={motionProfile}
                                  className={styles.statNumber}
                                />
                                <span className={styles.statCaption}>
                                  Favorites
                                </span>
                              </div>
                            </div>
                            <div>
                              <div className={styles.circleItemSub}>
                                Annual reading goal ·{" "}
                                <span className={styles.tabular}>
                                  48 of 50 books
                                </span>
                              </div>
                              <div style={{ marginTop: "0.35rem" }}>
                                <ProgressBar
                                  value={96}
                                  label="Annual reading goal: 48 of 50 books"
                                />
                              </div>
                            </div>
                          </div>

                          <div
                            className={styles.framelessWidget}
                            data-editing={editingWidgets ? "true" : undefined}
                          >
                            <div
                              className={styles.sectionHead}
                              style={{ marginBottom: 0 }}
                            >
                              <h4 className={styles.operationalSection}>
                                Wishlist &amp; Releases
                              </h4>
                              <Icon icon={UiWishlistIcon} size="sm" />
                            </div>
                            <div className={styles.circleList}>
                              <div>
                                <div className={styles.circleItemTitle}>
                                  Wind and Truth
                                </div>
                                <div className={styles.circleItemSub}>
                                  <StatusIndicator
                                    label="Available in Books"
                                    role="success"
                                    variant="dot"
                                  />
                                </div>
                              </div>
                              <div className={styles.agendaRow}>
                                <div className={styles.agendaDate}>
                                  <span className={styles.agendaMonth}>
                                    JAN
                                  </span>
                                  <span className={styles.agendaDay}>08</span>
                                </div>
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    Buddy Read · The Night Circus
                                  </div>
                                  <div className={styles.circleItemSub}>
                                    Fantasy Book Club · 7:00 PM
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>

                          <div
                            className={styles.framelessWidget}
                            data-editing={editingWidgets ? "true" : undefined}
                          >
                            <div
                              className={styles.sectionHead}
                              style={{ marginBottom: 0 }}
                            >
                              <h4 className={styles.operationalSection}>
                                Community Trends
                              </h4>
                              <Icon icon={UiTrendingIcon} size="sm" />
                            </div>
                            <div className={styles.circleList}>
                              <div className={styles.circleItem}>
                                <div className={styles.miniThumb}>
                                  <ReferenceArtwork
                                    item={REFERENCE_MEDIA[8]}
                                    className={styles.coverSvg}
                                  />
                                </div>
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    Dungeon Crawler Carl
                                  </div>
                                  <div className={styles.circleItemSub}>
                                    8 friends reading this week
                                  </div>
                                </div>
                              </div>
                              <div className={styles.circleItem}>
                                <div className={styles.miniThumb}>
                                  <ReferenceArtwork
                                    item={REFERENCE_MEDIA[1]}
                                    className={styles.coverSvg}
                                  />
                                </div>
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    Arcane · Season 1
                                  </div>
                                  <div className={styles.circleItemSub}>
                                    Trending in Sci-Fi Club
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>

                          <div
                            className={styles.framelessWidget}
                            data-editing={editingWidgets ? "true" : undefined}
                          >
                            <h4 className={styles.operationalSection}>
                              From your highlights
                            </h4>
                            <blockquote className={styles.quoteBlock}>
                              <p className={styles.quoteText}>
                                &ldquo;No woman is an island, and no queen
                                stands without the quiet work of many
                                hands.&rdquo;
                              </p>
                              <footer className={styles.quoteSource}>
                                Saved highlight · The Priory of the Orange Tree
                              </footer>
                            </blockquote>
                          </div>
                        </aside>
                      </div>
                    )}
                  </>
                )}

                {/* 2. LIBRARY SURFACE */}
                {surface === "library" && (
                  <>
                    <div className={styles.pageHeaderRow}>
                      <div className={styles.titleCluster}>
                        <h3 className={styles.editorialDisplay}>Books</h3>
                        <Counter
                          value={bookLibraryItems.length}
                          aria-label={`${bookLibraryItems.length} visible works`}
                        />
                      </div>
                      <Button variant="primary">
                        <Icon icon={UiAddIcon} size="sm" />
                        Add Books
                      </Button>
                    </div>

                    <div className={styles.toolbarRow}>
                      <div className={styles.controlGroup}>
                        <SearchField
                          value={libQuery}
                          onChange={setLibQuery}
                          label="Filter books"
                          clearLabel="Clear filter"
                        />
                        <SegmentedControl
                          name="ref-lib-layout"
                          aria-label="Library view mode"
                          value={libLayout}
                          onChange={(v) => setLibLayout(v as "grid" | "list")}
                          options={[
                            { value: "grid", label: "Grid" },
                            { value: "list", label: "List" },
                          ]}
                        />
                      </div>
                      <div className={styles.controlGroup}>
                        <GridScaleControl
                          value={gridScale}
                          onChange={setGridScale}
                          visible={libLayout === "grid"}
                        />
                        <Menu
                          label="Filter"
                          variant="subtle"
                          icon={UiFilterIcon}
                          items={[
                            { id: "unread", label: "Unread only" },
                            { id: "offline", label: "Downloaded offline" },
                            { id: "favorites", label: "Favorites" },
                          ]}
                        />
                        <Menu
                          label="Recent"
                          variant="subtle"
                          icon={UiSortIcon}
                          items={[
                            { id: "recent", label: "Recently read" },
                            { id: "title", label: "Title (A–Z)" },
                            { id: "author", label: "Author" },
                            { id: "added", label: "Date added" },
                          ]}
                        />
                      </div>
                    </div>

                    {activeChips.length > 0 && (
                      <div className={styles.chipRow}>
                        {activeChips.map((chip) => (
                          <FilterChip
                            key={chip}
                            onRemove={() =>
                              setActiveChips((prev) =>
                                prev.filter((c) => c !== chip),
                              )
                            }
                          >
                            {chip}
                          </FilterChip>
                        ))}
                        <Button
                          size="sm"
                          variant="subtle"
                          onClick={() => setActiveChips([])}
                        >
                          Clear all
                        </Button>
                      </div>
                    )}

                    {bookLibraryItems.length === 0 ? (
                      <EmptyState
                        title={
                          dataState === "empty"
                            ? "No books in this library yet"
                            : "No books match these filters"
                        }
                        detail={
                          dataState === "empty"
                            ? "Import EPUB, PDF, or CBZ files to start building your catalog. Metadata and covers enrich in the background."
                            : "Try removing a filter chip or broadening your search term."
                        }
                        action={
                          dataState === "empty" ? (
                            <Button variant="primary">Import books</Button>
                          ) : (
                            <Button
                              variant="tonal"
                              onClick={() => {
                                setLibQuery("");
                                setActiveChips([]);
                              }}
                            >
                              Reset filters
                            </Button>
                          )
                        }
                      />
                    ) : libLayout === "grid" ? (
                      <div
                        className={styles.libraryGrid}
                        style={
                          {
                            "--grid-item-min": gridScaleToMinWidth(gridScale),
                          } as CSSProperties
                        }
                      >
                        {bookLibraryItems.map((item) => (
                          <MediaArtworkCard
                            key={item.id}
                            item={item}
                            selectable
                            selected={selectedIds.has(item.id)}
                            onToggleSelect={() => toggleSelect(item.id)}
                            onOpen={() => {
                              setDetailDomain("book");
                              setSurface("detail");
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className={styles.libraryList}>
                        {bookLibraryItems.map((item) => (
                          <div key={item.id} className={styles.libraryListRow}>
                            <Button
                              size="sm"
                              variant={
                                selectedIds.has(item.id) ? "tonal" : "subtle"
                              }
                              iconOnly
                              aria-label={`Select ${item.title}`}
                              onClick={() => toggleSelect(item.id)}
                            >
                              <Icon icon={UiSelectedIcon} size="sm" />
                            </Button>
                            <div className={styles.miniThumb}>
                              <ReferenceArtwork
                                item={item}
                                className={styles.coverSvg}
                              />
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div className={styles.cardTitle}>
                                {item.title}
                              </div>
                              <div className={styles.circleItemSub}>
                                {item.creator}
                              </div>
                            </div>
                            <div className={styles.circleItemSub}>
                              {item.series ?? item.genres.join(" · ")}
                            </div>
                            <Tag>{item.formatLabel}</Tag>
                            <Menu
                              label={`Actions for ${item.title}`}
                              variant="icon"
                              size="sm"
                              items={[
                                {
                                  id: "open",
                                  label: "Open detail",
                                  icon: UiReadIcon,
                                },
                                {
                                  id: "shelf",
                                  label: "Add to shelf",
                                  icon: UiAddIcon,
                                },
                                {
                                  id: "remove",
                                  label: "Remove from library…",
                                  icon: UiTrashIcon,
                                  tone: "danger",
                                  separatorBefore: true,
                                },
                              ]}
                              onAction={(key) => {
                                if (key === "open") setSurface("detail");
                                if (key === "remove") setDetailDeleteOpen(true);
                              }}
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Floating Contextual Multi-Selection Bar */}
                    {selectedIds.size > 0 && dataState === "populated" && (
                      <div
                        className={styles.floatingSelection}
                        role="region"
                        aria-label="Selection actions"
                      >
                        <strong className={styles.tabular}>
                          {selectedIds.size} selected
                        </strong>
                        <div className={styles.actionStrip}>
                          <Button size="sm" variant="tonal">
                            Add to Shelf
                          </Button>
                          <Button size="sm" variant="subtle">
                            Mark Read
                          </Button>
                          <Button size="sm" variant="subtle">
                            <Icon icon={UiDownloadIcon} size="sm" />
                            Download
                          </Button>
                          <Menu
                            label="More bulk actions"
                            variant="icon"
                            size="sm"
                            items={[
                              {
                                id: "meta",
                                label: "Edit metadata",
                                icon: UiPenIcon,
                              },
                              {
                                id: "remove",
                                label: "Remove from library…",
                                icon: UiTrashIcon,
                                tone: "danger",
                                separatorBefore: true,
                              },
                            ]}
                            onAction={(key) => {
                              if (key === "remove") setDetailDeleteOpen(true);
                            }}
                          />
                          <Button
                            size="sm"
                            variant="subtle"
                            onClick={() => setSelectedIds(new Set())}
                          >
                            Clear
                          </Button>
                        </div>
                      </div>
                    )}
                  </>
                )}

                {/* 3. MEDIA DETAIL SURFACE — Domain-adaptive (Book · Album · TV Show) */}
                {surface === "detail" && (
                  <>
                    <div className={styles.detailHeaderRow}>
                      <span className={styles.quietSubtle}>
                        Domain-adaptive detail composition
                      </span>
                      <SegmentedControl
                        name="ref-detail-domain"
                        aria-label="Media detail domain example"
                        value={detailDomain}
                        onChange={(v) => setDetailDomain(v as DetailDomain)}
                        options={[
                          { value: "book", label: "Book" },
                          { value: "album", label: "Album" },
                          { value: "tv", label: "TV Show" },
                        ]}
                      />
                    </div>

                    {dataState === "empty" ? (
                      <EmptyState
                        title="Metadata record without local files"
                        detail="This work is on your wishlist. Attach an EPUB, PDF, audio, or video representation whenever you acquire a copy."
                        action={
                          <Button variant="primary">
                            Attach representation
                          </Button>
                        }
                      />
                    ) : detailDomain === "book" ? (
                      <>
                        <div className={styles.detailHero}>
                          <div className={styles.detailCoverWrap}>
                            <ReferenceArtwork
                              item={featuredBook}
                              className={`${styles.coverSvg} ${styles.coverPortrait}`}
                            />
                          </div>
                          <div className={styles.detailMetaCol}>
                            <div>
                              <div
                                className={styles.chipRow}
                                style={{ marginBottom: "0.35rem" }}
                              >
                                <Tag role="accent" variant="soft">
                                  {featuredBook.series}
                                </Tag>
                                <StatusIndicator
                                  label="Reading"
                                  role="active"
                                  variant="dot"
                                />
                                {offlineSaved ? (
                                  <Badge role="success">Offline ready</Badge>
                                ) : null}
                              </div>
                              <h3 className={styles.editorialDisplay}>
                                {featuredBook.title}
                              </h3>
                              <div
                                className={styles.detailByline}
                                style={{ marginTop: "0.3rem" }}
                              >
                                <span>
                                  by <strong>{featuredBook.creator}</strong>
                                </span>
                                <span>·</span>
                                <span className={styles.tabular}>
                                  {featuredBook.year}
                                </span>
                                <span>·</span>
                                <span className={styles.tabular}>
                                  848 pages
                                </span>
                                <span>·</span>
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "0.2rem",
                                    color: "var(--color-status-completed)",
                                  }}
                                >
                                  <Icon icon={UiStarFilledIcon} size="sm" />
                                  <strong className={styles.tabular}>
                                    4.8
                                  </strong>
                                </span>
                              </div>
                            </div>

                            {/* Refined Action Hierarchy: Labeled Primary + Tonal Secondary + Recognizable Solar Icon Controls + Ellipsis Overflow */}
                            <div className={styles.actionStrip}>
                              <Button variant="primary">
                                <Icon icon={UiReadIcon} size="sm" />
                                Continue Reading · Ch. 14
                              </Button>
                              <Button variant="tonal">Add to Shelf</Button>

                              <div className={styles.iconActionGroup}>
                                <Tooltip
                                  content={
                                    favorited
                                      ? "Remove from favorites"
                                      : "Mark as favorite"
                                  }
                                >
                                  <Button
                                    variant="subtle"
                                    iconOnly
                                    aria-label={
                                      favorited
                                        ? "Remove from favorites"
                                        : "Mark as favorite"
                                    }
                                    aria-pressed={favorited}
                                    onClick={() => setFavorited((v) => !v)}
                                  >
                                    <Icon
                                      icon={
                                        favorited
                                          ? UiHeartFilledIcon
                                          : UiHeartIcon
                                      }
                                      size="sm"
                                      treatment={
                                        favorited ? "identity" : "default"
                                      }
                                    />
                                  </Button>
                                </Tooltip>

                                <Tooltip
                                  content={
                                    wishlisted
                                      ? "On wishlist"
                                      : "Add to wishlist"
                                  }
                                >
                                  <Button
                                    variant="subtle"
                                    iconOnly
                                    aria-label={
                                      wishlisted
                                        ? "Remove from wishlist"
                                        : "Add to wishlist"
                                    }
                                    aria-pressed={wishlisted}
                                    onClick={() => setWishlisted((v) => !v)}
                                  >
                                    <Icon
                                      icon={
                                        wishlisted
                                          ? UiWishlistFilledIcon
                                          : UiWishlistIcon
                                      }
                                      size="sm"
                                      treatment={
                                        wishlisted ? "identity" : "default"
                                      }
                                    />
                                  </Button>
                                </Tooltip>

                                <Tooltip
                                  content={
                                    bookmarked ? "Bookmarked" : "Bookmark work"
                                  }
                                >
                                  <Button
                                    variant="subtle"
                                    iconOnly
                                    aria-label={
                                      bookmarked
                                        ? "Remove bookmark"
                                        : "Bookmark work"
                                    }
                                    aria-pressed={bookmarked}
                                    onClick={() => setBookmarked((v) => !v)}
                                  >
                                    <Icon
                                      icon={
                                        bookmarked
                                          ? UiBookmarkFilledIcon
                                          : UiBookmarkIcon
                                      }
                                      size="sm"
                                      treatment={
                                        bookmarked ? "identity" : "default"
                                      }
                                    />
                                  </Button>
                                </Tooltip>

                                <Tooltip
                                  content={
                                    offlineSaved
                                      ? "Available offline (click to manage)"
                                      : "Download for offline reading"
                                  }
                                >
                                  <Button
                                    variant="subtle"
                                    iconOnly
                                    aria-label={
                                      offlineSaved
                                        ? "Available offline"
                                        : "Download for offline reading"
                                    }
                                    aria-pressed={offlineSaved}
                                    onClick={() => setOfflineSaved((v) => !v)}
                                  >
                                    <Icon
                                      icon={
                                        offlineSaved
                                          ? UiOfflineAvailableFilledIcon
                                          : UiDownloadIcon
                                      }
                                      size="sm"
                                      treatment={
                                        offlineSaved ? "identity" : "default"
                                      }
                                    />
                                  </Button>
                                </Tooltip>

                                <Tooltip content="Share work">
                                  <Button
                                    variant="subtle"
                                    iconOnly
                                    aria-label="Share work"
                                  >
                                    <Icon icon={UiShareIcon} size="sm" />
                                  </Button>
                                </Tooltip>

                                <Menu
                                  label="More actions"
                                  variant="icon"
                                  items={[
                                    {
                                      id: "edit",
                                      label: "Edit metadata",
                                      icon: UiPenIcon,
                                    },
                                    {
                                      id: "refresh",
                                      label: "Refresh metadata",
                                      icon: UiRefreshIcon,
                                    },
                                    {
                                      id: "remove",
                                      label: "Remove from library…",
                                      icon: UiTrashIcon,
                                      tone: "danger",
                                      separatorBefore: true,
                                    },
                                  ]}
                                  onAction={(key) => {
                                    if (key === "remove")
                                      setDetailDeleteOpen(true);
                                  }}
                                />
                              </div>
                            </div>

                            <div className={styles.detailProgressInline}>
                              <ProgressBar
                                value={62}
                                label="Reading progress: 62%"
                              />
                              <span className={styles.circleItemSub}>
                                <strong className={styles.tabular}>62%</strong>{" "}
                                · ~3h 15m left
                              </span>
                            </div>

                            <p className={styles.detailSynopsis}>
                              A world divided. A queendom without an heir. An
                              ancient enemy awakens across the seas as mages,
                              dragon riders, and court spies navigate a fragile
                              alliance.
                            </p>
                          </div>
                        </div>

                        <Tabs
                          key="book-detail-tabs"
                          variant="underline"
                          defaultSelectedKey="representations"
                        >
                          <TabList aria-label="Work details">
                            <Tab id="representations">Representations (2)</Tab>
                            <Tab id="journal">Journal &amp; Quotes (6)</Tab>
                            <Tab id="related">Series &amp; Universe</Tab>
                          </TabList>
                          <TabPanel id="representations">
                            <div className={styles.repList}>
                              <div className={styles.repRow}>
                                <div>
                                  <strong>EPUB 3.4 · Reflowable Edition</strong>
                                  <div className={styles.circleItemSub}>
                                    4.2 MB · Media Overlays unavailable · Stored
                                    offline
                                  </div>
                                </div>
                                <div className={styles.actionStrip}>
                                  <Button size="sm" variant="tonal">
                                    Open Reader
                                  </Button>
                                  <Menu
                                    label="EPUB representation actions"
                                    variant="icon"
                                    size="sm"
                                    items={[
                                      {
                                        id: "download",
                                        label: "Manage offline copy",
                                        icon: UiOfflineAvailableIcon,
                                      },
                                      {
                                        id: "remove",
                                        label: "Remove this copy…",
                                        icon: UiTrashIcon,
                                        tone: "danger",
                                        separatorBefore: true,
                                      },
                                    ]}
                                    onAction={(key) => {
                                      if (key === "remove")
                                        setDetailDeleteOpen(true);
                                    }}
                                  />
                                </div>
                              </div>
                              <div className={styles.repRow}>
                                <div>
                                  <strong>
                                    Linked Audiobook · Narrated by Liyah Summers
                                  </strong>
                                  <div className={styles.circleItemSub}>
                                    Separate Audiobook work · 25h 50m · 48
                                    chapters
                                  </div>
                                </div>
                                <Button size="sm" variant="subtle">
                                  <Icon icon={UiPlayIcon} size="sm" />
                                  Listen
                                </Button>
                              </div>
                            </div>
                          </TabPanel>
                          <TabPanel id="journal">
                            <blockquote className={styles.quoteBlock}>
                              <p className={styles.quoteText}>
                                &ldquo;No woman is an island, and no queen
                                stands without the quiet work of many
                                hands.&rdquo;
                              </p>
                              <footer className={styles.quoteSource}>
                                Chapter 11 · Saved Dec 19
                              </footer>
                            </blockquote>
                          </TabPanel>
                          <TabPanel id="related">
                            <div className={styles.mediaRow}>
                              {[
                                REFERENCE_MEDIA[6],
                                REFERENCE_MEDIA[7],
                                REFERENCE_MEDIA[3],
                              ].map((item) => (
                                <MediaArtworkCard key={item.id} item={item} />
                              ))}
                            </div>
                          </TabPanel>
                        </Tabs>
                      </>
                    ) : detailDomain === "album" ? (
                      <>
                        <div className={styles.detailHero} data-aspect="square">
                          <div className={styles.detailCoverWrap}>
                            <ReferenceArtwork
                              item={featuredAlbum}
                              className={`${styles.coverSvg} ${styles.coverSquare}`}
                            />
                          </div>
                          <div className={styles.detailMetaCol}>
                            <div>
                              <div
                                className={styles.chipRow}
                                style={{ marginBottom: "0.35rem" }}
                              >
                                <Tag variant="soft">Album</Tag>
                                <Tag variant="outline">FLAC 24-bit / 96kHz</Tag>
                              </div>
                              <h3 className={styles.editorialDisplay}>
                                {featuredAlbum.title}
                              </h3>
                              <div
                                className={styles.detailByline}
                                style={{ marginTop: "0.3rem" }}
                              >
                                <strong>{featuredAlbum.creator}</strong>
                                <span>·</span>
                                <span className={styles.tabular}>2023</span>
                                <span>·</span>
                                <span className={styles.tabular}>
                                  12 tracks · 63m
                                </span>
                              </div>
                            </div>
                            <div className={styles.actionStrip}>
                              <Button variant="primary">
                                <Icon icon={UiPlayFilledIcon} size="sm" />
                                Play Album
                              </Button>
                              <Button variant="tonal">
                                <Icon icon={UiQueueIcon} size="sm" />
                                Add to Queue
                              </Button>
                              <div className={styles.iconActionGroup}>
                                <Button
                                  variant="subtle"
                                  iconOnly
                                  aria-label="Favorite album"
                                  aria-pressed={favorited}
                                  onClick={() => setFavorited((v) => !v)}
                                >
                                  <Icon
                                    icon={
                                      favorited
                                        ? UiHeartFilledIcon
                                        : UiHeartIcon
                                    }
                                    size="sm"
                                    treatment={
                                      favorited ? "identity" : "default"
                                    }
                                  />
                                </Button>
                                <Button
                                  variant="subtle"
                                  iconOnly
                                  aria-label="Available offline"
                                  aria-pressed
                                >
                                  <Icon
                                    icon={UiOfflineAvailableFilledIcon}
                                    size="sm"
                                    treatment="identity"
                                  />
                                </Button>
                                <Menu
                                  label="More album actions"
                                  variant="icon"
                                  items={[
                                    {
                                      id: "edit",
                                      label: "Edit tags",
                                      icon: UiPenIcon,
                                    },
                                    {
                                      id: "remove",
                                      label: "Remove album…",
                                      icon: UiTrashIcon,
                                      tone: "danger",
                                      separatorBefore: true,
                                    },
                                  ]}
                                  onAction={(key) => {
                                    if (key === "remove")
                                      setDetailDeleteOpen(true);
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        </div>
                        <ul style={{ margin: 0, padding: 0 }}>
                          {ALBUM_TRACKS.map((track) => (
                            <AudioItemRow
                              key={track.num}
                              marker={track.num}
                              title={track.title}
                              subtitle="Sleep Token"
                              duration={track.duration}
                              playbackState={
                                track.playing
                                  ? { state: "playing", label: "Playing" }
                                  : undefined
                              }
                              actions={
                                <Button
                                  size="sm"
                                  variant="subtle"
                                  iconOnly
                                  aria-label={`Play ${track.title}`}
                                >
                                  <Icon icon={UiPlayIcon} size="sm" />
                                </Button>
                              }
                            />
                          ))}
                        </ul>
                      </>
                    ) : (
                      <>
                        <div className={styles.detailHero}>
                          <div className={styles.detailCoverWrap}>
                            <ReferenceArtwork
                              item={featuredTv}
                              className={`${styles.coverSvg} ${styles.coverPortrait}`}
                            />
                          </div>
                          <div className={styles.detailMetaCol}>
                            <div>
                              <div
                                className={styles.chipRow}
                                style={{ marginBottom: "0.35rem" }}
                              >
                                <Tag variant="soft">TV Series · 2 Seasons</Tag>
                                <Tag variant="outline">4K HDR · Atmos</Tag>
                              </div>
                              <h3 className={styles.editorialDisplay}>
                                {featuredTv.title}
                              </h3>
                              <div
                                className={styles.detailByline}
                                style={{ marginTop: "0.3rem" }}
                              >
                                <strong>{featuredTv.creator}</strong>
                                <span>·</span>
                                <span className={styles.tabular}>
                                  2021–2024
                                </span>
                                <span>·</span>
                                <span className={styles.tabular}>
                                  4 of 9 episodes watched
                                </span>
                              </div>
                            </div>
                            <div className={styles.actionStrip}>
                              <Button variant="primary">
                                <Icon icon={UiPlayFilledIcon} size="sm" />
                                Resume S1 · E5
                              </Button>
                              <Button variant="tonal">Add to Shelf</Button>
                              <div className={styles.iconActionGroup}>
                                <Button
                                  variant="subtle"
                                  iconOnly
                                  aria-label="Favorite show"
                                  aria-pressed
                                >
                                  <Icon
                                    icon={UiHeartFilledIcon}
                                    size="sm"
                                    treatment="identity"
                                  />
                                </Button>
                                <Button
                                  variant="subtle"
                                  iconOnly
                                  aria-label="Download season"
                                >
                                  <Icon icon={UiDownloadIcon} size="sm" />
                                </Button>
                                <Menu
                                  label="More series actions"
                                  variant="icon"
                                  items={[
                                    {
                                      id: "watched",
                                      label: "Mark season watched",
                                      icon: UiSelectedIcon,
                                    },
                                    {
                                      id: "remove",
                                      label: "Remove series…",
                                      icon: UiTrashIcon,
                                      tone: "danger",
                                      separatorBefore: true,
                                    },
                                  ]}
                                  onAction={(key) => {
                                    if (key === "remove")
                                      setDetailDeleteOpen(true);
                                  }}
                                />
                              </div>
                            </div>
                            <p className={styles.detailSynopsis}>
                              Amid the escalating conflict between utopian
                              Piltover and the oppressed undercity of Zaun, two
                              sisters fight on rival sides of a war over arcane
                              technologies and clashing convictions.
                            </p>
                          </div>
                        </div>
                        <Tabs
                          key="tv-detail-tabs"
                          variant="underline"
                          defaultSelectedKey="s1"
                        >
                          <TabList aria-label="Seasons">
                            <Tab id="s1">Season 1 (9)</Tab>
                            <Tab id="s2">Season 2 (9)</Tab>
                            <Tab id="cast">Cast &amp; Crew</Tab>
                          </TabList>
                          <TabPanel id="s1">
                            <div className={styles.repList}>
                              {TV_EPISODES.map((ep) => (
                                <div key={ep.num} className={styles.episodeRow}>
                                  <span
                                    className={`${styles.circleItemSub} ${styles.tabular}`}
                                  >
                                    {ep.num}
                                  </span>
                                  <div style={{ minWidth: 0 }}>
                                    <div className={styles.circleItemTitle}>
                                      {ep.title}
                                    </div>
                                    <div className={styles.circleItemSub}>
                                      {ep.runtime} · {ep.status}
                                    </div>
                                  </div>
                                  <StatusIndicator
                                    label={ep.status}
                                    role={
                                      ep.progress === 1
                                        ? "completed"
                                        : ep.progress > 0
                                          ? "active"
                                          : "planned"
                                    }
                                    variant="dot"
                                  />
                                  <Button
                                    size="sm"
                                    variant="subtle"
                                    iconOnly
                                    aria-label={`Play ${ep.title}`}
                                  >
                                    <Icon icon={UiPlayIcon} size="sm" />
                                  </Button>
                                </div>
                              ))}
                            </div>
                          </TabPanel>
                          <TabPanel id="s2">
                            <p className={styles.quietSubtle}>
                              9 episodes available · 4K HDR local storage.
                            </p>
                          </TabPanel>
                          <TabPanel id="cast">
                            <p className={styles.quietSubtle}>
                              Fortiche Production · Christian Linke · Alex Yee.
                            </p>
                          </TabPanel>
                        </Tabs>
                      </>
                    )}
                  </>
                )}

                {/* 4. SOCIAL SURFACE — Differentiated human activity types */}
                {surface === "social" && (
                  <>
                    <div className={styles.pageHeaderRow}>
                      <div>
                        <h3 className={styles.editorialDisplay}>Social</h3>
                        <p className={styles.quietSubtle}>
                          Recommendations, buddy reads, ratings, and club
                          activity from your circle.
                        </p>
                      </div>
                      <Button variant="primary">
                        <Icon icon={UiAddIcon} size="sm" />
                        New Post
                      </Button>
                    </div>

                    {dataState === "empty" ? (
                      <EmptyState
                        title="Your circle is quiet"
                        detail="Join a club or follow friends on your server to see reading notes, recommendations, and buddy-read invitations here."
                        action={
                          <div className={styles.actionStrip}>
                            <Button variant="primary">Browse clubs</Button>
                            <Button variant="tonal">Invite a friend</Button>
                          </div>
                        }
                      />
                    ) : (
                      <div className={styles.socialGrid}>
                        <div className={styles.socialFeed}>
                          <article className={styles.socialEntry}>
                            <span className={styles.miniAvatar}>CY</span>
                            <div className={styles.socialEntryBody}>
                              <p className={styles.socialHeadline}>
                                <strong>Cynthia</strong> recommended a book
                                <Tag role="accent" variant="soft">
                                  Recommendation
                                </Tag>
                                <span>24m ago</span>
                              </p>
                              <p className={styles.socialNote}>
                                Pure chaos, heart, and sharp pacing. Start the
                                audiobook version if you get the chance.
                              </p>
                              <div className={styles.socialMediaEmbed}>
                                <div className={styles.miniThumb}>
                                  <ReferenceArtwork
                                    item={REFERENCE_MEDIA[8]}
                                    className={styles.coverSvg}
                                  />
                                </div>
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    Dungeon Crawler Carl
                                  </div>
                                  <div className={styles.circleItemSub}>
                                    Matt Dinniman · Book · Sci-Fi · Humor
                                  </div>
                                </div>
                                <Button size="sm" variant="tonal">
                                  <Icon icon={UiWishlistIcon} size="sm" />
                                  Wishlist
                                </Button>
                              </div>
                              <div className={styles.socialActions}>
                                <Button size="sm" variant="subtle">
                                  <Icon icon={UiHeartIcon} size="sm" /> 12
                                </Button>
                                <Button size="sm" variant="subtle">
                                  4 replies
                                </Button>
                              </div>
                            </div>
                          </article>

                          <article className={styles.socialEntry}>
                            <span className={styles.miniAvatar}>EV</span>
                            <div className={styles.socialEntryBody}>
                              <p className={styles.socialHeadline}>
                                <strong>Eve</strong> invited you to a buddy read
                                <Tag role="info" variant="soft">
                                  Invitation
                                </Tag>
                                <span>2h ago</span>
                              </p>
                              <div className={styles.socialMediaEmbed}>
                                <div className={styles.miniThumb}>
                                  <ReferenceArtwork
                                    item={REFERENCE_MEDIA[7]}
                                    className={styles.coverSvg}
                                  />
                                </div>
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    The Night Circus
                                  </div>
                                  <div
                                    className={styles.controlGroup}
                                    style={{ marginTop: "0.25rem" }}
                                  >
                                    <AvatarGroup
                                      ariaLabel="Buddy read participants"
                                      members={[
                                        {
                                          id: "ev",
                                          name: "Eve",
                                          initials: "EV",
                                        },
                                        {
                                          id: "cy",
                                          name: "Cynthia",
                                          initials: "CY",
                                        },
                                        {
                                          id: "al",
                                          name: "Alex",
                                          initials: "AL",
                                        },
                                        {
                                          id: "sm",
                                          name: "Sam",
                                          initials: "SM",
                                        },
                                        {
                                          id: "mg",
                                          name: "Morgan",
                                          initials: "MG",
                                        },
                                      ]}
                                      max={3}
                                    />
                                    <span className={styles.circleItemSub}>
                                      Starts Jan 8 · 3 check-ins
                                    </span>
                                  </div>
                                </div>
                                <div className={styles.actionStrip}>
                                  <Button
                                    size="sm"
                                    variant={
                                      inviteAccepted ? "tonal" : "primary"
                                    }
                                    onClick={() => setInviteAccepted((v) => !v)}
                                  >
                                    {inviteAccepted ? "Accepted" : "Accept"}
                                  </Button>
                                  <Button size="sm" variant="subtle">
                                    Decline
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </article>

                          <article className={styles.socialEntry}>
                            <span className={styles.miniAvatar}>AL</span>
                            <div className={styles.socialEntryBody}>
                              <p className={styles.socialHeadline}>
                                <strong>Alex</strong> rated an album
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "2px",
                                    color: "var(--color-status-completed)",
                                  }}
                                  aria-label="5 out of 5 stars"
                                >
                                  <Icon icon={UiStarFilledIcon} size="sm" />
                                  <strong className={styles.tabular}>
                                    5.0
                                  </strong>
                                </span>
                                <span>1h ago</span>
                              </p>
                              <p className={styles.socialNote}>
                                Still on repeat—the lossless mix brings out
                                every percussive layer.
                              </p>
                              <div className={styles.socialMediaEmbed}>
                                <div
                                  className={styles.miniThumb}
                                  style={{ aspectRatio: "1 / 1" }}
                                >
                                  <ReferenceArtwork
                                    item={REFERENCE_MEDIA[4]}
                                    className={styles.coverSvg}
                                  />
                                </div>
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    Take Me Back to Eden
                                  </div>
                                  <div className={styles.circleItemSub}>
                                    Sleep Token · Album · FLAC 24-bit
                                  </div>
                                </div>
                                <Button
                                  size="sm"
                                  variant="subtle"
                                  onClick={() => {
                                    setDetailDomain("album");
                                    setSurface("detail");
                                  }}
                                >
                                  Open
                                </Button>
                              </div>
                            </div>
                          </article>
                        </div>

                        <aside
                          className={styles.homeAside}
                          aria-label="Social context"
                        >
                          <div className={styles.framelessWidget}>
                            <h4 className={styles.operationalSection}>
                              Friends Online (3)
                            </h4>
                            <div className={styles.circleList}>
                              <div className={styles.onlineRow}>
                                <span className={styles.presenceDot} />
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    Cynthia
                                  </div>
                                  <div className={styles.circleItemSub}>
                                    Reading Dungeon Crawler Carl
                                  </div>
                                </div>
                              </div>
                              <div className={styles.onlineRow}>
                                <span className={styles.presenceDot} />
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    Alex
                                  </div>
                                  <div className={styles.circleItemSub}>
                                    Listening to Sleep Token
                                  </div>
                                </div>
                              </div>
                              <div className={styles.onlineRow}>
                                <span className={styles.presenceDot} />
                                <div>
                                  <div className={styles.circleItemTitle}>
                                    Sam
                                  </div>
                                  <div className={styles.circleItemSub}>
                                    Watching Arcane
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>

                          <div className={styles.framelessWidget}>
                            <h4 className={styles.operationalSection}>
                              Your Status
                            </h4>
                            <Input
                              aria-label="Your status"
                              value={statusInput}
                              onChange={(e) => setStatusInput(e.target.value)}
                            />
                            <span className={styles.circleItemSub}>
                              Visible to friends · Clears tomorrow at 8:00 PM
                            </span>
                          </div>
                        </aside>
                      </div>
                    )}
                  </>
                )}

                {/* 5. ADMINISTRATION SURFACE */}
                {surface === "admin" && (
                  <>
                    <div className={styles.pageHeaderRow}>
                      <div>
                        <h3 className={styles.operationalTitle}>
                          Storage &amp; Ingestion Sources
                        </h3>
                        <p className={styles.quietSubtle}>
                          Configure managed and read-only volumes, scan cadence,
                          and quarantine policies.
                        </p>
                      </div>
                      <div className={styles.actionStrip}>
                        <Button variant="subtle">
                          <Icon icon={UiRefreshIcon} size="sm" />
                          Run Checks
                        </Button>
                        <Button variant="primary">
                          <Icon icon={UiAddIcon} size="sm" />
                          Add Volume
                        </Button>
                      </div>
                    </div>

                    <div className={styles.adminMetricsStrip}>
                      <div>
                        <span className={styles.adminMetricLabel}>
                          Configured Volumes
                        </span>
                        <span className={styles.adminMetricValue}>5</span>
                      </div>
                      <div>
                        <span className={styles.adminMetricLabel}>
                          Indexed Works
                        </span>
                        <span className={styles.adminMetricValue}>2,892</span>
                      </div>
                      <div>
                        <span className={styles.adminMetricLabel}>
                          Active Jobs
                        </span>
                        <span className={styles.adminMetricValue}>1</span>
                      </div>
                      <div>
                        <span className={styles.adminMetricLabel}>
                          Needs Attention
                        </span>
                        <span className={styles.adminMetricValue}>3</span>
                      </div>
                    </div>

                    <div className={styles.toolbarRow}>
                      <SearchField
                        value={adminQuery}
                        onChange={setAdminQuery}
                        label="Filter storage volumes"
                        clearLabel="Clear search"
                      />
                      <SegmentedControl
                        name="ref-admin-filter"
                        aria-label="Filter by health"
                        value={adminFilter}
                        onChange={setAdminFilter}
                        options={[
                          { value: "all", label: "All (5)" },
                          { value: "healthy", label: "Healthy" },
                          { value: "attention", label: "Attention" },
                          { value: "disabled", label: "Disabled" },
                        ]}
                      />
                    </div>

                    {filteredAdminRows.length === 0 ? (
                      <EmptyState
                        title={
                          dataState === "empty"
                            ? "No storage volumes configured"
                            : "No matching storage volumes"
                        }
                        detail={
                          dataState === "empty"
                            ? "Add a managed or read-only volume before running ingestion jobs."
                            : "Adjust the health filter or search query."
                        }
                        action={
                          dataState === "empty" ? (
                            <Button variant="primary">Add Volume</Button>
                          ) : (
                            <Button
                              variant="tonal"
                              onClick={() => {
                                setAdminFilter("all");
                                setAdminQuery("");
                              }}
                            >
                              Show all volumes
                            </Button>
                          )
                        }
                      />
                    ) : (
                      <DataTable
                        aria-label="Storage volumes"
                        density="compact"
                        columns={adminColumns}
                        rows={filteredAdminRows}
                        sortDescriptor={adminSort}
                        onSortChange={setAdminSort}
                      />
                    )}

                    <Disclosure title="Ingestion & Read-Only Safety Policy">
                      <Notice tone="info" title="Read-only volume guarantee">
                        Read-only and externally managed volumes are never
                        renamed, reorganized, or deleted by Feylore. Archive
                        extraction always runs inside isolated temporary
                        sandboxes with decompression bounds.
                      </Notice>
                    </Disclosure>
                  </>
                )}

                {/* 6. FOUNDATIONS, SOLAR ICON VOCABULARY, 7-STATE CONTROLS & MOTION LAB */}
                {surface === "foundations" && (
                  <>
                    <div>
                      <h3 className={styles.editorialDisplay}>
                        Icons, Control States &amp; Motion Foundations
                      </h3>
                      <p className={styles.quietSubtle}>
                        Restrained surface ladder, application-wide Solar icon
                        vocabulary, full interactive state matrix, and Motion
                        Registry demonstrations.
                      </p>
                    </div>

                    {/* 5-Level Surface Material Ladder */}
                    <section>
                      <h4
                        className={styles.operationalSection}
                        style={{ marginBottom: "0.65rem" }}
                      >
                        Restrained 5-Level Surface Ladder
                      </h4>
                      <div className={styles.ladderGrid}>
                        <div
                          className={styles.ladderStep}
                          style={{ background: "var(--color-canvas)" }}
                        >
                          <strong>1. Canvas</strong>
                          <span>App backdrop</span>
                        </div>
                        <div
                          className={styles.ladderStep}
                          style={{
                            background: "var(--color-surface-recessed)",
                            boxShadow: "var(--surface-recessed-shadow)",
                          }}
                        >
                          <strong>2. Recessed</strong>
                          <span>Sidebar rail, inputs, search</span>
                        </div>
                        <div
                          className={styles.ladderStep}
                          style={{
                            background: "var(--color-surface)",
                            boxShadow: "var(--surface-highlight)",
                          }}
                        >
                          <strong>3. Standard</strong>
                          <span>Embeds, tables, intentional panels</span>
                        </div>
                        <div
                          className={styles.ladderStep}
                          style={{
                            background: "var(--color-surface-raised)",
                            boxShadow: "var(--shadow-raised)",
                          }}
                        >
                          <strong>4. Raised</strong>
                          <span>Active segment, selected row</span>
                        </div>
                        <div
                          className={styles.ladderStep}
                          style={{
                            background: "var(--color-surface-floating)",
                            boxShadow: "var(--shadow-floating)",
                          }}
                        >
                          <strong>5. Floating</strong>
                          <span>Menus, dialogs, selection bar</span>
                        </div>
                      </div>
                    </section>

                    {/* Complete Solar Icon Vocabulary */}
                    <section>
                      <h4
                        className={styles.operationalSection}
                        style={{ marginBottom: "0.65rem" }}
                      >
                        Application-Wide Solar Icon Vocabulary (Outline &amp;
                        Active State Pairs)
                      </h4>
                      <div className={styles.iconVocabGrid}>
                        {ICON_VOCABULARY.map((entry) => (
                          <div
                            key={entry.name}
                            className={styles.iconVocabItem}
                          >
                            <div>
                              <div className={styles.circleItemTitle}>
                                {entry.name}
                              </div>
                              <div className={styles.circleItemSub}>
                                {entry.note}
                              </div>
                            </div>
                            <div className={styles.iconVocabPair}>
                              <Icon icon={entry.resting} size="md" />
                              {entry.active ? (
                                <Icon
                                  icon={entry.active}
                                  size="md"
                                  treatment="identity"
                                />
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>

                    {/* 7-State Interactive Control Matrix */}
                    <section>
                      <h4
                        className={styles.operationalSection}
                        style={{ marginBottom: "0.65rem" }}
                      >
                        Interactive Control States (Actual Feylore Primitives)
                      </h4>
                      <div className={styles.stateMatrix}>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>
                            Primary · Resting
                          </span>
                          <Button variant="primary">
                            <Icon icon={UiSaveIcon} size="sm" />
                            Save Changes
                          </Button>
                        </div>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>
                            Tonal · Secondary
                          </span>
                          <Button variant="tonal">Add to Shelf</Button>
                        </div>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>
                            Default · Hover
                          </span>
                          <Button className={styles.simulatedHover}>
                            Inspect
                          </Button>
                        </div>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>Pressed</span>
                          <Button className={styles.simulatedPressed}>
                            Pressed
                          </Button>
                        </div>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>
                            Focus-visible
                          </span>
                          <Button className={styles.simulatedFocus}>
                            Focused
                          </Button>
                        </div>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>Selected</span>
                          <Button aria-pressed="true">Selected</Button>
                        </div>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>Disabled</span>
                          <Button disabled>Unavailable</Button>
                        </div>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>Busy</span>
                          <Button variant="primary" isBusy>
                            Saving…
                          </Button>
                        </div>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>
                            Quiet Destructive
                          </span>
                          <Button
                            variant="dangerSubtle"
                            onClick={() => setDetailDeleteOpen(true)}
                          >
                            <Icon icon={UiTrashIcon} size="sm" />
                            Remove…
                          </Button>
                        </div>
                        <div className={styles.stateSpecimen}>
                          <span className={styles.stateLabel}>
                            Dialog Confirm
                          </span>
                          <Button
                            variant="danger"
                            onClick={() => setDetailDeleteOpen(true)}
                          >
                            Confirm Remove
                          </Button>
                        </div>
                      </div>
                    </section>

                    {/* Motion Registry & Responsive Sheet Preview */}
                    <section>
                      <div className={styles.sectionHead}>
                        <h4 className={styles.operationalSection}>
                          Motion Registry Profiles &amp; Adaptive Overlays
                        </h4>
                        <Switch
                          isSelected={motionProfile !== "full"}
                          onChange={(reduced) =>
                            setMotionProfile(reduced ? "reduced" : "full")
                          }
                        >
                          Reduced motion profile ({motionProfile})
                        </Switch>
                      </div>
                      <div className={styles.actionStrip}>
                        <Checkbox
                          isSelected={sampleChecked}
                          onChange={setSampleChecked}
                        >
                          Keep offline copy
                        </Checkbox>
                        <Popover label="Desktop Popover">
                          <p className={styles.quietSubtle}>
                            Detached floating surface (`--shadow-floating`) for
                            pointer environments.
                          </p>
                        </Popover>
                        <Menu
                          label="Ellipsis Menu"
                          variant="icon"
                          items={[
                            { id: "edit", label: "Edit", icon: UiPenIcon },
                            { id: "share", label: "Share", icon: UiShareIcon },
                            {
                              id: "del",
                              label: "Remove…",
                              icon: UiTrashIcon,
                              tone: "danger",
                              separatorBefore: true,
                            },
                          ]}
                        />
                        <MotionSurface effect="lift">
                          <div
                            style={{
                              padding: "0.45rem 0.75rem",
                              borderRadius: "var(--radius-sm)",
                              background: "var(--color-surface)",
                              border: "1px solid var(--color-border-subtle)",
                              fontSize: "0.8125rem",
                            }}
                          >
                            Hover lift (artwork only)
                          </div>
                        </MotionSurface>
                      </div>
                      <div
                        className={styles.sheetPreview}
                        style={{ marginTop: "0.85rem" }}
                      >
                        <div className={styles.sheetHandle} />
                        <strong className={styles.operationalSection}>
                          Mobile Action Sheet Adaptation
                        </strong>
                        <span className={styles.circleItemSub}>
                          On narrow touch viewports, dense menus and filters
                          adapt to a grounded bottom sheet with 44px touch
                          targets.
                        </span>
                        <div className={styles.actionStrip}>
                          <Button size="sm" variant="tonal">
                            Add to Shelf
                          </Button>
                          <Button size="sm" variant="subtle">
                            <Icon icon={UiShareIcon} size="sm" />
                            Share
                          </Button>
                        </div>
                      </div>
                    </section>
                  </>
                )}
              </div>

              {/* Mobile Bottom Bar shown in Narrow container width */}
              <nav
                className={styles.miniMobileBar}
                aria-label="Mobile reference harness navigation"
              >
                {(
                  [
                    ["home", "home", "Home"],
                    ["library", "books", "Library"],
                    ["detail", "audiobooks", "Detail"],
                    ["social", "clubs", "Social"],
                    ["admin", "stats", "Admin"],
                  ] as const
                ).map(([id, icon, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={styles.miniMobileNavBtn}
                    data-active={surface === id ? "true" : undefined}
                    onClick={() => setSurface(id)}
                  >
                    <NavIcon name={icon} active={surface === id} />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>
            </div>
          </div>

          <ConfirmDialog
            open={detailDeleteOpen}
            onOpenChange={setDetailDeleteOpen}
            title="Remove from library?"
            description="This removes this representation from your library catalog. Other representations of the same work remain untouched."
            confirmLabel="Remove"
            tone="danger"
            onConfirm={() => setDetailDeleteOpen(false)}
          />
          <ConfirmDialog
            open={Boolean(adminDeleteTarget)}
            onOpenChange={(open) => {
              if (!open) setAdminDeleteTarget(null);
            }}
            title={
              adminDeleteTarget
                ? `Remove ${adminDeleteTarget.source}?`
                : "Remove storage source?"
            }
            description="Feylore will stop watching this volume. Existing files on read-only storage will never be deleted."
            confirmLabel="Remove volume"
            tone="danger"
            onConfirm={() => setAdminDeleteTarget(null)}
          />
        </div>
      </div>
    </section>
  );
}

function MediaArtworkCard({
  item,
  continueMode = false,
  selectable = false,
  selected = false,
  onToggleSelect,
  onOpen,
}: {
  item: ReferenceMediaItem;
  continueMode?: boolean;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: () => void;
  onOpen?: () => void;
}) {
  return (
    <div
      className={styles.mediaCard}
      data-selected={selected ? "true" : undefined}
    >
      {selectable ? (
        <button
          type="button"
          className={styles.cardSelectToggle}
          data-selected={selected ? "true" : undefined}
          aria-label={
            selected ? `Deselect ${item.title}` : `Select ${item.title}`
          }
          aria-pressed={selected}
          onClick={(event) => {
            event.stopPropagation();
            onToggleSelect?.();
          }}
        >
          <Icon icon={UiSelectedIcon} size="sm" />
        </button>
      ) : null}

      <div className={styles.coverStage}>
        <MotionSurface effect="lift">
          <div
            className={`${styles.coverFrame} ${
              item.aspect === "square"
                ? styles.coverSquare
                : styles.coverPortrait
            }`}
            role="button"
            tabIndex={0}
            aria-label={
              continueMode && item.resumeAction
                ? `${item.resumeAction}: ${item.title}`
                : item.title
            }
            onClick={onOpen}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpen?.();
              }
            }}
          >
            <ReferenceArtwork item={item} className={styles.coverSvg} />
            {continueMode ? (
              <span className={styles.resumePill} aria-hidden="true">
                <Icon
                  icon={item.kind === "book" ? UiReadIcon : UiPlayFilledIcon}
                  size="sm"
                />
              </span>
            ) : null}
          </div>
        </MotionSurface>
      </div>

      {typeof item.progress === "number" ? (
        <div
          className={styles.cardProgressTrack}
          role="progressbar"
          aria-label={`${item.title} progress`}
          aria-valuenow={Math.round(item.progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={styles.cardProgressFill}
            style={{ width: `${Math.round(item.progress * 100)}%` }}
          />
        </div>
      ) : null}

      <div className={styles.cardTitle}>{item.title}</div>
      <div className={styles.cardMeta}>
        <NavIcon name={item.navIcon} />
        <span>{item.progressLabel ?? item.creator}</span>
      </div>
    </div>
  );
}
