import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import type {
  FeyloreChannelPublic,
  FeyloreChannelSlotPublic,
} from "@shared/live-tv-channels";
import { Button, ButtonLink, Select } from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import { channelDetailPath } from "../../../routes/paths";
import { api } from "../../api";
import styles from "../../../components/channels/channels.module.css";

interface CollectiveGuidePayload {
  windowStart: string;
  windowEnd: string;
  serverNow: string;
  channels: Array<{
    channel: FeyloreChannelPublic;
    slots: FeyloreChannelSlotPublic[];
  }>;
}

interface GuidePresentationCell {
  key: string;
  startsAt: string;
  endsAt: string;
  title: string;
  subtitle: string | null;
  authorized: boolean;
  trackDetails: string | null;
}

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/**
 * Presentation-only aggregation for dense short-duration audio/radio tracks:
 * combines consecutive authorized slots from the same programming block into
 * a readable block cell with track-level details in the tooltip, without altering
 * the underlying authoritative schedule or playback timing.
 */
function aggregateGuideSlotsForDisplay(
  channelKind: FeyloreChannelPublic["channelKind"],
  slots: FeyloreChannelSlotPublic[],
): GuidePresentationCell[] {
  if (slots.length === 0) return [];
  const cells: GuidePresentationCell[] = [];

  for (const slot of slots) {
    const durMin = slot.durationSeconds / 60;
    const isDenseShort =
      (channelKind === "audio" || durMin < 10) &&
      slot.authorized &&
      !slot.isIntermission &&
      durMin < 15;

    const prev = cells[cells.length - 1];
    if (
      isDenseShort &&
      prev &&
      prev.trackDetails !== null &&
      prev.key.startsWith(`${slot.blockId}:`)
    ) {
      prev.endsAt = slot.endsAt;
      const lines = prev.trackDetails.split("\n");
      if (lines.length < 12) {
        lines.push(`${formatClock(slot.startsAt)} ${slot.title}`);
        prev.trackDetails = lines.join("\n");
      } else if (lines.length === 12) {
        lines.push("…");
        prev.trackDetails = lines.join("\n");
      }
      const countMatch = prev.subtitle?.match(/^(\d+) tracks/);
      const nextCount =
        (countMatch ? Number.parseInt(countMatch[1]!, 10) : 1) + 1;
      prev.subtitle = `${nextCount} tracks · Now/Next: ${prev.subtitle?.split("Now/Next: ")[1] ?? slot.title}`;
      continue;
    }

    cells.push({
      key: `${slot.blockId}:${slot.slotId}`,
      startsAt: slot.startsAt,
      endsAt: slot.endsAt,
      title: isDenseShort ? slot.blockName : slot.title,
      subtitle: isDenseShort
        ? `1 track · Now/Next: ${slot.title}`
        : slot.authorized
          ? slot.subtitle
          : null,
      authorized: slot.authorized,
      trackDetails: isDenseShort
        ? `${formatClock(slot.startsAt)} ${slot.title}`
        : null,
    });
  }

  return cells;
}

export function ChannelsGuidePage() {
  const [offsetHours, setOffsetHours] = useState(0);
  const [scope, setScope] = useState<"all_visible" | "following" | "mine">(
    "all_visible",
  );
  const [guide, setGuide] = useState<CollectiveGuidePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const bounds = useMemo(() => {
    const startMs =
      Math.floor(Date.now() / (30 * 60_000)) * (30 * 60_000) +
      offsetHours * 3600_000;
    return { startMs, endMs: startMs + 4 * 3600_000 };
  }, [offsetHours]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        start: new Date(bounds.startMs).toISOString(),
        end: new Date(bounds.endMs).toISOString(),
        scope,
      });
      const res = await api<{ data: CollectiveGuidePayload }>(
        `/channels/guide?${qs.toString()}`,
      );
      setGuide(res.data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load programming guide",
      );
    } finally {
      setLoading(false);
    }
  }, [bounds.endMs, bounds.startMs, scope]);

  useEffect(() => {
    void load();
  }, [load]);

  const ticks = useMemo(() => {
    const list: string[] = [];
    for (let i = 0; i < 8; i++) {
      list.push(
        formatClock(new Date(bounds.startMs + i * 30 * 60_000).toISOString()),
      );
    }
    return list;
  }, [bounds.startMs]);

  const nowPct = useMemo(() => {
    const now = Date.now();
    if (now < bounds.startMs || now > bounds.endMs) return null;
    return ((now - bounds.startMs) / (bounds.endMs - bounds.startMs)) * 100;
  }, [bounds.endMs, bounds.startMs]);

  return (
    <div className={styles.pageWrap}>
      <div className={styles.topBar}>
        <p className={styles.pageSubtitle}>
          Upcoming lineup across all channels in your library view.
        </p>
        <div className={styles.toolbarRow}>
          <Select
            aria-label="Guide scope"
            value={scope}
            onChange={(e) =>
              setScope(e.target.value as "all_visible" | "following" | "mine")
            }
            style={{ width: "auto" }}
          >
            <option value="all_visible">All Visible Channels</option>
            <option value="following">Following Only</option>
            <option value="mine">My Channels</option>
          </Select>
          <ButtonLink to="/tv/live?tab=guide" size="sm">
            Live TV Guide
          </ButtonLink>
        </div>
      </div>

      {error && (
        <div className={styles.warningBox} role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : !guide || guide.channels.length === 0 ? (
        <div className={styles.panelCard}>
          <strong>No channels in this guide view</strong>
          <p className={styles.pageSubtitle}>
            Create or follow a Feylore Channel to see its upcoming schedule
            here.
          </p>
          <div>
            <ButtonLink to="/channels" variant="primary" size="sm">
              Discover Channels
            </ButtonLink>
          </div>
        </div>
      ) : (
        <div className={styles.epgContainer}>
          <div className={styles.epgHeaderBar}>
            <span style={{ fontSize: "0.82rem", fontWeight: 600 }}>
              {new Date(bounds.startMs).toLocaleDateString([], {
                weekday: "short",
                month: "short",
                day: "numeric",
              })}{" "}
              · {formatClock(new Date(bounds.startMs).toISOString())} –{" "}
              {formatClock(new Date(bounds.endMs).toISOString())}
            </span>
            <div className={styles.toolbarRow}>
              <Button
                type="button"
                size="sm"
                onClick={() => setOffsetHours((h) => h - 2)}
              >
                −2h
              </Button>
              <Button
                type="button"
                size="sm"
                variant={offsetHours === 0 ? "primary" : "default"}
                onClick={() => setOffsetHours(0)}
              >
                Now
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setOffsetHours((h) => h + 2)}
              >
                +2h
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => setOffsetHours((h) => h + 24)}
              >
                +1d
              </Button>
            </div>
          </div>

          <div className={styles.epgTimeScroll}>
            <div className={styles.epgTable}>
              <div className={styles.epgRulerRow}>
                <div className={styles.epgRulerCorner}>Channel</div>
                <div className={styles.epgRulerTicks}>
                  {ticks.map((tk, idx) => (
                    <div key={idx} className={styles.epgTick}>
                      {tk}
                    </div>
                  ))}
                </div>
              </div>

              {guide.channels.map(({ channel, slots }) => {
                const spanMs = bounds.endMs - bounds.startMs;
                const nowMs = Date.now();
                const displayCells = aggregateGuideSlotsForDisplay(
                  channel.channelKind,
                  slots,
                );
                return (
                  <div key={channel.id} className={styles.epgRow}>
                    <Link
                      to={channelDetailPath(channel.slug)}
                      className={styles.epgChannelCell}
                    >
                      <span className={styles.channelLogoThumb}>
                        {channel.channelNumber ??
                          (channel.callsign
                            ? channel.callsign.slice(0, 4)
                            : channel.name.slice(0, 2).toUpperCase())}
                      </span>
                      <div className={styles.epgChannelMeta}>
                        <span className={styles.epgChannelName}>
                          {channel.channelNumber
                            ? `${channel.channelNumber} · `
                            : ""}
                          {channel.name}
                        </span>
                        <span className={styles.epgChannelSub}>
                          {channel.callsign ? `${channel.callsign} · ` : ""}
                          {channel.channelKind === "audio"
                            ? "Radio"
                            : channel.channelKind}
                        </span>
                      </div>
                    </Link>

                    <div className={styles.epgTimelineTrack}>
                      {nowPct !== null && (
                        <div
                          className={styles.epgNowLine}
                          style={{ left: `${nowPct}%` }}
                        />
                      )}
                      {displayCells.map((cell) => {
                        const s = Math.max(
                          bounds.startMs,
                          Date.parse(cell.startsAt),
                        );
                        const e = Math.min(
                          bounds.endMs,
                          Date.parse(cell.endsAt),
                        );
                        if (e <= s) return null;
                        const leftPct = ((s - bounds.startMs) / spanMs) * 100;
                        const widthPct = Math.max(
                          2.2,
                          ((e - s) / spanMs) * 100,
                        );
                        const isNow =
                          Date.parse(cell.startsAt) <= nowMs &&
                          Date.parse(cell.endsAt) > nowMs;
                        const fullTitle = `${cell.title} (${formatClock(cell.startsAt)}–${formatClock(cell.endsAt)})${cell.trackDetails ? `\n${cell.trackDetails}` : ""}`;

                        return (
                          <Link
                            key={cell.key}
                            to={channelDetailPath(channel.slug)}
                            className={`${styles.epgProgramBlock} ${
                              isNow ? styles.epgProgramActive : ""
                            } ${
                              !cell.authorized
                                ? styles.epgProgramUnauthorized
                                : ""
                            }`}
                            style={{
                              left: `${leftPct}%`,
                              width: `calc(${widthPct}% - 3px)`,
                            }}
                            title={fullTitle}
                            aria-label={`${channel.name}: ${cell.title}`}
                          >
                            <span className={styles.epgProgramTitle}>
                              {cell.title}
                            </span>
                            <span className={styles.epgProgramTime}>
                              {formatClock(cell.startsAt)}–
                              {formatClock(cell.endsAt)}
                              {cell.subtitle ? ` · ${cell.subtitle}` : ""}
                            </span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
