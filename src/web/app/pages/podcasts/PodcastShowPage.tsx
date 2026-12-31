import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import type {
  PodcastDiscoveryResult,
  PodcastSubscriptionPreferences,
} from "@shared/podcast-domain";
import type {
  PodcastEpisodeListItem,
  PodcastShowDetail,
} from "@shared/podcasts";
import type { PlaybackManifest } from "@shared/playback";
import { PERMISSIONS } from "@shared/permissions";
import { api, formatApiError } from "../../api";
import { useAuth, usePermission } from "../../auth-context";
import {
  isActivePlaybackSubject,
  usePlayback,
} from "../../../playback/context/PlaybackContext";
import { PodcastDownloads } from "./PodcastDownloads";
import { ItemTags } from "../ItemTags";
import { PodcastDescription } from "../../../components/podcasts/PodcastDescription";
import { WorkShelfDiscovery } from "../../../components/work-detail/WorkShelfDiscovery";
import { SubjectRatingControl } from "../../../components/ratings/SubjectRatingControl";
import { AlbumCover } from "../../../components/music/AlbumCover";
import {
  Button,
  Checkbox,
  Input,
  Select,
  TextArea,
} from "../../../components/primitives";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/Dialog";
import { LoadingState } from "../../../components/states";
import { Icon } from "../../../components/icons/Icon";
import {
  UiBookmarkIcon,
  UiHeartIcon,
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
  UiRefreshIcon,
  UiSelectedIcon,
  UiSettingsIcon,
} from "../../../components/icons/ui-icons";
import {
  formatPodcastDuration,
  formatPodcastRemaining,
  progressPercent,
} from "../../../components/podcasts/podcast-format";
import { podcastEpisodePath, podcastShowPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";
import px from "../../../components/podcasts/podcasts-experience.module.css";

export function PodcastDiscoverPage() {
  const canAddMedia = usePermission(PERMISSIONS.INGEST_WRITE);
  const [query, setQuery] = useState("");
  const [activeQueryLabel, setActiveQueryLabel] = useState(
    "Directory Results · Technology",
  );
  const [categories, setCategories] = useState<string[]>([]);
  const [results, setResults] = useState<PodcastDiscoveryResult[]>([]);
  const [providers, setProviders] = useState<{
    apple: boolean;
    podcastIndexConfigured: boolean;
  } | null>(null);
  const [searching, setSearching] = useState(true);
  const [subscribingUrl, setSubscribingUrl] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Dialogs: OPML portability & custom RSS/private feed
  const [opmlDialogOpen, setOpmlDialogOpen] = useState(false);
  const [feedDialogOpen, setFeedDialogOpen] = useState(false);

  const [opmlContent, setOpmlContent] = useState("");
  const [opmlImportPrivate, setOpmlImportPrivate] = useState(false);
  const [opmlExportPrivate, setOpmlExportPrivate] = useState(false);
  const [opmlBusy, setOpmlBusy] = useState(false);

  const [feedUrl, setFeedUrl] = useState("");
  const [feedPrivate, setFeedPrivate] = useState(false);
  const [feedAuthType, setFeedAuthType] = useState<"none" | "basic" | "bearer">(
    "none",
  );
  const [feedAuthUsername, setFeedAuthUsername] = useState("");
  const [feedAuthSecret, setFeedAuthSecret] = useState("");
  const [feedBusy, setFeedBusy] = useState(false);

  const runSearch = useCallback(async (term: string, label?: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setSearching(true);
    setStatusMsg(null);
    if (label) setActiveQueryLabel(label);
    try {
      const res = await api<{
        data: PodcastDiscoveryResult[];
        meta?: {
          providers: { apple: boolean; podcastIndexConfigured: boolean };
        };
      }>(`/podcasts/discover/search?q=${encodeURIComponent(trimmed)}&limit=18`);
      setResults(res.data ?? []);
      if (res.meta?.providers) setProviders(res.meta.providers);
    } catch (err) {
      setStatusMsg(formatApiError(err, "Search failed"));
    } finally {
      setSearching(false);
    }
  }, []);

  useEffect(() => {
    void api<{ data: string[] }>("/podcasts/discover/categories")
      .then((r) => setCategories(r.data ?? []))
      .catch(() => {});
    // Populate initial discovery catalog (local + Apple Podcasts / Podcast Index)
    void runSearch("technology", "Directory Results · Technology");
  }, [runSearch]);

  async function subscribeFromDiscovery(item: PodcastDiscoveryResult) {
    if (!item.feedUrl) return;
    setSubscribingUrl(item.feedUrl);
    setStatusMsg(null);
    try {
      await api("/podcasts/subscribe-feed", {
        method: "POST",
        body: JSON.stringify({ feedUrl: item.feedUrl, isPrivate: false }),
      });
      setResults((prev) =>
        prev.map((r) =>
          r.feedUrl === item.feedUrl ? { ...r, subscribed: true } : r,
        ),
      );
      setStatusMsg(`Subscribed to ${item.title}.`);
    } catch (err) {
      setStatusMsg(formatApiError(err, "Could not subscribe"));
    } finally {
      setSubscribingUrl(null);
    }
  }

  async function submitCustomFeed(e: React.FormEvent) {
    e.preventDefault();
    if (!feedUrl.trim()) return;
    setFeedBusy(true);
    setStatusMsg(null);
    try {
      await api("/podcasts/subscribe-feed", {
        method: "POST",
        body: JSON.stringify({
          feedUrl: feedUrl.trim(),
          isPrivate: feedPrivate || feedAuthType !== "none",
          authType: feedAuthType,
          authUsername: feedAuthUsername.trim() || undefined,
          authSecret: feedAuthSecret.trim() || undefined,
        }),
      });
      setFeedUrl("");
      setFeedAuthUsername("");
      setFeedAuthSecret("");
      setFeedDialogOpen(false);
      setStatusMsg("Subscribed to custom podcast feed.");
    } catch (err) {
      setStatusMsg(formatApiError(err, "Could not subscribe to feed"));
    } finally {
      setFeedBusy(false);
    }
  }

  async function submitOpmlImport(e: React.FormEvent) {
    e.preventDefault();
    if (!opmlContent.trim()) return;
    setOpmlBusy(true);
    setStatusMsg(null);
    try {
      const res = await api<{
        data: {
          totalParsed: number;
          subscribedCount: number;
          skippedCount: number;
          failed: Array<{ url: string; error: string }>;
        };
      }>("/podcasts/opml/import", {
        method: "POST",
        body: JSON.stringify({
          content: opmlContent,
          importAsPrivate: opmlImportPrivate,
        }),
      });
      const d = res.data;
      setOpmlContent("");
      setOpmlDialogOpen(false);
      setStatusMsg(
        `OPML import complete: ${d.subscribedCount} subscribed, ${d.skippedCount} skipped, ${d.failed.length} failed (out of ${d.totalParsed} feeds).`,
      );
    } catch (err) {
      setStatusMsg(formatApiError(err, "OPML import failed"));
    } finally {
      setOpmlBusy(false);
    }
  }

  async function triggerOpmlExport() {
    setOpmlBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch(
        `/api/v1/podcasts/opml/export?includePrivate=${opmlExportPrivate ? "true" : "false"}`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error(`Export failed (HTTP ${res.status})`);
      const excluded = Number(
        res.headers.get("x-feylore-excluded-private-count") ?? "0",
      );
      const xml = await res.text();
      const blob = new Blob([xml], { type: "text/x-opml+xml;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "feylore-podcasts.opml";
      a.click();
      URL.revokeObjectURL(url);
      setStatusMsg(
        excluded > 0
          ? `Exported OPML (${excluded} private feed${excluded === 1 ? "" : "s"} excluded by default).`
          : "Exported OPML subscriptions.",
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "OPML export failed");
    } finally {
      setOpmlBusy(false);
    }
  }

  return (
    <div className={mx.page}>
      <section className={mx.section} aria-label="Discover podcasts">
        <div className={mx.sectionHeader}>
          <div>
            <h1 className={mx.sectionTitle}>Discover Podcasts</h1>
            {providers && (
              <span className={mx.itemCardSub}>
                Directory: Apple Podcasts
                {providers.podcastIndexConfigured ? " + Podcast Index" : ""}
                {" · Local catalog"}
              </span>
            )}
          </div>
          <div className={mx.trackActions}>
            {canAddMedia ? (
              <Button
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => setFeedDialogOpen(true)}
              >
                + Add RSS / Private Feed
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="subtle"
              onClick={() => setOpmlDialogOpen(true)}
            >
              Import / Export OPML
            </Button>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query, `Results for "${query.trim()}"`);
          }}
          className={px.searchBar}
        >
          <div className={px.searchBarInput}>
            <Input
              type="search"
              placeholder="Search shows by title, host, or topic…"
              aria-label="Search podcasts"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <div className={px.searchBarBtn}>
            <Button type="submit" variant="primary" disabled={searching}>
              {searching ? "Searching…" : "Search"}
            </Button>
          </div>
        </form>

        {categories.length > 0 && (
          <div className={mx.badgeRow} aria-label="Browse categories">
            {categories.map((cat) => (
              <Button
                key={cat}
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => {
                  setQuery(cat);
                  void runSearch(cat, cat);
                }}
              >
                {cat}
              </Button>
            ))}
          </div>
        )}

        {statusMsg && (
          <div className={mx.statusToast} role="status">
            {statusMsg}
          </div>
        )}

        <div className={mx.sectionHeader}>
          <h2 className={mx.sectionTitle}>{activeQueryLabel}</h2>
        </div>

        {searching ? (
          <LoadingState />
        ) : results.length === 0 ? (
          <p className={mx.itemCardSub}>
            No podcasts found. Try another topic or subscribe directly via RSS
            feed URL.
          </p>
        ) : (
          <div className={px.discoverGrid}>
            {results.map((item, idx) => (
              <div
                key={`${item.feedUrl ?? item.title}-${idx}`}
                className={px.discoverCard}
              >
                {item.artworkUrl ? (
                  <img
                    src={item.artworkUrl}
                    alt=""
                    className={px.discoverArt}
                  />
                ) : (
                  <div className={px.discoverArt}>
                    <AlbumCover coverFileId={null} title={item.title} />
                  </div>
                )}
                <div className={px.discoverCardBody}>
                  <span className={mx.itemCardTitle}>
                    {item.localShowSlug ? (
                      <Link
                        to={podcastShowPath(item.localShowSlug)}
                        style={{ color: "inherit", textDecoration: "none" }}
                      >
                        {item.title}
                      </Link>
                    ) : (
                      item.title
                    )}
                  </span>
                  <span className={mx.itemCardSub}>
                    {[item.author, ...item.categories.slice(0, 2)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  <div className={mx.badgeRow} style={{ marginTop: "4px" }}>
                    <span className={mx.pill}>
                      {item.source === "apple"
                        ? "Apple Podcasts"
                        : item.source === "podcastindex"
                          ? "Podcast Index"
                          : "In Library"}
                    </span>
                    {item.subscribed && item.localShowSlug ? (
                      <Link
                        to={podcastShowPath(item.localShowSlug)}
                        className={mx.breadcrumbLink}
                      >
                        Open Show →
                      </Link>
                    ) : item.subscribed ? (
                      <span className={`${mx.pill} ${mx.pillAccent}`}>
                        Subscribed
                      </span>
                    ) : item.feedUrl && canAddMedia ? (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={subscribingUrl === item.feedUrl}
                        onClick={() => void subscribeFromDiscovery(item)}
                      >
                        {subscribingUrl === item.feedUrl
                          ? "Subscribing…"
                          : "Subscribe"}
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Custom RSS / Private Feed Subscription Dialog */}
      <Dialog open={feedDialogOpen} onOpenChange={setFeedDialogOpen}>
        <DialogContent aria-label="Subscribe to RSS or Private Feed">
          <DialogHeader>
            <DialogTitle>Add RSS or Private Feed</DialogTitle>
            <DialogDescription>
              Subscribe to any public RSS/Atom feed or authenticated private
              patron feed.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={submitCustomFeed}
            style={{
              padding: "var(--space-4)",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            <Input
              type="url"
              required
              placeholder="https://example.com/feed.xml"
              aria-label="Podcast RSS feed URL"
              value={feedUrl}
              onChange={(e) => setFeedUrl(e.target.value)}
            />
            <Select
              aria-label="Feed authentication"
              value={feedAuthType}
              onChange={(e) => {
                const v = e.target.value as "none" | "basic" | "bearer";
                setFeedAuthType(v);
                if (v !== "none") setFeedPrivate(true);
              }}
            >
              <option value="none">Public / URL-Token Feed</option>
              <option value="basic">Private · HTTP Basic Auth</option>
              <option value="bearer">Private · Bearer Token</option>
            </Select>
            {feedAuthType === "basic" && (
              <Input
                placeholder="Username"
                value={feedAuthUsername}
                onChange={(e) => setFeedAuthUsername(e.target.value)}
              />
            )}
            {feedAuthType !== "none" && (
              <Input
                type="password"
                placeholder={
                  feedAuthType === "basic" ? "Password" : "Bearer token"
                }
                value={feedAuthSecret}
                onChange={(e) => setFeedAuthSecret(e.target.value)}
              />
            )}
            <Checkbox
              isSelected={feedPrivate || feedAuthType !== "none"}
              onChange={(checked) => setFeedPrivate(checked)}
            >
              Private feed (isolated strictly to your account)
            </Checkbox>
            <div
              style={{
                display: "flex",
                justifyContent: "flex-end",
                gap: "var(--space-2)",
              }}
            >
              <Button
                type="button"
                variant="subtle"
                onClick={() => setFeedDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={feedBusy}>
                {feedBusy ? "Subscribing…" : "Subscribe"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* OPML 2.0 Import / Export Portability Dialog */}
      <Dialog open={opmlDialogOpen} onOpenChange={setOpmlDialogOpen}>
        <DialogContent size="wide" aria-label="OPML Subscriptions Portability">
          <DialogHeader>
            <DialogTitle>OPML 2.0 Subscriptions Portability</DialogTitle>
            <DialogDescription>
              Import subscriptions from another podcast app or export your
              subscribed feeds.
            </DialogDescription>
          </DialogHeader>
          <div
            style={{
              padding: "var(--space-4)",
              display: "grid",
              gap: "var(--space-4)",
            }}
          >
            {canAddMedia ? (
              <form
                onSubmit={submitOpmlImport}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-2)",
                }}
              >
                <h3 className={mx.sectionTitle}>Import OPML 2.0</h3>
                <TextArea
                  rows={4}
                  placeholder="Paste OPML XML markup here…"
                  aria-label="OPML XML content"
                  value={opmlContent}
                  onChange={(e) => setOpmlContent(e.target.value)}
                />
                <Checkbox
                  isSelected={opmlImportPrivate}
                  onChange={(checked) => setOpmlImportPrivate(checked)}
                >
                  Import these feeds as private (isolated to your account)
                </Checkbox>
                <div>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={opmlBusy || !opmlContent.trim()}
                  >
                    {opmlBusy ? "Importing…" : "Import OPML"}
                  </Button>
                </div>
              </form>
            ) : (
              <p>{"Adding podcast feeds requires Add Media access."}</p>
            )}

            <div
              style={{
                paddingTop: "var(--space-3)",
                borderTop: "1px solid var(--color-border)",
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-2)",
              }}
            >
              <h3 className={mx.sectionTitle}>Export OPML 2.0</h3>
              <p className={mx.itemCardSub}>
                Private feeds are excluded by default to protect secret-bearing
                URLs.
              </p>
              <Checkbox
                isSelected={opmlExportPrivate}
                onChange={(checked) => setOpmlExportPrivate(checked)}
              >
                Include private feeds in export (Warning: private feed URLs may
                contain personal tokens or credentials—store securely)
              </Checkbox>
              <div>
                <Button
                  type="button"
                  size="sm"
                  disabled={opmlBusy}
                  onClick={() => void triggerOpmlExport()}
                >
                  {opmlBusy ? "Exporting…" : "Download OPML"}
                </Button>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

type EpisodeFilter =
  "all" | "unplayed" | "in_progress" | "saved" | "downloaded" | "archived";

export function PodcastShowPage({ slug }: { slug: string }) {
  const { user } = useAuth();
  const {
    playManifest,
    state: playbackState,
    pause,
    resume,
    setSpokenSpeed,
  } = usePlayback();
  const [show, setShow] = useState<PodcastShowDetail | null>(null);
  const [episodes, setEpisodes] = useState<PodcastEpisodeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [epLoading, setEpLoading] = useState(false);
  const [filter, setFilter] = useState<EpisodeFilter>("all");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [prefsDialogOpen, setPrefsDialogOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyEpId, setBusyEpId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [prefs, setPrefs] = useState<PodcastSubscriptionPreferences>({
    autoDownloadMode: "off",
    keepLatestCount: 3,
    deleteAfterPlayed: false,
    notifyReleases: false,
    autoQueue: false,
    playbackSpeedOverride: null,
    customSortOrder: null,
  });

  const loadShow = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ data: PodcastShowDetail }>(
        `/podcasts/${encodeURIComponent(slug)}`,
      );
      setShow(res.data);
      const defaultSort =
        res.data.subscriptionPreferences?.customSortOrder ??
        (res.data.showType === "serial" ? "oldest" : "newest");
      setSort(defaultSort);
      if (res.data.subscriptionPreferences) {
        setPrefs(res.data.subscriptionPreferences);
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  const loadEpisodes = useCallback(
    async (f: EpisodeFilter, s: "newest" | "oldest") => {
      setEpLoading(true);
      try {
        const res = await api<{ data: PodcastEpisodeListItem[] }>(
          `/podcasts/${encodeURIComponent(slug)}/episodes?limit=80&filter=${f}&sort=${s}`,
        );
        setEpisodes(res.data ?? []);
      } finally {
        setEpLoading(false);
      }
    },
    [slug],
  );

  useEffect(() => {
    void loadShow();
  }, [loadShow]);

  useEffect(() => {
    if (!show) return;
    void loadEpisodes(filter, sort);
  }, [show, filter, sort, loadEpisodes]);

  // Pick primary CTA episode: Continue Series (first unplayed/in-progress) for serial, or Play Latest for episodic
  const primaryEpisode = useMemo(() => {
    const playable = episodes.filter((e) => e.liveStatus !== "live");
    if (playable.length === 0) return episodes[0] ?? null;
    if (show?.showType === "serial") {
      return (
        playable.find((e) => e.inboxStatus === "in_progress") ??
        playable.find((e) => e.inboxStatus !== "played") ??
        playable[0]!
      );
    }
    return (
      playable.find((e) => e.inboxStatus === "in_progress") ?? playable[0]!
    );
  }, [episodes, show?.showType]);

  // Group episodes by season when season metadata is present
  const seasonGroups = useMemo(() => {
    const hasSeasons = episodes.some((e) => e.seasonNumber != null);
    if (!hasSeasons) return [{ label: null as string | null, items: episodes }];
    const groups: Array<{
      label: string | null;
      items: PodcastEpisodeListItem[];
    }> = [];
    for (const ep of episodes) {
      const label =
        ep.seasonNumber != null ? `Season ${ep.seasonNumber}` : "Episodes";
      const last = groups[groups.length - 1];
      if (last && last.label === label) {
        last.items.push(ep);
      } else {
        groups.push({ label, items: [ep] });
      }
    }
    return groups;
  }, [episodes]);

  async function toggleFavorite() {
    if (!show) return;
    const next = !show.favorite;
    await api(`/podcasts/${encodeURIComponent(show.slug)}/favorite`, {
      method: "PUT",
      body: JSON.stringify({ favorite: next }),
    });
    setShow({ ...show, favorite: next });
  }

  async function toggleSubscription() {
    if (!show) return;
    setBusy(true);
    try {
      if (show.subscribed) {
        await api(`/podcasts/${encodeURIComponent(show.slug)}/subscribe`, {
          method: "DELETE",
        });
        setStatusMsg(
          "Unsubscribed. Your listening history and ratings are preserved.",
        );
      } else {
        await api(`/podcasts/${encodeURIComponent(show.slug)}/subscribe`, {
          method: "POST",
        });
        setStatusMsg("Subscribed to show.");
      }
      await loadShow();
    } catch (err) {
      setStatusMsg(formatApiError(err, "Could not update subscription"));
    } finally {
      setBusy(false);
    }
  }

  async function refreshNow() {
    if (!show) return;
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await api<{
        data: { status: string; episodesAdded: number; error?: string };
      }>(`/podcasts/${encodeURIComponent(show.slug)}/refresh`, {
        method: "POST",
      });
      setStatusMsg(
        res.data.status === "not_modified"
          ? "Feed up to date (304 Not Modified)."
          : res.data.status === "ok"
            ? `Feed refreshed (${res.data.episodesAdded} new episodes).`
            : `Refresh failed: ${res.data.error ?? "unknown error"}`,
      );
      await loadShow();
    } catch (err) {
      setStatusMsg(formatApiError(err, "Feed refresh failed"));
    } finally {
      setBusy(false);
    }
  }

  async function savePreferences(e: React.FormEvent) {
    e.preventDefault();
    if (!show) return;
    setBusy(true);
    try {
      await api(`/podcasts/${encodeURIComponent(show.slug)}/preferences`, {
        method: "PATCH",
        body: JSON.stringify(prefs),
      });
      setStatusMsg("Saved per-show playback and retention preferences.");
      setPrefsDialogOpen(false);
      await loadShow();
    } catch (err) {
      setStatusMsg(formatApiError(err, "Could not save preferences"));
    } finally {
      setBusy(false);
    }
  }

  async function runRetentionNow() {
    if (!show) return;
    setBusy(true);
    try {
      const res = await api<{ data: { trimmedCount: number } }>(
        `/podcasts/${encodeURIComponent(show.slug)}/retention`,
        { method: "POST" },
      );
      setStatusMsg(
        `Retention complete: ${res.data.trimmedCount} cached enclosure${res.data.trimmedCount === 1 ? "" : "s"} trimmed (saved, local, and in-progress episodes protected).`,
      );
      await loadEpisodes(filter, sort);
    } catch (err) {
      setStatusMsg(formatApiError(err, "Retention check failed"));
    } finally {
      setBusy(false);
    }
  }

  async function playEpisode(ep: PodcastEpisodeListItem) {
    if (
      isActivePlaybackSubject(playbackState, "podcast_episode", ep.id) &&
      playbackState.status === "playing"
    ) {
      pause();
      return;
    }
    if (
      isActivePlaybackSubject(playbackState, "podcast_episode", ep.id) &&
      playbackState.status === "paused"
    ) {
      resume();
      return;
    }
    setBusyEpId(ep.id);
    try {
      let repId = ep.representationId;
      if (!repId) {
        const prep = await api<{
          data: { representationId?: string; prepareError?: string };
        }>(
          `/podcasts/${encodeURIComponent(slug)}/episodes/${ep.slug}/prepare`,
          { method: "POST" },
        );
        repId = prep.data.representationId;
        if (!repId) {
          setStatusMsg(prep.data.prepareError ?? "Could not prepare episode");
          return;
        }
      }
      const mf = await api<{ data: PlaybackManifest }>(
        `/representations/${repId}/playback`,
      );
      if (show?.subscriptionPreferences?.playbackSpeedOverride) {
        setSpokenSpeed(show.subscriptionPreferences.playbackSpeedOverride);
      }
      await playManifest({ ...mf.data, sessionMode: "persistent" });
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Playback failed");
    } finally {
      setBusyEpId(null);
    }
  }

  async function playNext(epId: string) {
    await api("/podcasts/queue", {
      method: "POST",
      body: JSON.stringify({ episodeId: epId, placement: "next" }),
    });
    setStatusMsg("Added episode to top of Up Next queue.");
  }

  async function updateEpisodeState(
    epId: string,
    patch: {
      saved?: boolean;
      markCompleted?: boolean;
      inboxStatus?: "archived" | "new";
    },
  ) {
    await api(`/podcasts/episodes/${epId}/state`, {
      method: "PUT",
      body: JSON.stringify(patch),
    });
    await loadEpisodes(filter, sort);
  }

  if (loading) return <LoadingState />;
  if (!show) return <p role="alert">Podcast show not found.</p>;

  return (
    <div className={mx.page}>
      <section className={mx.heroCard}>
        <div className={mx.breadcrumbRow}>
          <Link to="/podcasts/shows" className={mx.breadcrumbLink}>
            ← Back to Shows
          </Link>
          <div className={mx.badgeRow}>
            <span className={mx.pill}>
              {show.showType === "serial" ? "Serial" : "Episodic"}
            </span>
            {show.isPrivate && (
              <span className={`${mx.pill} ${mx.pillAccent}`}>
                Private Feed
              </span>
            )}
            {show.local && <span className={mx.pill}>Local / Archived</span>}
            {show.explicit && <span className={mx.pill}>Explicit</span>}
          </div>
        </div>

        <div className={mx.heroGrid}>
          <div className={mx.artworkBox}>
            <AlbumCover
              coverFileId={show.coverFileId ?? null}
              title={show.title}
            />
          </div>

          <div className={mx.heroMeta}>
            <h1 className={mx.title}>{show.title}</h1>
            {show.author && <p className={mx.artistLine}>{show.author}</p>}

            <div className={mx.factStrip}>
              {show.categories && show.categories.length > 0 && (
                <span className={mx.factItem}>
                  {show.categories.slice(0, 3).join(", ")}
                </span>
              )}
              {show.language && (
                <span className={mx.factItem}>
                  {show.language.toUpperCase()}
                </span>
              )}
              {show.websiteUrl && (
                <a
                  href={show.websiteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={mx.breadcrumbLink}
                >
                  Website ↗
                </a>
              )}
            </div>

            {show.persons && show.persons.length > 0 && (
              <div className={mx.badgeRow}>
                {show.persons.slice(0, 6).map((p, i) => (
                  <span key={`${p.name}-${i}`} className={mx.pill}>
                    {p.name}
                    {p.role ? ` · ${p.role}` : ""}
                  </span>
                ))}
              </div>
            )}

            {show.funding && show.funding.length > 0 && (
              <div className={mx.badgeRow}>
                {show.funding.map((f, i) => (
                  <a
                    key={`${f.url}-${i}`}
                    href={f.url}
                    target="_blank"
                    rel="noreferrer"
                    className={mx.breadcrumbLink}
                  >
                    ♥ {f.label || "Support Show"} ↗
                  </a>
                ))}
              </div>
            )}
          </div>

          <div className={mx.actionBar}>
            {primaryEpisode && (
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={busyEpId === primaryEpisode.id}
                onClick={() => void playEpisode(primaryEpisode)}
              >
                <Icon icon={UiPlayIcon} size="sm" />
                {show.showType === "serial"
                  ? "Continue Series"
                  : primaryEpisode.inboxStatus === "in_progress"
                    ? "Resume Episode"
                    : "Play Latest"}
              </Button>
            )}
            {!show.local && (
              <Button
                type="button"
                variant={show.subscribed ? "default" : "primary"}
                size="sm"
                disabled={busy}
                onClick={() => void toggleSubscription()}
              >
                {show.subscribed ? "Subscribed" : "Subscribe"}
              </Button>
            )}
            <Button
              type="button"
              variant={show.favorite ? "primary" : "subtle"}
              size="sm"
              aria-pressed={Boolean(show.favorite)}
              onClick={() => void toggleFavorite()}
            >
              <Icon icon={UiHeartIcon} size="sm" />
              {show.favorite ? "Favorited" : "Favorite"}
            </Button>
            {!show.local && (
              <Button
                type="button"
                variant="subtle"
                size="sm"
                iconOnly
                disabled={busy}
                aria-label="Refresh feed"
                title="Refresh feed"
                onClick={() => void refreshNow()}
              >
                <Icon icon={UiRefreshIcon} size="sm" />
              </Button>
            )}
            {show.subscribed && (
              <Button
                type="button"
                variant="subtle"
                size="sm"
                iconOnly
                aria-label="Show settings and feed health"
                title="Show settings and feed health"
                onClick={() => setPrefsDialogOpen(true)}
              >
                <Icon icon={UiSettingsIcon} size="sm" />
              </Button>
            )}
          </div>
        </div>

        {/* Full-width description flows cleanly beneath artwork on mobile & desktop */}
        {show.description && (
          <div className={px.heroDescription}>
            <PodcastDescription text={show.description} />
          </div>
        )}

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "8px",
            alignItems: "center",
          }}
        >
          <ItemTags type="podcast" id={show.id} title={show.title} />
          <WorkShelfDiscovery subjectType="podcast" subjectId={show.id} />
        </div>

        <div className={px.compactRatingRow}>
          <SubjectRatingControl
            subjectType="podcast"
            subjectId={show.id}
            moduleId="podcasts"
          />
        </div>
      </section>

      {statusMsg && (
        <div className={mx.statusToast} role="status">
          {statusMsg}
        </div>
      )}

      <section className={mx.section} aria-label="Episodes">
        <div className={px.filterToolbar}>
          <div
            className={mx.tabStrip}
            role="tablist"
            aria-label="Filter episodes"
          >
            {(
              [
                { id: "all", label: "All" },
                { id: "unplayed", label: "Unplayed" },
                { id: "in_progress", label: "In Progress" },
                { id: "saved", label: "Saved" },
                { id: "downloaded", label: "Cached / Local" },
                { id: "archived", label: "Archived" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                className={`${mx.tabBtn} ${filter === tab.id ? mx.tabBtnActive : ""}`}
                onClick={() => setFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <Select
            aria-label="Sort episodes"
            value={sort}
            onChange={(e) => setSort(e.target.value as "newest" | "oldest")}
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First (Serial)</option>
          </Select>
        </div>

        {epLoading ? (
          <LoadingState />
        ) : episodes.length === 0 ? (
          <p className={mx.itemCardSub}>No episodes match this filter.</p>
        ) : (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
            }}
          >
            {seasonGroups.map((group, gIdx) => (
              <div
                key={`${group.label ?? "all"}-${gIdx}`}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: "var(--space-2)",
                }}
              >
                {group.label && (
                  <div className={px.seasonHeader}>
                    <span>{group.label}</span>
                    <span>
                      {group.items.length} episode
                      {group.items.length === 1 ? "" : "s"}
                    </span>
                  </div>
                )}
                <ul className={px.epList}>
                  {group.items.map((ep) => {
                    const isPlaying =
                      isActivePlaybackSubject(
                        playbackState,
                        "podcast_episode",
                        ep.id,
                      ) && playbackState.status === "playing";
                    const pct = progressPercent(
                      ep.positionSeconds,
                      ep.durationSeconds,
                    );
                    const durationLabel =
                      ep.positionSeconds && ep.positionSeconds > 0
                        ? formatPodcastRemaining(
                            ep.durationSeconds,
                            ep.positionSeconds,
                          )
                        : formatPodcastDuration(ep.durationSeconds);
                    return (
                      <li
                        key={ep.id}
                        className={`${px.epRow} ${isPlaying ? px.epRowActive : ""}`}
                      >
                        <div className={px.epThumb}>
                          <AlbumCover
                            coverFileId={
                              ep.coverFileId ?? show.coverFileId ?? null
                            }
                            title={ep.title}
                          />
                        </div>
                        <div className={px.epMain}>
                          <div className={mx.badgeRow}>
                            <Link
                              to={podcastEpisodePath(slug, ep.slug)}
                              className={px.epTitle}
                            >
                              {ep.title}
                            </Link>
                            {ep.liveStatus === "live" && (
                              <span className={`${mx.pill} ${mx.pillAccent}`}>
                                LIVE
                              </span>
                            )}
                            {ep.episodeType && ep.episodeType !== "full" && (
                              <span className={mx.pill}>{ep.episodeType}</span>
                            )}
                            {ep.inboxStatus === "played" && (
                              <span className={mx.pill}>Played</span>
                            )}
                          </div>
                          <span className={px.epSub}>
                            {ep.publishedAt && (
                              <span>{ep.publishedAt.slice(0, 10)}</span>
                            )}
                            {durationLabel && <span>· {durationLabel}</span>}
                            {ep.hasChapters && <span>· Chapters</span>}
                            {ep.hasTranscript && <span>· Transcript</span>}
                            {ep.mediaStorageKind &&
                              ep.mediaStorageKind !== "remote" && (
                                <span>
                                  · {ep.mediaStorageKind.toUpperCase()}
                                </span>
                              )}
                          </span>
                          {pct > 0 && pct < 100 && (
                            <div className={px.progressBarTrack} aria-hidden>
                              <div
                                className={px.progressBarFill}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          )}
                        </div>
                        <div className={px.epActions}>
                          <Button
                            type="button"
                            size="sm"
                            variant={isPlaying ? "primary" : "subtle"}
                            iconOnly
                            disabled={busyEpId === ep.id}
                            aria-label={
                              isPlaying
                                ? `Pause ${ep.title}`
                                : `Play ${ep.title}`
                            }
                            onClick={() => void playEpisode(ep)}
                          >
                            <Icon
                              icon={isPlaying ? UiPauseIcon : UiPlayIcon}
                              size="sm"
                            />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="subtle"
                            iconOnly
                            aria-label={`Play ${ep.title} next`}
                            title="Play Next"
                            onClick={() => void playNext(ep.id)}
                          >
                            <Icon icon={UiQueueIcon} size="sm" />
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={ep.saved ? "primary" : "subtle"}
                            iconOnly
                            aria-label={
                              ep.saved
                                ? `Unsave ${ep.title}`
                                : `Save ${ep.title}`
                            }
                            title={ep.saved ? "Saved" : "Save"}
                            onClick={() =>
                              void updateEpisodeState(ep.id, {
                                saved: !ep.saved,
                              })
                            }
                          >
                            <Icon icon={UiBookmarkIcon} size="sm" />
                          </Button>
                          {ep.inboxStatus !== "played" && (
                            <Button
                              type="button"
                              size="sm"
                              variant="subtle"
                              iconOnly
                              aria-label={`Mark ${ep.title} played`}
                              title="Mark Played"
                              onClick={() =>
                                void updateEpisodeState(ep.id, {
                                  markCompleted: true,
                                })
                              }
                            >
                              <Icon icon={UiSelectedIcon} size="sm" />
                            </Button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Contextual Per-Show Preferences & Feed Health Dialog */}
      <Dialog open={prefsDialogOpen} onOpenChange={setPrefsDialogOpen}>
        <DialogContent size="wide" aria-label="Show Settings and Feed Health">
          <DialogHeader>
            <DialogTitle>{show.title} — Settings &amp; Feed Health</DialogTitle>
            <DialogDescription>
              Configure per-show playback speed, server cache retention, and
              inspect RSS sync health.
            </DialogDescription>
          </DialogHeader>
          <div
            style={{
              padding: "var(--space-4)",
              display: "grid",
              gap: "var(--space-4)",
            }}
          >
            <form
              onSubmit={savePreferences}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              <div className={mx.inlineForm} style={{ border: 0, padding: 0 }}>
                <label
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "4px",
                    fontSize: "0.8rem",
                  }}
                >
                  Auto-Cache Policy
                  <Select
                    value={prefs.autoDownloadMode}
                    onChange={(e) =>
                      setPrefs({
                        ...prefs,
                        autoDownloadMode: e.target
                          .value as PodcastSubscriptionPreferences["autoDownloadMode"],
                      })
                    }
                  >
                    <option value="off">Off (stream on demand)</option>
                    <option value="latest_n">Keep latest N episodes</option>
                    <option value="all_new">Cache all new episodes</option>
                  </Select>
                </label>

                <label
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "4px",
                    fontSize: "0.8rem",
                  }}
                >
                  Keep Latest Count
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={prefs.keepLatestCount}
                    onChange={(e) =>
                      setPrefs({
                        ...prefs,
                        keepLatestCount: Number(e.target.value) || 0,
                      })
                    }
                  />
                </label>

                <label
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "4px",
                    fontSize: "0.8rem",
                  }}
                >
                  Playback Speed Override
                  <Select
                    value={prefs.playbackSpeedOverride?.toString() ?? ""}
                    onChange={(e) =>
                      setPrefs({
                        ...prefs,
                        playbackSpeedOverride: e.target.value
                          ? Number(e.target.value)
                          : null,
                      })
                    }
                  >
                    <option value="">Use Global Default</option>
                    <option value="0.75">0.75×</option>
                    <option value="1">1.0×</option>
                    <option value="1.25">1.25×</option>
                    <option value="1.5">1.5×</option>
                    <option value="1.75">1.75×</option>
                    <option value="2">2.0×</option>
                  </Select>
                </label>

                <label
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: "4px",
                    fontSize: "0.8rem",
                  }}
                >
                  Episode Order Override
                  <Select
                    value={prefs.customSortOrder ?? ""}
                    onChange={(e) =>
                      setPrefs({
                        ...prefs,
                        customSortOrder: (e.target.value || null) as
                          "newest" | "oldest" | null,
                      })
                    }
                  >
                    <option value="">
                      Show Default (
                      {show.showType === "serial"
                        ? "Oldest First"
                        : "Newest First"}
                      )
                    </option>
                    <option value="newest">Newest First</option>
                    <option value="oldest">Oldest First (Serial)</option>
                  </Select>
                </label>
              </div>

              <Checkbox
                isSelected={prefs.deleteAfterPlayed}
                onChange={(checked) =>
                  setPrefs({ ...prefs, deleteAfterPlayed: checked })
                }
              >
                Prune temporary server cache after played (protects saved,
                queued, and local files)
              </Checkbox>
              <Checkbox
                isSelected={prefs.notifyReleases ?? false}
                onChange={(notifyReleases) =>
                  setPrefs({ ...prefs, notifyReleases })
                }
              >
                Notify me about new episodes
              </Checkbox>
              <Checkbox
                isSelected={prefs.autoQueue}
                onChange={(checked) =>
                  setPrefs({ ...prefs, autoQueue: checked })
                }
              >
                Auto-add new episodes to Up Next
              </Checkbox>

              <div className={mx.trackActions}>
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={busy}
                >
                  Save Preferences
                </Button>
                <Button
                  type="button"
                  variant="subtle"
                  size="sm"
                  disabled={busy}
                  onClick={() => void runRetentionNow()}
                >
                  Run Cache Retention Now
                </Button>
              </div>
            </form>

            {show.subscribed &&
              !show.local &&
              user?.permissions.includes(PERMISSIONS.DOWNLOADS_MANAGE) &&
              user.permissions.includes(PERMISSIONS.FILES_STREAM) && (
                <div
                  style={{
                    paddingTop: "var(--space-3)",
                    borderTop: "1px solid var(--color-border)",
                  }}
                >
                  <PodcastDownloads
                    key={user.id + ":" + show.id}
                    userId={user.id}
                    showId={show.id}
                    slug={show.slug}
                  />
                </div>
              )}

            {show.feedHealth && (
              <div
                style={{
                  paddingTop: "var(--space-3)",
                  borderTop: "1px solid var(--color-border)",
                  display: "grid",
                  gap: "4px",
                }}
              >
                <h3 className={mx.sectionTitle}>Feed Health</h3>
                <span className={mx.itemCardSub}>
                  Last HTTP Status: {show.feedHealth.lastHttpStatus ?? "—"} ·
                  Auth: {show.feedHealth.authType.toUpperCase()}
                  {show.feedHealth.locked ? " · podcast:locked" : ""}
                </span>
                <span className={mx.itemCardSub}>
                  Last Fetched:{" "}
                  {show.feedHealth.lastFetchedAt
                    ? new Date(show.feedHealth.lastFetchedAt).toLocaleString()
                    : "Never"}{" "}
                  · Next Due:{" "}
                  {show.feedHealth.nextFetchAt
                    ? new Date(show.feedHealth.nextFetchAt).toLocaleString()
                    : "Scheduled"}
                </span>
                <span className={mx.itemCardSub}>
                  Consecutive Failures: {show.feedHealth.consecutiveFailures}
                </span>
                {show.feedHealth.lastError && (
                  <p
                    style={{
                      color: "var(--color-danger, #ef4444)",
                      fontSize: "0.82rem",
                      margin: "4px 0 0",
                    }}
                  >
                    Last Error: {show.feedHealth.lastError}
                  </p>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
