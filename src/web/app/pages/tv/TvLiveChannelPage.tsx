import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router";
import type { PlaybackManifest } from "@shared/playback";
import type { LiveTvChannelPublic } from "@shared/tv";
import { NavBackLink } from "../../../components/icons/NavLinks";
import { Button } from "../../../components/primitives";
import { ErrorState, LoadingState } from "../../../components/states";
import { usePlayback } from "../../../playback/context/PlaybackContext";
import { VideoEngine } from "../../../playback/engine/VideoEngine";
import { api } from "../../api";
import styles from "../../../components/channels/channels.module.css";

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function TvLiveChannelPage() {
  const { channelId } = useParams<{ channelId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const catchupProgramId = searchParams.get("catchup");

  const [channel, setChannel] = useState<LiveTvChannelPublic | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [streamStatus, setStreamStatus] = useState<
    "idle" | "loading" | "playing" | "paused" | "error"
  >("idle");
  const [streamError, setStreamError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<VideoEngine | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sessionIdRef = useRef<string>(
    `livetv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const watchedSecRef = useRef<number>(0);

  const { playManifest } = usePlayback();

  const loadChannel = useCallback(async () => {
    if (!channelId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ data: LiveTvChannelPublic }>(
        `/tv/live/channels/${channelId}`,
      );
      setChannel(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Channel not found");
    } finally {
      setLoading(false);
    }
  }, [channelId]);

  useEffect(() => {
    void loadChannel();
  }, [loadChannel]);

  const startInlineStream = useCallback(async () => {
    if (!channelId || !channel) return;
    setStreamError(null);
    setStreamStatus("loading");

    try {
      const endpoint = catchupProgramId
        ? `/tv/live/channels/${channelId}/programs/${catchupProgramId}/catchup`
        : `/tv/live/channels/${channelId}/playback`;
      const res = await api<{ data: PlaybackManifest }>(endpoint);
      const manifest = res.data;

      if (manifest.mediaKind === "audio") {
        engineRef.current?.destroy();
        engineRef.current = null;
        if (audioRef.current && manifest.sources[0]) {
          audioRef.current.src = manifest.sources[0].url;
          audioRef.current.muted = muted;
          await audioRef.current.play().catch(() => {
            setStreamStatus("paused");
          });
        }
        return;
      }

      if (!engineRef.current) {
        const eng = new VideoEngine();
        eng.onStateChange((st) => {
          if (st.status === "playing") setStreamStatus("playing");
          else if (st.status === "paused") setStreamStatus("paused");
          else if (st.status === "loading") setStreamStatus("loading");
          else if (st.status === "error") {
            setStreamStatus("error");
            setStreamError(st.error ?? "Live stream interrupted");
          }
        });
        engineRef.current = eng;
      }

      if (videoMountRef.current) {
        engineRef.current.attachTo(videoMountRef.current);
      }
      engineRef.current.setMuted(muted);
      await engineRef.current.load(manifest.sources);
      await engineRef.current.play();
    } catch (err) {
      setStreamStatus("error");
      setStreamError(
        err instanceof Error ? err.message : "Could not connect to live stream",
      );
    }
  }, [catchupProgramId, channel, channelId, muted]);

  useEffect(() => {
    if (channel) {
      void startInlineStream();
    }
    return () => {
      engineRef.current?.destroy();
      engineRef.current = null;
    };
  }, [channel, startInlineStream]);

  // Actual consumption heartbeat ONLY while actively playing
  useEffect(() => {
    if (streamStatus !== "playing" || !channel) return;
    const timer = setInterval(() => {
      if (document.hidden) return;
      watchedSecRef.current += 15;
      void api("/tv/live/consumption", {
        method: "POST",
        body: JSON.stringify({
          sourceType: "live_tv_channel",
          sourceId: channel.id,
          actualSeconds: watchedSecRef.current,
          mediaKind: channel.mediaKind === "audio" ? "audio" : "video",
          clientSessionId: sessionIdRef.current,
        }),
      }).catch(() => undefined);
    }, 15_000);
    return () => clearInterval(timer);
  }, [channel, streamStatus]);

  async function toggleFavorite() {
    if (!channel) return;
    const next = !channel.favorite;
    const res = await api<{ data: { favorite: boolean } }>(
      `/tv/live/channels/${channel.id}/favorite`,
      {
        method: "PUT",
        body: JSON.stringify({ favorite: next }),
      },
    );
    setChannel((prev) =>
      prev ? { ...prev, favorite: res.data.favorite } : prev,
    );
  }

  async function dockToMiniPlayer() {
    if (!channelId) return;
    engineRef.current?.pause();
    audioRef.current?.pause();
    const res = await api<{ data: PlaybackManifest }>(
      `/tv/live/channels/${channelId}/playback`,
    );
    await playManifest(res.data);
  }

  function togglePlayPause() {
    if (channel?.mediaKind === "audio") {
      const el = audioRef.current;
      if (!el) return;
      if (el.paused) void el.play();
      else el.pause();
      return;
    }
    const eng = engineRef.current;
    if (!eng) {
      void startInlineStream();
      return;
    }
    if (streamStatus === "playing") eng.pause();
    else void eng.play();
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    engineRef.current?.setMuted(next);
    if (audioRef.current) audioRef.current.muted = next;
  }

  const activeCatchupProgram = useMemo(
    () =>
      catchupProgramId
        ? (channel?.upcomingPrograms?.find((p) => p.id === catchupProgramId) ??
          null)
        : null,
    [catchupProgramId, channel?.upcomingPrograms],
  );

  if (loading) return <LoadingState />;
  if (error || !channel) {
    return <ErrorState message={error ?? "Live channel not found"} />;
  }

  return (
    <div className={styles.pageWrap}>
      <NavBackLink to="/tv/live">Live TV & Radio</NavBackLink>

      <div className={styles.destinationHeader}>
        <div className={styles.channelIdentity}>
          {channel.logoUrl ? (
            <img
              src={channel.logoUrl}
              alt=""
              className={styles.channelLogoThumb}
            />
          ) : (
            <span className={styles.channelLogoThumb}>
              {channel.channelNumber ?? channel.name.slice(0, 2).toUpperCase()}
            </span>
          )}
          <div className={styles.titleGroup}>
            <h1 className={styles.pageTitle}>
              {channel.channelNumber ? `${channel.channelNumber} · ` : ""}
              {channel.name}
            </h1>
            <p className={styles.pageSubtitle}>
              {channel.groupTitle ?? "Live Broadcast"} ·{" "}
              {catchupProgramId
                ? `Catch-Up Replay${activeCatchupProgram ? `: ${activeCatchupProgram.title}` : ""}`
                : channel.currentProgram
                  ? `Now: ${channel.currentProgram.title}`
                  : "Live Stream"}
            </p>
          </div>
        </div>

        <div className={styles.toolbarRow}>
          {catchupProgramId && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                next.delete("catchup");
                setSearchParams(next);
              }}
            >
              Return to Live Edge
            </Button>
          )}
          <Button type="button" size="sm" onClick={() => void toggleFavorite()}>
            {channel.favorite ? "★ Favorited" : "☆ Favorite"}
          </Button>
          {channel.mediaKind === "audio" && (
            <Button
              type="button"
              size="sm"
              onClick={() => void dockToMiniPlayer()}
            >
              Dock to Mini-Player
            </Button>
          )}
        </div>
      </div>

      <div ref={stageRef} className={styles.stageFrame}>
        {channel.mediaKind === "audio" ? (
          <div className={styles.audioStage}>
            <div className={styles.audioArtworkBox}>
              {channel.logoUrl ? (
                <img src={channel.logoUrl} alt={channel.name} />
              ) : (
                <span style={{ fontSize: "2rem", fontWeight: 700 }}>
                  {channel.name.slice(0, 2).toUpperCase()}
                </span>
              )}
            </div>
            <div className={styles.audioStageInfo}>
              <span className={styles.callsignBadge}>
                <span className={styles.liveDot} />
                ON AIR · INTERNET RADIO
              </span>
              <h2 style={{ margin: 0, fontSize: "1.35rem" }}>
                {channel.currentProgram?.title ?? channel.name}
              </h2>
              <p style={{ margin: 0, opacity: 0.8, fontSize: "0.9rem" }}>
                {channel.groupTitle ?? "Live Audio Stream"}
              </p>
              <audio
                ref={audioRef}
                onPlay={() => setStreamStatus("playing")}
                onPause={() => setStreamStatus("paused")}
                onError={() => {
                  setStreamStatus("error");
                  setStreamError("Audio stream connection failed");
                }}
              />
            </div>
          </div>
        ) : (
          <div ref={videoMountRef} className={styles.videoMount} />
        )}

        {streamError && (
          <div
            className={styles.intermissionStage}
            style={{ position: "absolute", inset: 0, zIndex: 5 }}
          >
            <strong>{streamError}</strong>
            <p style={{ margin: 0, opacity: 0.8, fontSize: "0.85rem" }}>
              The upstream broadcast may be offline or at its connection limit.
            </p>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => void startInlineStream()}
            >
              Reconnect Stream
            </Button>
          </div>
        )}
      </div>

      <div className={styles.stageControlBar}>
        <div className={styles.toolbarRow}>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={togglePlayPause}
          >
            {streamStatus === "playing" ? "Pause" : "Play Live"}
          </Button>
          <Button type="button" size="sm" onClick={toggleMute}>
            {muted ? "Unmute" : "Mute"}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void startInlineStream()}
          >
            Reconnect
          </Button>
        </div>

        <div className={styles.toolbarRow}>
          {channel.mediaKind !== "audio" && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (document.fullscreenElement) {
                  void document.exitFullscreen?.();
                } else {
                  void stageRef.current?.requestFullscreen?.();
                }
              }}
            >
              Fullscreen
            </Button>
          )}
        </div>
      </div>

      <div className={styles.panelCard}>
        <strong>Program Schedule</strong>
        {channel.currentProgram && (
          <div className={styles.nowBox}>
            <span className={styles.nowLabel}>
              Now Playing ({formatClock(channel.currentProgram.startsAt)}–
              {formatClock(channel.currentProgram.endsAt)})
            </span>
            <span className={styles.nowTitle}>
              {channel.currentProgram.title}
            </span>
            {channel.currentProgram.description && (
              <span className={styles.nowNext}>
                {channel.currentProgram.description}
              </span>
            )}
          </div>
        )}

        {(channel.upcomingPrograms?.length ?? 0) === 0 ? (
          <p className={styles.pageSubtitle}>
            No upcoming XMLTV schedule entries available for this channel.
          </p>
        ) : (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-2)",
            }}
          >
            {channel.upcomingPrograms?.map((prog) => (
              <div
                key={prog.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "var(--space-2)",
                  padding: "var(--space-2)",
                  borderBottom: "1px solid var(--color-border)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: "0.85rem", fontWeight: 600 }}>
                    {prog.title}
                  </div>
                  <div
                    style={{
                      fontSize: "0.75rem",
                      color: "var(--color-text-muted)",
                    }}
                  >
                    {formatClock(prog.startsAt)}–{formatClock(prog.endsAt)}
                    {prog.description ? ` · ${prog.description}` : ""}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
