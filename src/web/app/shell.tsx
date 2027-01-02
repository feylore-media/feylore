import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet, Link, useNavigate, useLocation } from "react-router";
import { useTranslation } from "react-i18next";
import { isNavKeyEnabled, useModules } from "./modules-context";
import { useAuth } from "./auth-context";
import { PERMISSIONS } from "@shared/permissions";
import { AppErrorBoundary } from "../components/StatusPage";
import styles from "./shell.module.css";
import { HeaderAddButton } from "../components/HeaderAddButton";
import { AccountMenu } from "../components/account/AccountMenu";
import { Logo } from "../components/brand/Logo";
import { Button } from "../components/primitives";
import { NavIcon, type NavIconName } from "../components/icons/NavIcon";
import { Icon } from "../components/icons/Icon";
import {
  UiBackIcon,
  UiCloseIcon,
  UiForwardIcon,
  UiSearchIcon,
  UiSettingsIcon,
} from "../components/icons/ui-icons";
import { SlidingBubbleGroup } from "../motion/SlidingBubble";
import { useInstanceDisplayName } from "./instance-context";
import { PodcastSync } from "../downloads/PodcastSync";
import { PresenceStreamProvider } from "../presence/PresenceStreamProvider";
import { RealtimeProvider } from "../realtime/RealtimeProvider";
import { PlaybackProvider } from "../playback/context/PlaybackProvider";
import {
  isPlayerVisible,
  usePlayback,
} from "../playback/context/PlaybackContext";
import { MiniPlayer } from "../playback/components/MiniPlayer";
import { FullPlayer } from "../playback/components/FullPlayer";
import { VideoPlayer } from "../playback/components/VideoPlayer";
import { AdminSearchInput } from "../components/admin/AdminSearchInput";
import { FriendsPanel } from "../components/presence/FriendsPanel";

type NavItem = { to: string; key: string; icon: NavIconName };

const PRIMARY_NAV: NavItem[] = [
  { to: "/", key: "home", icon: "home" },
  { to: "/shelves", key: "shelves", icon: "shelves" },
  { to: "/universes", key: "universes", icon: "universes" },
];

const MEDIA_NAV: NavItem[] = [
  { to: "/books", key: "books", icon: "books" },
  { to: "/comics", key: "comics", icon: "comics" },
  { to: "/audiobooks", key: "audiobooks", icon: "audiobooks" },
  { to: "/podcasts", key: "podcasts", icon: "podcasts" },
  { to: "/music", key: "music", icon: "music" },
  { to: "/movies", key: "movies", icon: "movies" },
  { to: "/tv", key: "tv", icon: "tv" },
  { to: "/channels", key: "channels", icon: "channels" },
  { to: "/ttrpg", key: "ttrpg", icon: "ttrpg" },
];

const SECONDARY_NAV: NavItem[] = [
  { to: "/stats", key: "stats", icon: "stats" },
  { to: "/people", key: "people", icon: "people" },
  { to: "/calendar", key: "calendar", icon: "calendar" },
  { to: "/journal", key: "journal", icon: "journal" },
  { to: "/social", key: "social", icon: "people" },
  { to: "/clubs", key: "clubs", icon: "clubs" },
  { to: "/activity", key: "activity", icon: "activity" },
  { to: "/downloads", key: "downloads", icon: "downloads" },
];

function isNavItemActive(
  itemTo: string,
  pathname: string,
  defaultActive: boolean,
): boolean {
  if (itemTo === "/calendar") {
    return (
      defaultActive ||
      pathname.startsWith("/calendar") ||
      pathname.startsWith("/upcoming") ||
      pathname.startsWith("/wishlist")
    );
  }
  return defaultActive;
}

function NavItems({
  items,
  collapsed,
}: {
  items: NavItem[];
  collapsed: boolean;
}) {
  const { t } = useTranslation("nav");
  const { pathname } = useLocation();
  return items.map((item) => (
    <NavLink
      key={item.to}
      to={item.to}
      end={item.to === "/"}
      className={({ isActive }) =>
        `${styles.navLink} ${isNavItemActive(item.to, pathname, isActive) ? styles.navActive : ""}`
      }
      title={collapsed ? t(item.key) : undefined}
    >
      {({ isActive }) => {
        const active = isNavItemActive(item.to, pathname, isActive);
        return (
          <>
            <span className={styles.navIcon} aria-hidden>
              <NavIcon name={item.icon} active={active} />
            </span>
            {!collapsed && (
              <span className={styles.navLabel}>{t(item.key)}</span>
            )}
          </>
        );
      }}
    </NavLink>
  ));
}

function ShellMiniPlayer() {
  const { state } = usePlayback();
  if (!isPlayerVisible(state)) return null;
  return <MiniPlayer />;
}

export function AppShell() {
  const { t } = useTranslation(["nav", "common"]);
  const displayName = useInstanceDisplayName();
  const { user } = useAuth();
  const [collapsed, setCollapsed] = useState(false);
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [mobileSheet, setMobileSheet] = useState<"library" | "more" | null>(
    null,
  );
  const [searchQuery, setSearchQuery] = useState("");
  const {
    enabledModules,
    enabledFeatureModules,
    error: moduleLoadError,
    refresh: refreshModules,
  } = useModules();
  const navigate = useNavigate();
  const location = useLocation();
  const inCompactNav =
    location.pathname.startsWith("/books") ||
    location.pathname.startsWith("/comics") ||
    location.pathname.startsWith("/settings") ||
    location.pathname.startsWith("/admin");

  useEffect(() => {
    if (inCompactNav) setCollapsed(true);
  }, [inCompactNav]);

  useEffect(() => {
    setMobileSheet(null);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileSheet(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileSheet]);

  const visibleMediaNav = useMemo(
    () =>
      MEDIA_NAV.filter(
        (item) =>
          isNavKeyEnabled(item.key, enabledModules, enabledFeatureModules) &&
          (item.key !== "comics" ||
            user?.permissions.includes(PERMISSIONS.COMICS_READ) === true),
      ),
    [enabledModules, enabledFeatureModules, user],
  );
  const visibleSecondaryNav = useMemo(
    () =>
      SECONDARY_NAV.filter((item) =>
        isNavKeyEnabled(item.key, enabledModules, enabledFeatureModules),
      ),
    [enabledModules, enabledFeatureModules],
  );

  const inAdmin = location.pathname.startsWith("/admin");

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    if (searchQuery.trim()) {
      navigate(`/search?q=${encodeURIComponent(searchQuery.trim())}`);
    }
  }

  return (
    <RealtimeProvider>
      <PresenceStreamProvider>
        <PlaybackProvider>
          <PodcastSync />
          <div
            className={`${styles.shell} ${collapsed ? styles.collapsed : ""}`}
          >
            <aside className={styles.sidebar} aria-label="Primary navigation">
              <div className={styles.sidebarHeader}>
                {!collapsed && (
                  <Link
                    to="/"
                    className={styles.sidebarBrand}
                    aria-label="Feylore home"
                  >
                    <Logo size="sm" />
                    <span>{displayName}</span>
                  </Link>
                )}
                <button
                  type="button"
                  className={styles.sidebarToggle}
                  onClick={() => setCollapsed((c) => !c)}
                  aria-label="Toggle sidebar"
                  aria-expanded={!collapsed}
                >
                  <Icon
                    icon={collapsed ? UiForwardIcon : UiBackIcon}
                    size="sm"
                  />
                </button>
              </div>
              <SlidingBubbleGroup
                activeKey={location.pathname}
                variant="tonal"
                className={styles.sidebarNavStack}
              >
                <nav className={styles.navGroup} aria-label="Primary">
                  <NavItems items={PRIMARY_NAV} collapsed={collapsed} />
                </nav>
                <nav className={styles.navGroup} aria-label="Library">
                  {!collapsed && (
                    <div className={styles.sectionLabel}>Library</div>
                  )}
                  <NavItems items={visibleMediaNav} collapsed={collapsed} />
                </nav>
                <div className={styles.sidebarUtility}>
                  {moduleLoadError && (
                    <div role="alert">
                      <p>{t("nav:moduleNavigationUnavailable")}</p>
                      <button
                        type="button"
                        onClick={() => void refreshModules()}
                      >
                        {t("common:retry", { defaultValue: "Retry" })}
                      </button>
                    </div>
                  )}
                  <NavItems items={visibleSecondaryNav} collapsed={collapsed} />
                </div>
              </SlidingBubbleGroup>
            </aside>

            <header className={styles.header}>
              <Link
                to="/"
                className={styles.brandLink}
                aria-label="Feylore home"
              >
                <Logo size="xs" />
              </Link>
              {inAdmin ? (
                <div className={styles.adminSearch}>
                  <AdminSearchInput />
                </div>
              ) : (
                <form
                  className={styles.search}
                  onSubmit={submitSearch}
                  role="search"
                >
                  <div className={styles.searchField}>
                    <Icon icon={UiSearchIcon} size="sm" />
                    <input
                      className={styles.searchInput}
                      placeholder={t("common:search")}
                      aria-label={t("common:search")}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>
                </form>
              )}
              <div className={styles.headerActions}>
                <Button
                  size="sm"
                  variant={friendsOpen ? "tonal" : "subtle"}
                  onClick={() => setFriendsOpen((v) => !v)}
                  aria-expanded={friendsOpen}
                  aria-pressed={friendsOpen}
                  aria-label={t("common:friends", { defaultValue: "Friends" })}
                >
                  {t("common:friends", { defaultValue: "Friends" })}
                </Button>
                <HeaderAddButton />
                <AccountMenu />
              </div>
            </header>

            <main className={styles.main} id="main-content">
              <AppErrorBoundary>
                <Outlet />
              </AppErrorBoundary>
            </main>

            {friendsOpen && (
              <div
                style={{
                  position: "fixed",
                  insetBlockStart: "var(--header-height, 3.5rem)",
                  insetBlockEnd: 0,
                  insetInlineEnd: 0,
                  zIndex: 45,
                }}
              >
                <FriendsPanel onClose={() => setFriendsOpen(false)} />
              </div>
            )}

            {mobileSheet && (
              <div
                className={styles.mobileSheetBackdrop}
                role="presentation"
                onClick={() => setMobileSheet(null)}
              >
                <div
                  className={styles.mobileSheet}
                  role="dialog"
                  aria-modal="true"
                  aria-label={
                    mobileSheet === "library" ? "Library" : "More destinations"
                  }
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className={styles.mobileSheetHeader}>
                    <span className={styles.mobileSheetTitle}>
                      {mobileSheet === "library" ? "Library" : "More"}
                    </span>
                    <button
                      type="button"
                      className={styles.mobileSheetClose}
                      onClick={() => setMobileSheet(null)}
                      aria-label="Close"
                    >
                      <Icon icon={UiCloseIcon} size="sm" />
                    </button>
                  </div>
                  <div className={styles.mobileSheetGrid}>
                    {mobileSheet === "library" ? (
                      visibleMediaNav.map((item) => (
                        <NavLink
                          key={item.to}
                          to={item.to}
                          className={({ isActive }) =>
                            `${styles.mobileSheetItem} ${isActive ? styles.mobileActive : ""}`
                          }
                          onClick={() => setMobileSheet(null)}
                        >
                          <NavIcon name={item.icon} />
                          <span>{t(`nav:${item.key}`)}</span>
                        </NavLink>
                      ))
                    ) : (
                      <>
                        <NavLink
                          to="/universes"
                          className={({ isActive }) =>
                            `${styles.mobileSheetItem} ${isActive ? styles.mobileActive : ""}`
                          }
                          onClick={() => setMobileSheet(null)}
                        >
                          <NavIcon name="universes" />
                          <span>{t("nav:universes")}</span>
                        </NavLink>
                        {visibleSecondaryNav.map((item) => (
                          <NavLink
                            key={item.to}
                            to={item.to}
                            className={({ isActive }) =>
                              `${styles.mobileSheetItem} ${isActive ? styles.mobileActive : ""}`
                            }
                            onClick={() => setMobileSheet(null)}
                          >
                            <NavIcon name={item.icon} />
                            <span>{t(`nav:${item.key}`)}</span>
                          </NavLink>
                        ))}
                        <NavLink
                          to="/settings"
                          className={({ isActive }) =>
                            `${styles.mobileSheetItem} ${isActive ? styles.mobileActive : ""}`
                          }
                          onClick={() => setMobileSheet(null)}
                        >
                          <Icon icon={UiSettingsIcon} size="md" />
                          <span>{t("common:settings")}</span>
                        </NavLink>
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            <nav className={styles.mobileNav} aria-label="Mobile navigation">
              <NavLink
                to="/"
                end
                className={({ isActive }) =>
                  isActive ? styles.mobileActive : undefined
                }
              >
                <NavIcon name="home" />
                {t("nav:home")}
              </NavLink>
              <button
                type="button"
                className={`${styles.mobileNavButton} ${
                  mobileSheet === "library" ||
                  visibleMediaNav.some((m) =>
                    location.pathname.startsWith(m.to),
                  )
                    ? styles.mobileActive
                    : ""
                }`}
                aria-expanded={mobileSheet === "library"}
                onClick={() =>
                  setMobileSheet((prev) =>
                    prev === "library" ? null : "library",
                  )
                }
              >
                <NavIcon name="books" />
                Library
              </button>
              <NavLink
                to="/shelves"
                className={({ isActive }) =>
                  isActive ? styles.mobileActive : undefined
                }
              >
                <NavIcon name="shelves" />
                {t("nav:shelves")}
              </NavLink>
              <NavLink
                to="/search"
                className={({ isActive }) =>
                  isActive ? styles.mobileActive : undefined
                }
              >
                <Icon icon={UiSearchIcon} size="md" />
                {t("common:search")}
              </NavLink>
              <button
                type="button"
                className={`${styles.mobileNavButton} ${
                  mobileSheet === "more" ||
                  location.pathname.startsWith("/settings") ||
                  location.pathname.startsWith("/downloads")
                    ? styles.mobileActive
                    : ""
                }`}
                aria-expanded={mobileSheet === "more"}
                onClick={() =>
                  setMobileSheet((prev) => (prev === "more" ? null : "more"))
                }
              >
                <Icon icon={UiSettingsIcon} size="md" />
                More
              </button>
            </nav>

            <ShellMiniPlayer />
            <FullPlayer />
            <VideoPlayer />
          </div>
        </PlaybackProvider>
      </PresenceStreamProvider>
    </RealtimeProvider>
  );
}
