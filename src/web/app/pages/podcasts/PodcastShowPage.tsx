import { useCallback, useEffect, useState } from "react";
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
import { useAuth } from "../../auth-context";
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
import { Button, Input, Select } from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { Icon } from "../../../components/icons/Icon";
import {
  UiHeartIcon,
  UiPauseIcon,
  UiPlayIcon,
  UiQueueIcon,
  UiRefreshIcon,
} from "../../../components/icons/ui-icons";
import { podcastEpisodePath, podcastShowPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";

function formatDuration(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return "";
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${Math.max(1, m)} min`;
}

export function PodcastDiscoverPage() {
  const [query, setQuery] = useState("");
  const [categories, setCategories] = useState<string[]>([]);
  const [results, setResults] = useState<PodcastDiscoveryResult[]>([]);
  const [providers, setProviders] = useState<{
    apple: boolean;
    podcastIndexConfigured: boolean;
  } | null>(null);
  const [searching, setSearching] = useState(false);
  const [subscribingUrl, setSubscribingUrl] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // OPML import/export state
  const [opmlContent, setOpmlContent] = useState("");
  const [opmlImportPrivate, setOpmlImportPrivate] = useState(false);
  const [opmlExportPrivate, setOpmlExportPrivate] = useState(false);
  const [opmlBusy, setOpmlBusy] = useState(false);

  useEffect(() => {
    void api<{ data: string[] }>("/podcasts/discover/categories")
      .then((r) => setCategories(r.data ?? []))
      .catch(() => {});
  }, []);

  const runSearch = useCallback(async (term: string) => {
    const trimmed = term.trim();
    if (!trimmed) return;
    setSearching(true);
    setStatusMsg(null);
    try {
      const res = await api<{
        data: PodcastDiscoveryResult[];
        meta?: { providers: { apple: boolean; podcastIndexConfigured: boolean } };
      }>(`/podcasts/discover/search?q=${encodeURIComponent(trimmed)}&limit=24`);
      setResults(res.data ?? []);
      if (res.meta?.providers) setProviders(res.meta.providers);
    } catch (err) {
      setStatusMsg(formatApiError(err, "Search failed"));
    } finally {
      setSearching(false);
    }
  }, []);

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

  async function handleOpmlFile(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    setOpmlContent(text);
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
          <h1 className={mx.sectionTitle}>Discover Podcasts</h1>
          {providers && (
            <span className={mx.itemCardSub}>
              Sources: Apple Podcasts
              {providers.podcastIndexConfigured
                ? " + Podcast Index"
                : " (Podcast Index not configured)"}
            </span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runSearch(query);
          }}
          className={mx.inlineForm}
        >
          <Input
            type="search"
            placeholder="Search shows by title, host, or topic…"
            aria-label="Search podcasts"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button type="submit" variant="primary" disabled={searching}>
            {searching ? "Searching…" : "Search"}
          </Button>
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
                  void runSearch(cat);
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

        {searching ? (
          <LoadingState />
        ) : results.length > 0 ? (
          <div className={mx.cardList}>
            {results.map((item, idx) => (
              <div
                key={`${item.feedUrl ?? item.title}-${idx}`}
                className={mx.itemCard}
              >
                <div style={{ display: "flex", gap: "12px", alignItems: "center", minWidth: 0, flex: 1 }}>
                  {item.artworkUrl ? (
                    <img
                      src={item.artworkUrl}
                      alt=""
                      width={56}
                      height={56}
                      style={{
                        borderRadius: "var(--radius-sm)",
                        objectFit: "cover",
                        flexShrink: 0,
                      }}
                    />
                  ) : null}
                  <div className={mx.itemCardMain}>
                    <div className={mx.badgeRow}>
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
                      <span className={mx.pill}>
                        {item.source === "apple"
                          ? "Apple Podcasts"
                          : item.source === "podcastindex"
                            ? "Podcast Index"
                            : "In Library"}
                      </span>
                    </div>
                    <span className={mx.itemCardSub}>
                      {[item.author, ...item.categories.slice(0, 2)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                </div>
                <div className={mx.trackActions}>
                  {item.subscribed && item.localShowSlug ? (
                    <Link
                      to={podcastShowPath(item.localShowSlug)}
                      className={mx.breadcrumbLink}
                    >
                      Open Show
                    </Link>
                  ) : item.subscribed ? (
                    <span className={`${mx.pill} ${mx.pillAccent}`}>
                      Subscribed
                    </span>
                  ) : item.feedUrl ? (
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
            ))}
          </div>
        ) : null}
      </section>

      <section className={mx.section} aria-label="OPML import and export">
        <div className={mx.sectionHeader}>
          <h2 className={mx.sectionTitle}>OPML Subscriptions Portability</h2>
        </div>

        <div className={mx.twoCol}>
          <form onSubmit={submitOpmlImport} className={mx.heroCard}>
            <h3 className={mx.sectionTitle}>Import OPML 2.0</h3>
            <p className={mx.itemCardSub}>
              Upload an `.opml` / `.xml` file or paste OPML markup to subscribe
              to feeds in bulk.
            </p>
            <input
              type="file"
              accept=".opml,.xml,text/xml,text/x-opml"
              onChange={(e) => void handleOpmlFile(e.target.files?.[0])}
            />
            <textarea
              rows={4}
              placeholder="Paste OPML XML here…"
              value={opmlContent}
              onChange={(e) => setOpmlContent(e.target.value)}
              style={{
                width: "100%",
                padding: "8px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid var(--color-border)",
                background: "var(--color-bg)",
                color: "var(--color-text)",
                fontFamily: "var(--font-mono, monospace)",
                fontSize: "0.8rem",
              }}
            />
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "8px",
                fontSize: "0.85rem",
              }}
            >
              <input
                type="checkbox"
                checked={opmlImportPrivate}
                onChange={(e) => setOpmlImportPrivate(e.target.checked)}
              />
              Import these feeds as private (isolated to your account)
            </label>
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

          <div className={mx.heroCard}>
            <h3 className={mx.sectionTitle}>Export OPML 2.0</h3>
            <p className={mx.itemCardSub}>
              Export your subscribed podcast feeds for use in other podcast
              apps. Private feeds are excluded by default to protect
              secret-bearing URLs.
            </p>
            <label
              style={{
                display: "inline-flex",
                alignItems: "flex-start",
                gap: "8px",
                fontSize: "0.85rem",
              }}
            >
              <input
                type="checkbox"
                checked={opmlExportPrivate}
                onChange={(e) => setOpmlExportPrivate(e.target.checked)}
              />
              <span>
                Include private feeds in export{" "}
                <strong>
                  (Warning: private feed URLs may contain personal tokens or
                  credentials—store the exported file securely)
                </strong>
              </span>
            </label>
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
      </section>
    </div>
  );
}

type EpisodeFilter =
  | "all"
  | "unplayed"
  | "in_progress"
  | "saved"
  | "downloaded"
  | "archived";

export function PodcastShowPage({ slug }: { slug: string }) {
  const { user } = useAuth();
  const { playManifest, state: playbackState, pause, resume } = usePlayback();
  const [show, setShow] = useState<PodcastShowDetail | null>(null);
  const [episodes, setEpisodes] = useState<PodcastEpisodeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [epLoading, setEpLoading] = useState(false);
  const [filter, setFilter] = useState<EpisodeFilter>("all");
  const [sort, setSort] = useState<"newest" | "oldest">("newest");
  const [showPrefs, setShowPrefs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [busyEpId, setBusyEpId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Per-show preferences form state
  const [prefs, setPrefs] = useState<PodcastSubscriptionPreferences>({
    autoDownloadMode: "off",
    keepLatestCount: 3,
    deleteAfterPlayed: false,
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
      } else if (show.feedUrl) {
        await api("/podcasts/subscribe-feed", {
          method: "POST",
          body: JSON.stringify({ feedUrl: show.feedUrl, isPrivate: false }),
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
      const res = await api<{
        data: { trimmedCount: number };
      }>(`/podcasts/${encodeURIComponent(show.slug)}/retention`, {
        method: "POST",
      });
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
        }>(`/podcasts/${encodeURIComponent(slug)}/episodes/${ep.slug}/prepare`, {
          method: "POST",
        });
        repId = prep.data.representationId;
        if (!repId) {
          setStatusMsg(prep.data.prepareError ?? "Could not prepare episode");
          return;
        }
      }
      const mf = await api<{ data: PlaybackManifest }>(
        `/representations/${repId}/playback`,
      );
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
    patch: { saved?: boolean; markCompleted?: boolean; inboxStatus?: "archived" | "new" },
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
              <span className={`${mx.pill} ${mx.pillAccent}`}>Private Feed</span>
            )}
            {show.local && <span className={mx.pill}>Local / Archived</span>}
            {show.explicit && <span className={mx.pill}>Explicit</span>}
          </div>
        </div>

        <div className={mx.heroGrid}>
          <div className={mx.artworkBox}>
            <AlbumCover coverFileId={show.coverFileId ?? null} title={show.title} />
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
                  Language: {show.language.toUpperCase()}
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

            {show.description && <PodcastDescription text={show.description} />}

            {show.persons && show.persons.length > 0 && (
              <div className={mx.badgeRow}>
                {show.persons.slice(0, 6).map((p, i) => (
                  <span key={`${p.name}-${i}`} className={mx.pill}>
                    {p.name}
                    {p.role ? ` (${p.role})` : ""}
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

            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px", alignItems: "center" }}>
              <ItemTags type="podcast" id={show.id} title={show.title} />
              <WorkShelfDiscovery subjectType="podcast" subjectId={show.id} />
            </div>
          </div>

          <div className={mx.actionBar}>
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
                disabled={busy}
                onClick={() => void refreshNow()}
              >
                <Icon icon={UiRefreshIcon} size="sm" />
                Refresh Feed
              </Button>
            )}
            {show.subscribed && (
              <Button
                type="button"
                variant="subtle"
                size="sm"
                onClick={() => setShowPrefs((v) => !v)}
              >
                {showPrefs ? "Hide Settings & Health" : "Settings & Feed Health"}
              </Button>
            )}
          </div>
        </div>

        <div style={{ paddingTop: "var(--space-2)", borderTop: "1px solid var(--color-border)" }}>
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

      {showPrefs && (
        <section className={mx.twoCol} aria-label="Show preferences and feed health">
          <form onSubmit={savePreferences} className={mx.heroCard}>
            <h2 className={mx.sectionTitle}>Per-Show Playback &amp; Retention</h2>
            <div className={mx.inlineForm} style={{ border: 0, padding: 0 }}>
              <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "0.8rem" }}>
                Auto-Cache Policy
                <Select
                  value={prefs.autoDownloadMode}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      autoDownloadMode: e.target.value as PodcastSubscriptionPreferences["autoDownloadMode"],
                    })
                  }
                >
                  <option value="off">Off (stream on demand)</option>
                  <option value="latest_n">Keep latest N episodes</option>
                  <option value="all_new">Cache all new episodes</option>
                </Select>
              </label>

              <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "0.8rem" }}>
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

              <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "0.8rem" }}>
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

              <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "0.8rem" }}>
                Episode Order Override
                <Select
                  value={prefs.customSortOrder ?? ""}
                  onChange={(e) =>
                    setPrefs({
                      ...prefs,
                      customSortOrder: (e.target.value || null) as
                        | "newest"
                        | "oldest"
                        | null,
                    })
                  }
                >
                  <option value="">
                    Show Default ({show.showType === "serial" ? "Oldest First" : "Newest First"})
                  </option>
                  <option value="newest">Newest First</option>
                  <option value="oldest">Oldest First (Serial)</option>
                </Select>
              </label>
            </div>

            <div className={mx.badgeRow}>
              <label style={{ display: "inline-flex", gap: "6px", fontSize: "0.85rem" }}>
                <input
                  type="checkbox"
                  checked={prefs.deleteAfterPlayed}
                  onChange={(e) =>
                    setPrefs({ ...prefs, deleteAfterPlayed: e.target.checked })
                  }
                />
                Prune temporary server cache after played (never deletes saved or local files)
              </label>
              <label style={{ display: "inline-flex", gap: "6px", fontSize: "0.85rem" }}>
                <input
                  type="checkbox"
                  checked={prefs.autoQueue}
                  onChange={(e) =>
                    setPrefs({ ...prefs, autoQueue: e.target.checked })
                  }
                />
                Auto-add new episodes to Up Next
              </label>
            </div>

            <div className={mx.trackActions}>
              <Button type="submit" variant="primary" size="sm" disabled={busy}>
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

          {show.feedHealth && (
            <div className={mx.heroCard}>
              <h2 className={mx.sectionTitle}>Feed Health</h2>
              <div className={mx.itemCardMain}>
                <span className={mx.itemCardSub}>
                  Last HTTP Status: {show.feedHealth.lastHttpStatus ?? "—"}
                </span>
                <span className={mx.itemCardSub}>
                  Last Fetched:{" "}
                  {show.feedHealth.lastFetchedAt
                    ? new Date(show.feedHealth.lastFetchedAt).toLocaleString()
                    : "Never"}
                </span>
                <span className={mx.itemCardSub}>
                  Next Due Sync:{" "}
                  {show.feedHealth.nextFetchAt
                    ? new Date(show.feedHealth.nextFetchAt).toLocaleString()
                    : "Scheduled"}
                </span>
                <span className={mx.itemCardSub}>
                  Consecutive Failures: {show.feedHealth.consecutiveFailures}
                </span>
                <span className={mx.itemCardSub}>
                  Auth: {show.feedHealth.authType.toUpperCase()}
                  {show.feedHealth.locked ? " · podcast:locked" : ""}
                </span>
                {show.feedHealth.lastError && (
                  <p style={{ color: "var(--color-danger, #ef4444)", fontSize: "0.82rem", margin: "4px 0 0" }}>
                    Last Error: {show.feedHealth.lastError}
                  </p>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {show.subscribed &&
        !show.local &&
        user?.permissions.includes(PERMISSIONS.DOWNLOADS_MANAGE) &&
        user.permissions.includes(PERMISSIONS.FILES_STREAM) && (
          <PodcastDownloads
            key={user.id + ":" + show.id}
            userId={user.id}
            showId={show.id}
            slug={show.slug}
          />
        )}

      <section className={mx.section} aria-label="Episodes">
        <div className={mx.sectionHeader}>
          <div className={mx.tabStrip} role="tablist" aria-label="Filter episodes">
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
          <ol className={mx.trackList}>
            {episodes.map((ep, idx) => {
              const isPlaying =
                isActivePlaybackSubject(
                  playbackState,
                  "podcast_episode",
                  ep.id,
                ) && playbackState.status === "playing";
              return (
                <li
                  key={ep.id}
                  className={`${mx.trackRow} ${isPlaying ? mx.trackRowActive : ""}`}
                >
                  <span className={mx.trackNum}>
                    {ep.episodeNumber ?? idx + 1}
                  </span>
                  <div className={mx.trackMain}>
                    <div className={mx.badgeRow}>
                      <Link
                        to={podcastEpisodePath(slug, ep.slug)}
                        className={mx.trackTitle}
                        style={{ textDecoration: "none" }}
                      >
                        {ep.title}
                      </Link>
                      {ep.liveStatus === "live" && (
                        <span className={`${mx.pill} ${mx.pillAccent}`}>LIVE</span>
                      )}
                      {ep.episodeType && ep.episodeType !== "full" && (
                        <span className={mx.pill}>{ep.episodeType}</span>
                      )}
                      {ep.inboxStatus === "played" && (
                        <span className={mx.pill}>Played</span>
                      )}
                    </div>
                    <span className={mx.trackSub}>
                      {[
                        ep.publishedAt?.slice(0, 10),
                        ep.seasonNumber ? `S${ep.seasonNumber}` : null,
                        ep.hasChapters ? "Chapters" : null,
                        ep.hasTranscript ? "Transcript" : null,
                        ep.mediaStorageKind && ep.mediaStorageKind !== "remote"
                          ? ep.mediaStorageKind.toUpperCase()
                          : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                  <span className={mx.trackDuration}>
                    {formatDuration(ep.durationSeconds)}
                  </span>
                  <div className={mx.trackActions}>
                    <Button
                      type="button"
                      size="sm"
                      variant={isPlaying ? "primary" : "default"}
                      iconOnly
                      disabled={busyEpId === ep.id}
                      aria-label={
                        isPlaying ? `Pause ${ep.title}` : `Play ${ep.title}`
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
                      onClick={() =>
                        void updateEpisodeState(ep.id, { saved: !ep.saved })
                      }
                    >
                      {ep.saved ? "Saved" : "Save"}
                    </Button>
                    {ep.inboxStatus !== "played" && (
                      <Button
                        type="button"
                        size="sm"
                        variant="subtle"
                        onClick={() =>
                          void updateEpisodeState(ep.id, {
                            markCompleted: true,
                          })
                        }
                      >
                        Played
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
