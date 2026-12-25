import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import type { PodcastEpisodeListItem } from "@shared/podcasts";
import type { PlaybackManifest } from "@shared/playback";
import { api } from "../../api";
import { usePlayback } from "../../../playback/context/PlaybackContext";
import { Button } from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { Icon } from "../../../components/icons/Icon";
import { UiPlayIcon, UiQueueIcon } from "../../../components/icons/ui-icons";
import { podcastEpisodePath } from "../../../routes/paths";
import mx from "../../../components/music/music-experience.module.css";

type InboxTab = "inbox" | "saved" | "archived";

function formatDuration(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return "";
  const m = Math.round(seconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m} min`;
}

export function PodcastInboxPage() {
  const { playManifest } = usePlayback();
  const [tab, setTab] = useState<InboxTab>("inbox");
  const [episodes, setEpisodes] = useState<PodcastEpisodeListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ data: PodcastEpisodeListItem[] }>(
        `/podcasts/inbox?status=${tab}&limit=80`,
      );
      setEpisodes(res.data ?? []);
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    void load();
  }, [load]);

  async function updateState(
    epId: string,
    patch: { inboxStatus?: "new" | "played" | "archived"; saved?: boolean; markCompleted?: boolean },
  ) {
    await api(`/podcasts/episodes/${epId}/state`, {
      method: "PUT",
      body: JSON.stringify(patch),
    });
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

  return (
    <div className={mx.page}>
      <div className={mx.tabStrip} role="tablist" aria-label="Podcast inbox views">
        {(
          [
            { id: "inbox", label: "Inbox (New & In Progress)" },
            { id: "saved", label: "Saved for Later" },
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

      {statusMsg && (
        <div className={mx.statusToast} role="status">
          {statusMsg}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : episodes.length === 0 ? (
        <p className={mx.itemCardSub}>No episodes in this view.</p>
      ) : (
        <ol className={mx.trackList}>
          {episodes.map((ep, idx) => (
            <li key={ep.id} className={mx.trackRow}>
              <span className={mx.trackNum}>{idx + 1}</span>
              <div className={mx.trackMain}>
                <Link
                  to={
                    ep.showSlug
                      ? podcastEpisodePath(ep.showSlug, ep.slug)
                      : "/podcasts"
                  }
                  className={mx.trackTitle}
                  style={{ textDecoration: "none" }}
                >
                  {ep.title}
                </Link>
                <span className={mx.trackSub}>
                  {[
                    ep.showTitle,
                    ep.publishedAt?.slice(0, 10),
                    ep.hasTranscript ? "Transcript" : null,
                    ep.hasChapters ? "Chapters" : null,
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
                  iconOnly
                  aria-label={`Play ${ep.title}`}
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
                  onClick={() => void updateState(ep.id, { saved: !ep.saved })}
                >
                  {ep.saved ? "Saved" : "Save"}
                </Button>
                {tab !== "archived" ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      onClick={() =>
                        void updateState(ep.id, { markCompleted: true })
                      }
                    >
                      Played
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="subtle"
                      onClick={() =>
                        void updateState(ep.id, { inboxStatus: "archived" })
                      }
                    >
                      Archive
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
          ))}
        </ol>
      )}
    </div>
  );
}
