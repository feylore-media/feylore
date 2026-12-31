import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import type { PodcastEpisodeListItem } from "@shared/podcasts";
import type { PlaybackManifest } from "@shared/playback";
import { api } from "../../api";
import { usePlayback } from "../../../playback/context/PlaybackContext";
import { AlbumCover } from "../../../components/music/AlbumCover";
import { Button, Checkbox, Select } from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { Icon } from "../../../components/icons/Icon";
import {
  UiBookmarkIcon,
  UiPlayIcon,
  UiQueueIcon,
  UiSelectedIcon,
  UiTrashIcon,
} from "../../../components/icons/ui-icons";
import {
  formatPodcastDuration,
  formatPodcastRemaining,
  progressPercent,
} from "../../../components/podcasts/podcast-format";
import { podcastEpisodePath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";
import px from "../../../components/podcasts/podcasts-experience.module.css";

type InboxTab = "inbox" | "saved" | "archived";
type InboxSort = "newest" | "oldest" | "shortest" | "longest";

export function PodcastInboxPage() {
  const { playManifest } = usePlayback();
  const [tab, setTab] = useState<InboxTab>("inbox");
  const [showFilter, setShowFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<InboxSort>("newest");
  const [episodes, setEpisodes] = useState<PodcastEpisodeListItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ data: PodcastEpisodeListItem[] }>(
        `/podcasts/inbox?status=${tab}&limit=120`,
      );
      setEpisodes(res.data ?? []);
      setSelectedIds(new Set());
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    void load();
  }, [load]);

  const showOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const ep of episodes) {
      if (ep.showId && ep.showTitle) map.set(ep.showId, ep.showTitle);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [episodes]);

  const visibleEpisodes = useMemo(() => {
    const filtered =
      showFilter === "all"
        ? episodes
        : episodes.filter((e) => e.showId === showFilter);
    return [...filtered].sort((a, b) => {
      if (sortBy === "oldest") {
        return (a.publishedAt ?? "").localeCompare(b.publishedAt ?? "");
      }
      if (sortBy === "shortest") {
        return (a.durationSeconds ?? 0) - (b.durationSeconds ?? 0);
      }
      if (sortBy === "longest") {
        return (b.durationSeconds ?? 0) - (a.durationSeconds ?? 0);
      }
      return (b.publishedAt ?? "").localeCompare(a.publishedAt ?? "");
    });
  }, [episodes, showFilter, sortBy]);

  async function updateState(
    epId: string,
    patch: {
      inboxStatus?: "new" | "played" | "archived";
      saved?: boolean;
      markCompleted?: boolean;
    },
  ) {
    await api(`/podcasts/episodes/${epId}/state`, {
      method: "PUT",
      body: JSON.stringify(patch),
    });
    await load();
  }

  async function runBulkAction(patch: {
    inboxStatus?: "new" | "played" | "archived";
    saved?: boolean;
    markCompleted?: boolean;
  }) {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    await Promise.all(
      ids.map((id) =>
        api(`/podcasts/episodes/${id}/state`, {
          method: "PUT",
          body: JSON.stringify(patch),
        }),
      ),
    );
    setStatusMsg(
      `Updated ${ids.length} episode${ids.length === 1 ? "" : "s"}.`,
    );
    await load();
  }

  async function playEp(ep: PodcastEpisodeListItem) {
    let repId = ep.representationId;
    if (!repId && ep.showSlug) {
      const prep = await api<{
        data: { representationId?: string; prepareError?: string };
      }>(`/podcasts/${ep.showSlug}/episodes/${ep.slug}/prepare`, {
        method: "POST",
      });
      repId = prep.data.representationId;
      if (!repId) {
        setStatusMsg(prep.data.prepareError ?? "Could not prepare episode");
        return;
      }
    }
    if (!repId) return;
    const mf = await api<{ data: PlaybackManifest }>(
      `/representations/${repId}/playback`,
    );
    await playManifest({ ...mf.data, sessionMode: "persistent" });
  }

  async function playNext(epId: string) {
    await api("/podcasts/queue", {
      method: "POST",
      body: JSON.stringify({ episodeId: epId, placement: "next" }),
    });
    setStatusMsg("Added to top of Up Next queue.");
  }

  function toggleSelect(epId: string, checked: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(epId);
      else next.delete(epId);
      return next;
    });
  }

  return (
    <div className={mx.page}>
      <div className={px.filterToolbar}>
        <div
          className={mx.tabStrip}
          role="tablist"
          aria-label="Podcast inbox views"
        >
          {(
            [
              { id: "inbox", label: "Inbox" },
              { id: "saved", label: "Saved" },
              { id: "archived", label: "Archived" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`${mx.tabBtn} ${tab === item.id ? mx.tabBtnActive : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className={mx.trackActions}>
          <Select
            aria-label="Filter by show"
            value={showFilter}
            onChange={(e) => setShowFilter(e.target.value)}
          >
            <option value="all">All Shows</option>
            {showOptions.map(([id, title]) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Sort episodes"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as InboxSort)}
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
            <option value="shortest">Shortest First</option>
            <option value="longest">Longest First</option>
          </Select>
        </div>
      </div>

      {selectedIds.size > 0 && (
        <div
          className={px.bulkBar}
          role="region"
          aria-label="Bulk episode triage"
        >
          <span style={{ fontSize: "0.85rem", fontWeight: 600 }}>
            {selectedIds.size} selected
          </span>
          <div className={mx.trackActions}>
            <Button
              type="button"
              size="sm"
              variant="subtle"
              onClick={() => void runBulkAction({ saved: true })}
            >
              Save
            </Button>
            <Button
              type="button"
              size="sm"
              variant="subtle"
              onClick={() => void runBulkAction({ markCompleted: true })}
            >
              Mark Played
            </Button>
            {tab !== "archived" ? (
              <Button
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => void runBulkAction({ inboxStatus: "archived" })}
              >
                Archive
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                variant="subtle"
                onClick={() => void runBulkAction({ inboxStatus: "new" })}
              >
                Restore
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="subtle"
              onClick={() => setSelectedIds(new Set())}
            >
              Clear
            </Button>
          </div>
        </div>
      )}

      {statusMsg && (
        <div className={mx.statusToast} role="status">
          {statusMsg}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : visibleEpisodes.length === 0 ? (
        <p className={mx.itemCardSub}>No episodes in this view.</p>
      ) : (
        <ul className={px.epList}>
          {visibleEpisodes.map((ep) => {
            const pct = progressPercent(ep.positionSeconds, ep.durationSeconds);
            const remaining =
              ep.positionSeconds && ep.positionSeconds > 0
                ? formatPodcastRemaining(ep.durationSeconds, ep.positionSeconds)
                : formatPodcastDuration(ep.durationSeconds);
            const isChecked = selectedIds.has(ep.id);
            return (
              <li key={ep.id} className={px.epRow}>
                <Checkbox
                  aria-label={`Select ${ep.title}`}
                  isSelected={isChecked}
                  onChange={(checked) => toggleSelect(ep.id, checked)}
                />
                <div className={px.epThumb}>
                  <AlbumCover
                    coverFileId={ep.coverFileId ?? null}
                    title={ep.showTitle ?? ep.title}
                  />
                </div>
                <div className={px.epMain}>
                  <div className={mx.badgeRow}>
                    <Link
                      to={
                        ep.showSlug
                          ? podcastEpisodePath(ep.showSlug, ep.slug)
                          : "/podcasts"
                      }
                      className={px.epTitle}
                    >
                      {ep.title}
                    </Link>
                    {ep.liveStatus === "live" && (
                      <span className={`${mx.pill} ${mx.pillAccent}`}>
                        LIVE
                      </span>
                    )}
                    {ep.saved && <span className={mx.pill}>Saved</span>}
                  </div>
                  <span className={px.epSub}>
                    <span>{ep.showTitle}</span>
                    {ep.publishedAt && (
                      <span>· {ep.publishedAt.slice(0, 10)}</span>
                    )}
                    {remaining && <span>· {remaining}</span>}
                    {ep.hasTranscript && <span>· Transcript</span>}
                    {ep.hasChapters && <span>· Chapters</span>}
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
                    variant="subtle"
                    iconOnly
                    aria-label={`Play ${ep.title}`}
                    title="Play"
                    onClick={() => void playEp(ep)}
                  >
                    <Icon icon={UiPlayIcon} size="sm" />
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
                      ep.saved ? `Unsave ${ep.title}` : `Save ${ep.title}`
                    }
                    title={ep.saved ? "Unsave" : "Save for later"}
                    onClick={() =>
                      void updateState(ep.id, { saved: !ep.saved })
                    }
                  >
                    <Icon icon={UiBookmarkIcon} size="sm" />
                  </Button>
                  {tab !== "archived" ? (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="subtle"
                        iconOnly
                        aria-label={`Mark ${ep.title} played`}
                        title="Mark Played"
                        onClick={() =>
                          void updateState(ep.id, { markCompleted: true })
                        }
                      >
                        <Icon icon={UiSelectedIcon} size="sm" />
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="subtle"
                        iconOnly
                        aria-label={`Archive ${ep.title}`}
                        title="Archive"
                        onClick={() =>
                          void updateState(ep.id, { inboxStatus: "archived" })
                        }
                      >
                        <Icon icon={UiTrashIcon} size="sm" />
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      onClick={() =>
                        void updateState(ep.id, { inboxStatus: "new" })
                      }
                    >
                      Restore
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
