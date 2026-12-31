import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { PodcastShowListItem } from "@shared/podcasts";
import { api, formatApiError } from "../../api";
import { AlbumCover } from "../../../components/music/AlbumCover";
import {
  Button,
  Checkbox,
  Input,
  Select,
} from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { podcastShowPath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";
import { PERMISSIONS } from "@shared/permissions";
import { usePermission } from "../../auth-context";
import { SaveLibraryView } from "../../../components/shelves/SaveLibraryView";
import { ShelfSelectionBar } from "../../../components/shelves/ShelfSelectionBar";
import { SelectableCard } from "../../../components/shelves/SelectableCard";
import { useShelfBulkSelection } from "../../../hooks/shelves/useShelfBulkSelection";
import {
  podcastsViewFilter,
  podcastsViewSort,
} from "../../../components/shelves/saved-view-filter";

export function PodcastShowsPage() {
  const canAddMedia = usePermission(PERMISSIONS.INGEST_WRITE);
  const canSaveShelf = usePermission(PERMISSIONS.SHELVES_WRITE);
  const {
    selectionMode,
    selected,
    selectedIds,
    toggleSelectionMode,
    toggleItem,
    selectPage,
    clearSelection,
    cancel: cancelSelection,
  } = useShelfBulkSelection();
  const [shows, setShows] = useState<PodcastShowListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAddFeed, setShowAddFeed] = useState(false);
  const [showCreateLocal, setShowCreateLocal] = useState(false);

  const [feedUrl, setFeedUrl] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [authType, setAuthType] = useState<"none" | "basic" | "bearer">("none");
  const [authUsername, setAuthUsername] = useState("");
  const [authSecret, setAuthSecret] = useState("");

  const [localTitle, setLocalTitle] = useState("");
  const [localAuthor, setLocalAuthor] = useState("");
  const [localShowType, setLocalShowType] = useState<"episodic" | "serial">(
    "episodic",
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ data: PodcastShowListItem[] }>(
        "/podcasts?limit=100",
      );
      setShows(res.data ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function subscribeFeed(e: React.FormEvent) {
    e.preventDefault();
    if (!feedUrl.trim()) return;
    setBusy(true);
    setMessage(null);
    try {
      await api("/podcasts/subscribe-feed", {
        method: "POST",
        body: JSON.stringify({
          feedUrl: feedUrl.trim(),
          isPrivate: isPrivate || authType !== "none",
          authType,
          authUsername: authUsername.trim() || undefined,
          authSecret: authSecret.trim() || undefined,
        }),
      });
      setFeedUrl("");
      setAuthUsername("");
      setAuthSecret("");
      setShowAddFeed(false);
      setMessage("Subscribed to podcast feed.");
      await load();
    } catch (err) {
      setMessage(formatApiError(err, "Could not subscribe to feed"));
    } finally {
      setBusy(false);
    }
  }

  async function createLocalShow(e: React.FormEvent) {
    e.preventDefault();
    if (!localTitle.trim()) return;
    setBusy(true);
    setMessage(null);
    try {
      await api("/podcasts/local", {
        method: "POST",
        body: JSON.stringify({
          title: localTitle.trim(),
          author: localAuthor.trim() || undefined,
          showType: localShowType,
        }),
      });
      setLocalTitle("");
      setLocalAuthor("");
      setShowCreateLocal(false);
      setMessage("Local podcast show created (no active RSS feed required).");
      await load();
    } catch (err) {
      setMessage(formatApiError(err, "Could not create local show"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={mx.page}>
      <div className={mx.sectionHeader}>
        <h1 className={mx.sectionTitle}>
          Subscribed &amp; Local Shows ({shows.length})
        </h1>
        <div className={mx.trackActions}>
          {canAddMedia ? (
            <>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={() => {
                  setShowAddFeed((v) => !v);
                  setShowCreateLocal(false);
                }}
              >
                {showAddFeed ? "Cancel" : "+ Add RSS / Private Feed"}
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setShowCreateLocal((v) => !v);
                  setShowAddFeed(false);
                }}
              >
                {showCreateLocal ? "Cancel" : "+ Local Show"}
              </Button>
            </>
          ) : null}
          {canSaveShelf && (
            <>
              <Button
                type="button"
                size="sm"
                variant={selectionMode ? "primary" : "default"}
                aria-pressed={selectionMode}
                onClick={toggleSelectionMode}
              >
                Select
              </Button>
              <SaveLibraryView
                scope="podcasts"
                expression={podcastsViewFilter()}
                sortLevels={podcastsViewSort()}
              />
            </>
          )}
        </div>
      </div>

      {canSaveShelf && selectionMode && (
        <ShelfSelectionBar
          scope="podcasts"
          subjectType="podcast"
          selectedIds={selectedIds}
          currentPageIds={shows.map((s) => s.id)}
          onSelectPage={() => selectPage(shows.map((s) => s.id))}
          onClearSelection={clearSelection}
          onCancel={cancelSelection}
          onDone={cancelSelection}
        />
      )}

      {message && (
        <div className={mx.statusToast} role="status">
          {message}
        </div>
      )}

      {canAddMedia && showAddFeed && (
        <form onSubmit={subscribeFeed} className={mx.inlineForm}>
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
            value={authType}
            onChange={(e) => {
              const v = e.target.value as "none" | "basic" | "bearer";
              setAuthType(v);
              if (v !== "none") setIsPrivate(true);
            }}
          >
            <option value="none">Public / URL-Token Feed</option>
            <option value="basic">Private · HTTP Basic Auth</option>
            <option value="bearer">Private · Bearer Token</option>
          </Select>
          {authType === "basic" && (
            <Input
              placeholder="Username"
              value={authUsername}
              onChange={(e) => setAuthUsername(e.target.value)}
            />
          )}
          {authType !== "none" && (
            <Input
              type="password"
              placeholder={authType === "basic" ? "Password" : "Bearer token"}
              value={authSecret}
              onChange={(e) => setAuthSecret(e.target.value)}
            />
          )}
          <Checkbox
            isSelected={isPrivate || authType !== "none"}
            onChange={(checked) => setIsPrivate(checked)}
          >
            Private feed (isolated to your account)
          </Checkbox>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Subscribing…" : "Subscribe"}
          </Button>
        </form>
      )}

      {canAddMedia && showCreateLocal && (
        <form onSubmit={createLocalShow} className={mx.inlineForm}>
          <Input
            required
            placeholder="Show title (e.g. Archived Lectures)"
            value={localTitle}
            onChange={(e) => setLocalTitle(e.target.value)}
          />
          <Input
            placeholder="Host / Author (optional)"
            value={localAuthor}
            onChange={(e) => setLocalAuthor(e.target.value)}
          />
          <Select
            aria-label="Show ordering"
            value={localShowType}
            onChange={(e) =>
              setLocalShowType(e.target.value as "episodic" | "serial")
            }
          >
            <option value="episodic">Episodic (newest first)</option>
            <option value="serial">Serial (chronological)</option>
          </Select>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? "Creating…" : "Create Local Show"}
          </Button>
        </form>
      )}

      {loading ? (
        <LoadingState />
      ) : shows.length === 0 ? (
        <p className={mx.itemCardSub}>No shows yet.</p>
      ) : (
        <div className={mx.albumRow}>
          {shows.map((show) => (
            <SelectableCard
              key={show.id}
              selectionMode={canSaveShelf && selectionMode}
              selected={selected.has(show.id)}
              label={show.title}
              onToggle={() => toggleItem(show.id)}
            >
              <Link
                to={podcastShowPath(show.slug)}
                style={{
                  textDecoration: "none",
                  color: "inherit",
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                }}
              >
                <AlbumCover
                  coverFileId={show.coverFileId ?? null}
                  title={show.title}
                />
                <div style={{ fontWeight: 600, fontSize: "0.875rem" }}>
                  {show.title}
                </div>
                <div
                  style={{
                    fontSize: "0.75rem",
                    color: "var(--color-text-muted)",
                  }}
                >
                  {[
                    show.author,
                    show.showType === "serial" ? "Serial" : null,
                    show.isPrivate ? "Private" : null,
                    show.local ? "Local" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </Link>
            </SelectableCard>
          ))}
        </div>
      )}
    </div>
  );
}
