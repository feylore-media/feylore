import { useCallback, useEffect, useState } from "react";
import type {
  PlannedItemPublic,
  TvEpisodeOrderPublic,
  VideoEditionPublic,
  VideoExtraPublic,
  VideoPhysicalCopyPublic,
  WatchOccurrencePublic,
} from "@shared/video-domain";
import { api } from "../../app/api";
import { Button } from "../primitives";
import styles from "./video-panels.module.css";

interface VideoPersonalStateBarProps {
  subjectType: "movie" | "show" | "tv_episode";
  subjectId: string;
  showSlug?: string;
}

export function VideoPersonalStateBar({
  subjectType,
  subjectId,
  showSlug,
}: VideoPersonalStateBarProps) {
  const [inWatchlist, setInWatchlist] = useState(false);
  const [inAcquisitionWishlist, setInAcquisitionWishlist] = useState(false);
  const [watches, setWatches] = useState<WatchOccurrencePublic[]>([]);
  const [editions, setEditions] = useState<VideoEditionPublic[]>([]);
  const [extras, setExtras] = useState<VideoExtraPublic[]>([]);
  const [physicalCopies, setPhysicalCopies] = useState<
    VideoPhysicalCopyPublic[]
  >([]);
  const [orders, setOrders] = useState<TvEpisodeOrderPublic[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const plannedRes = await api<{ data: PlannedItemPublic[] }>(
        `/planned?subjectType=${encodeURIComponent(subjectType)}`,
      );
      const plannedItems = plannedRes.data ?? [];
      setInWatchlist(
        plannedItems.some(
          (i) => i.subjectId === subjectId && i.intent === "planned",
        ),
      );
      setInAcquisitionWishlist(
        plannedItems.some(
          (i) =>
            i.subjectId === subjectId && i.intent === "acquisition_wishlist",
        ),
      );

      if (subjectType === "movie" || subjectType === "tv_episode") {
        const [watchRes, edRes] = await Promise.all([
          api<{
            data: { watchCount: number; occurrences: WatchOccurrencePublic[] };
          }>(`/video/${subjectType}/${subjectId}/watches`),
          api<{ data: VideoEditionPublic[] }>(
            `/video/${subjectType}/${subjectId}/editions`,
          ),
        ]);
        setWatches(watchRes.data?.occurrences ?? []);
        setEditions(edRes.data ?? []);
      }

      const extrasRes = await api<{ data: VideoExtraPublic[] }>(
        `/video/${subjectType}/${subjectId}/extras`,
      );
      setExtras(extrasRes.data ?? []);

      if (subjectType === "movie" || subjectType === "show") {
        const physRes = await api<{ data: VideoPhysicalCopyPublic[] }>(
          `/video/${subjectType}/${subjectId}/physical`,
        );
        setPhysicalCopies(physRes.data ?? []);
      }

      if (subjectType === "show" && showSlug) {
        const ordersRes = await api<{ data: TvEpisodeOrderPublic[] }>(
          `/tv/shows/${encodeURIComponent(showSlug)}/orders`,
        );
        setOrders(ordersRes.data ?? []);
      }
    } catch {
      // Non-blocking supplementary personal state panel
    }
  }, [subjectType, subjectId, showSlug]);

  useEffect(() => {
    void load();
  }, [load]);

  const togglePlanned = async (intent: "planned" | "acquisition_wishlist") => {
    setBusy(true);
    setStatusMessage(null);
    const active = intent === "planned" ? inWatchlist : inAcquisitionWishlist;
    try {
      if (active) {
        await api(`/planned/${subjectType}/${subjectId}?intent=${intent}`, {
          method: "DELETE",
        });
      } else {
        await api(`/planned/${subjectType}/${subjectId}`, {
          method: "PUT",
          body: JSON.stringify({ intent }),
        });
      }
      await load();
    } finally {
      setBusy(false);
    }
  };

  const logWatch = async () => {
    if (subjectType !== "movie" && subjectType !== "tv_episode") return;
    setBusy(true);
    setStatusMessage(null);
    try {
      await api(`/video/${subjectType}/${subjectId}/watches`, {
        method: "POST",
        body: JSON.stringify({ source: "manual" }),
      });
      await load();
      setStatusMessage("Watch logged");
    } finally {
      setBusy(false);
    }
  };

  const resetProgress = async () => {
    if (subjectType !== "movie" && subjectType !== "tv_episode") return;
    setBusy(true);
    setStatusMessage(null);
    try {
      await api(`/video/${subjectType}/${subjectId}/progress/reset`, {
        method: "POST",
      });
      setStatusMessage("Resume position reset (watch history preserved)");
    } finally {
      setBusy(false);
    }
  };

  const markShowWatched = async (unwatched: boolean) => {
    if (subjectType !== "show" || !showSlug) return;
    setBusy(true);
    setStatusMessage(null);
    try {
      const res = await api<{ data: { affectedCount: number } }>(
        `/tv/shows/${encodeURIComponent(showSlug)}/mark-watched`,
        {
          method: "POST",
          body: JSON.stringify({ unwatched }),
        },
      );
      setStatusMessage(
        unwatched
          ? `Reset progress for ${res.data.affectedCount} episodes`
          : `Marked ${res.data.affectedCount} episodes watched`,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className={styles.panel}
      aria-label="Personal tracking and ownership"
    >
      <div className={styles.actionRow}>
        <Button
          type="button"
          disabled={busy}
          onClick={() => void togglePlanned("planned")}
          aria-pressed={inWatchlist}
        >
          {inWatchlist ? "In Watchlist" : "Add to Watchlist"}
        </Button>

        <Button
          type="button"
          disabled={busy}
          onClick={() => void togglePlanned("acquisition_wishlist")}
          aria-pressed={inAcquisitionWishlist}
        >
          {inAcquisitionWishlist ? "On Buy Wishlist" : "Acquisition Wishlist"}
        </Button>

        {(subjectType === "movie" || subjectType === "tv_episode") && (
          <>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void logWatch()}
            >
              {watches.length > 0 ? "Log Rewatch" : "Mark Watched"}
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void resetProgress()}
            >
              Reset Progress
            </Button>
            {watches.length > 0 && (
              <span className={styles.badge}>Watched {watches.length}×</span>
            )}
          </>
        )}

        {subjectType === "show" && showSlug && (
          <>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void markShowWatched(false)}
            >
              Mark Show Watched
            </Button>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void markShowWatched(true)}
            >
              Reset Show Progress
            </Button>
          </>
        )}

        {statusMessage && (
          <span role="status" className={styles.metaText}>
            {statusMessage}
          </span>
        )}
      </div>

      {editions.length > 0 && (
        <div>
          <h3 className={styles.heading}>Creative Editions &amp; Cuts</h3>
          <ul className={styles.sectionList}>
            {editions.map((ed) => (
              <li key={ed.id} className={styles.sectionItem}>
                <span>
                  {ed.title}
                  {ed.releaseYear ? ` (${ed.releaseYear})` : ""}
                </span>
                <span className={styles.metaText}>
                  {ed.editionKind.replace(/_/g, " ")} · {ed.representationCount}{" "}
                  file(s)
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {extras.length > 0 && (
        <div>
          <h3 className={styles.heading}>Extras &amp; Trailers</h3>
          <ul className={styles.sectionList}>
            {extras.map((ex) => (
              <li key={ex.id} className={styles.sectionItem}>
                <span>{ex.title}</span>
                <span className={styles.metaText}>
                  {ex.extraKind.replace(/_/g, " ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {physicalCopies.length > 0 && (
        <div>
          <h3 className={styles.heading}>Physical Media &amp; Box Sets</h3>
          <ul className={styles.sectionList}>
            {physicalCopies.map((copy) => (
              <li key={copy.id} className={styles.sectionItem}>
                <span>
                  {copy.format?.replace(/_/g, " ").toUpperCase() ?? "DISC"}
                  {copy.edition ? ` — ${copy.edition}` : ""}
                  {copy.boxSetTitle ? ` (${copy.boxSetTitle})` : ""}
                </span>
                <span className={styles.metaText}>
                  {[copy.regionCode, copy.location, copy.condition]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {orders.length > 0 && (
        <div>
          <h3 className={styles.heading}>Alternate Episode Orders</h3>
          <ul className={styles.sectionList}>
            {orders.map((order) => (
              <li key={order.id} className={styles.sectionItem}>
                <span>{order.name}</span>
                <span className={styles.metaText}>
                  {order.orderKind} · {order.entryCount} episodes
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
