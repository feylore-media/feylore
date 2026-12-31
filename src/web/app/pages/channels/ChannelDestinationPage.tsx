import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type {
  FeyloreChannelChatMessagePublic,
  FeyloreChannelPublic,
  FeyloreChannelTuneInResponse,
  FeyloreLayoutPreset,
} from "@shared/live-tv-channels";
import { NavBackLink } from "../../../components/icons/NavLinks";
import {
  Button,
  ButtonLink,
  Input,
  Select,
} from "../../../components/primitives";
import { ErrorState, LoadingState } from "../../../components/states";
import { usePlayback } from "../../../playback/context/PlaybackContext";
import { VideoEngine } from "../../../playback/engine/VideoEngine";
import {
  channelDetailPath,
  channelStudioPath,
  channelsPath,
} from "../../../routes/paths";
import { api } from "../../api";
import styles from "../../../components/channels/channels.module.css";

function formatClock(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatRemaining(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }
  return `${m}:${String(rem).padStart(2, "0")}`;
}

export function ChannelDestinationPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { playManifest } = usePlayback();

  const [channel, setChannel] = useState<FeyloreChannelPublic | null>(null);
  const [tune, setTune] = useState<FeyloreChannelTuneInResponse | null>(null);
  const [neighborSlugs, setNeighborSlugs] = useState<string[]>([]);
  const [messages, setMessages] = useState<FeyloreChannelChatMessagePublic[]>(
    [],
  );
  const [chatDraft, setChatDraft] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  const [sendingChat, setSendingChat] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewerCount, setViewerCount] = useState(0);
  const [layoutMode, setLayoutMode] = useState<FeyloreLayoutPreset>("standard");
  const [showWatermark, setShowWatermark] = useState(true);
  const [showTicker, setShowTicker] = useState(true);
  const [showAnnouncements, setShowAnnouncements] = useState(true);
  const [showWhatsNextStrip, setShowWhatsNextStrip] = useState(true);
  const [overlayMenuOpen, setOverlayMenuOpen] = useState(false);
  const [sideTab, setSideTab] = useState<"chat" | "schedule">("chat");
  const [muted, setMuted] = useState(false);
  const [playStatus, setPlayStatus] = useState<
    "idle" | "loading" | "playing" | "paused" | "error"
  >("idle");
  const [liveCountdownSec, setLiveCountdownSec] = useState<number>(0);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<VideoEngine | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeSlotIdRef = useRef<string | null>(null);
  const sessionIdRef = useRef<string>(
    `feych-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  );
  const watchedSecRef = useRef<number>(0);

  const refreshTuneIn = useCallback(async () => {
    if (!slug) return;
    try {
      const [chRes, tuneRes] = await Promise.all([
        api<{ data: FeyloreChannelPublic }>(`/channels/${slug}`),
        api<{ data: FeyloreChannelTuneInResponse }>(
          `/channels/${slug}/tune-in`,
        ),
      ]);
      setChannel(chRes.data);
      setTune(tuneRes.data);
      setViewerCount(tuneRes.data.viewerCount);
      setLiveCountdownSec(tuneRes.data.nowPlaying?.remainingSeconds ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Channel unavailable");
    }
  }, [slug]);

  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    activeSlotIdRef.current = null;

    void Promise.all([
      api<{ data: FeyloreChannelPublic }>(`/channels/${slug}`),
      api<{ data: FeyloreChannelTuneInResponse }>(`/channels/${slug}/tune-in`),
      api<{ data: FeyloreChannelChatMessagePublic[] }>(
        `/channels/${slug}/chat`,
      ).catch(() => ({ data: [] })),
      api<{ data: FeyloreChannelPublic[] }>(
        "/channels?scope=all_visible",
      ).catch(() => ({ data: [] })),
    ])
      .then(([chRes, tuneRes, chatRes, listRes]) => {
        if (cancelled) return;
        setChannel(chRes.data);
        setLayoutMode(chRes.data.branding.layoutPreset ?? "standard");
        setTune(tuneRes.data);
        setViewerCount(tuneRes.data.viewerCount);
        setLiveCountdownSec(tuneRes.data.nowPlaying?.remainingSeconds ?? 0);
        setMessages(chatRes.data);
        setNeighborSlugs(listRes.data.map((c) => c.slug));
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [slug]);

  // Mount & soft-sync media playback to the authoritative slot offset
  const mountCurrentSlotMedia = useCallback(
    async (forceResync = false) => {
      const nowPlaying = tune?.nowPlaying;
      if (!nowPlaying) return;

      if (!forceResync && activeSlotIdRef.current === nowPlaying.slotId) {
        return;
      }
      activeSlotIdRef.current = nowPlaying.slotId;

      if (
        !nowPlaying.authorized ||
        nowPlaying.isIntermission ||
        !nowPlaying.playbackManifest
      ) {
        engineRef.current?.destroy();
        engineRef.current = null;
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.removeAttribute("src");
        }
        setPlayStatus("idle");
        return;
      }

      const elapsedSinceFetchSec = Math.max(
        0,
        Math.floor((Date.now() - (tune?.serverNowMs ?? Date.now())) / 1000),
      );
      const targetOffsetSec = Math.min(
        Math.max(0, nowPlaying.durationSeconds - 2),
        nowPlaying.offsetSeconds + elapsedSinceFetchSec,
      );

      const manifest = nowPlaying.playbackManifest;

      if (manifest.mediaKind === "audio") {
        engineRef.current?.destroy();
        engineRef.current = null;
        const el = audioRef.current;
        if (el && manifest.sources[0]) {
          setPlayStatus("loading");
          el.src = manifest.sources[0].url;
          el.muted = muted;
          const onLoaded = () => {
            if (targetOffsetSec > 0 && Number.isFinite(el.duration)) {
              el.currentTime = Math.min(targetOffsetSec, el.duration - 1);
            } else if (targetOffsetSec > 0) {
              try {
                el.currentTime = targetOffsetSec;
              } catch {
                // Live stream may not seek
              }
            }
            void el.play().catch(() => setPlayStatus("paused"));
          };
          el.addEventListener("loadedmetadata", onLoaded, { once: true });
          el.load();
        }
        return;
      }

      // Video slot
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute("src");
      }

      if (!engineRef.current) {
        const eng = new VideoEngine();
        eng.onStateChange((st) => {
          if (st.status === "playing") setPlayStatus("playing");
          else if (st.status === "paused") setPlayStatus("paused");
          else if (st.status === "loading") setPlayStatus("loading");
          else if (st.status === "error") setPlayStatus("error");
        });
        engineRef.current = eng;
      }

      if (videoMountRef.current) {
        engineRef.current.attachTo(videoMountRef.current);
      }
      engineRef.current.setMuted(muted);
      await engineRef.current.load(manifest.sources);
      if (targetOffsetSec > 0 && nowPlaying.workType !== "live_tv_channel") {
        const media = engineRef.current.getMediaElement();
        if (
          media &&
          Number.isFinite(media.duration) &&
          media.duration > 2 &&
          targetOffsetSec < media.duration - 1
        ) {
          engineRef.current.seek(targetOffsetSec);
        }
      }
      await engineRef.current.play();
    },
    [muted, tune],
  );

  useEffect(() => {
    void mountCurrentSlotMedia(false);
  }, [mountCurrentSlotMedia]);

  useEffect(() => {
    return () => {
      engineRef.current?.destroy();
      engineRef.current = null;
    };
  }, []);

  // Countdown tick & automatic transition to next scheduled slot when current slot ends
  useEffect(() => {
    const endsIso = tune?.nowPlaying?.endsAt;
    if (!endsIso) return;
    const endsMs = Date.parse(endsIso);
    if (!Number.isFinite(endsMs)) return;

    const interval = setInterval(() => {
      const rem = Math.max(0, Math.ceil((endsMs - Date.now()) / 1000));
      setLiveCountdownSec(rem);
      if (rem <= 0) {
        clearInterval(interval);
        void refreshTuneIn();
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [refreshTuneIn, tune?.nowPlaying?.endsAt, tune?.nowPlaying?.slotId]);

  // Realtime SSE subscription for viewer count, chat, announcements & schedule revisions
  useEffect(() => {
    if (!slug) return;
    const es = new EventSource(
      `/api/v1/channels/${encodeURIComponent(slug)}/events`,
      {
        withCredentials: true,
      },
    );
    es.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as {
          type: string;
          viewerCount?: number;
          message?: FeyloreChannelChatMessagePublic;
          messageId?: string;
        };
        if (
          parsed.type === "viewer_count" &&
          typeof parsed.viewerCount === "number"
        ) {
          setViewerCount(parsed.viewerCount);
        } else if (parsed.type === "chat_message" && parsed.message) {
          setMessages((prev) =>
            prev.some((m) => m.id === parsed.message!.id)
              ? prev
              : [...prev.slice(-199), parsed.message!],
          );
        } else if (parsed.type === "chat_deleted" && parsed.messageId) {
          setMessages((prev) => prev.filter((m) => m.id !== parsed.messageId));
        } else if (
          parsed.type === "schedule_revision" ||
          parsed.type === "announcement" ||
          parsed.type === "chat_settings"
        ) {
          void refreshTuneIn();
        }
      } catch {
        // ignore malformed frame
      }
    };
    return () => {
      es.close();
    };
  }, [refreshTuneIn, slug]);

  // Keyboard channel surfing (PageUp/PageDown or Alt+ArrowUp/ArrowDown)
  const surfNeighbor = useCallback(
    (delta: -1 | 1) => {
      if (!slug || neighborSlugs.length <= 1) return;
      const idx = neighborSlugs.indexOf(slug);
      if (idx < 0) return;
      const nextIdx =
        (idx + delta + neighborSlugs.length) % neighborSlugs.length;
      const target = neighborSlugs[nextIdx];
      if (target && target !== slug) {
        navigate(channelDetailPath(target));
      }
    },
    [navigate, neighborSlugs, slug],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "PageUp") {
        e.preventDefault();
        surfNeighbor(-1);
      } else if (e.key === "PageDown") {
        e.preventDefault();
        surfNeighbor(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [surfNeighbor]);

  // Actual authorized consumption heartbeat (only when playing authorized slot)
  useEffect(() => {
    const nowSlot = tune?.nowPlaying;
    if (
      playStatus !== "playing" ||
      !channel ||
      !nowSlot ||
      !nowSlot.authorized ||
      nowSlot.isIntermission
    ) {
      return;
    }
    const timer = setInterval(() => {
      if (document.hidden) return;
      watchedSecRef.current += 15;
      void api("/tv/live/consumption", {
        method: "POST",
        body: JSON.stringify({
          sourceType: "feylore_channel",
          sourceId: channel.id,
          ...(nowSlot.workType ? { underlyingWorkType: nowSlot.workType } : {}),
          ...(nowSlot.workId ? { underlyingWorkId: nowSlot.workId } : {}),
          actualSeconds: watchedSecRef.current,
          mediaKind: nowSlot.mediaKind === "audio" ? "audio" : "video",
          clientSessionId: sessionIdRef.current,
        }),
      }).catch(() => undefined);
    }, 15_000);
    return () => clearInterval(timer);
  }, [channel, playStatus, tune?.nowPlaying]);

  async function handleToggleFollow() {
    if (!channel) return;
    const res = await api<{ data: { following: boolean; favorite: boolean } }>(
      `/channels/${channel.slug}/follow`,
      {
        method: "PUT",
        body: JSON.stringify({ following: !channel.following }),
      },
    );
    setChannel((prev) =>
      prev
        ? {
            ...prev,
            following: res.data.following,
            favorite: res.data.favorite,
          }
        : prev,
    );
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!channel || !chatDraft.trim()) return;
    setSendingChat(true);
    setChatError(null);
    try {
      const res = await api<{ data: FeyloreChannelChatMessagePublic }>(
        `/channels/${channel.slug}/chat`,
        {
          method: "POST",
          body: JSON.stringify({ body: chatDraft.trim() }),
        },
      );
      setChatDraft("");
      setMessages((prev) =>
        prev.some((m) => m.id === res.data.id) ? prev : [...prev, res.data],
      );
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Could not send message",
      );
    } finally {
      setSendingChat(false);
    }
  }

  async function handleDeleteChat(messageId: string) {
    if (!channel) return;
    await api(`/channels/${channel.slug}/chat/${messageId}`, {
      method: "DELETE",
    });
    setMessages((prev) => prev.filter((m) => m.id !== messageId));
  }

  async function handleMuteUser(userId: string) {
    if (!channel) return;
    await api(`/channels/${channel.slug}/mute/${userId}`, {
      method: "POST",
      body: JSON.stringify({ durationMinutes: 15 }),
    });
  }

  async function handleDockToMiniPlayer() {
    const manifest = tune?.nowPlaying?.playbackManifest;
    if (!manifest) return;
    engineRef.current?.pause();
    audioRef.current?.pause();
    await playManifest({ ...manifest, sessionMode: "persistent" });
  }

  function togglePlayPause() {
    const nowSlot = tune?.nowPlaying;
    if (!nowSlot || !nowSlot.authorized || nowSlot.isIntermission) return;
    if (nowSlot.mediaKind === "audio") {
      const el = audioRef.current;
      if (!el) return;
      if (el.paused) void el.play();
      else el.pause();
      return;
    }
    const eng = engineRef.current;
    if (!eng) {
      void mountCurrentSlotMedia(true);
      return;
    }
    if (playStatus === "playing") eng.pause();
    else void eng.play();
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    engineRef.current?.setMuted(next);
    if (audioRef.current) audioRef.current.muted = next;
  }

  const accentClass = useMemo(() => {
    const preset = channel?.branding.accentPreset ?? "default";
    if (preset === "violet") return styles.accent_violet;
    if (preset === "amber") return styles.accent_amber;
    if (preset === "emerald") return styles.accent_emerald;
    if (preset === "rose") return styles.accent_rose;
    if (preset === "sky") return styles.accent_sky;
    return "";
  }, [channel?.branding.accentPreset]);

  const slotProgressPct = useMemo(() => {
    const slot = tune?.nowPlaying;
    if (!slot) return 0;
    const dur = Math.max(1, slot.durationSeconds);
    const elapsed = Math.max(0, dur - liveCountdownSec);
    return Math.max(0, Math.min(100, Math.round((elapsed / dur) * 100)));
  }, [liveCountdownSec, tune?.nowPlaying]);

  if (loading) return <LoadingState />;
  if (error || !channel || !tune) {
    return <ErrorState message={error ?? "Channel not found"} />;
  }

  const nowSlot = tune.nowPlaying;
  const topAnnouncement = tune.activeAnnouncements.find(
    (a) => a.kind !== "ticker",
  );
  const tickerText =
    tune.activeAnnouncements.find((a) => a.kind === "ticker")?.message ??
    (channel.branding.tickerEnabled ? channel.branding.tickerText : null);

  return (
    <div className={`${styles.destinationRoot} ${accentClass}`}>
      <div className={styles.topBar}>
        <NavBackLink to={channelsPath()}>Feylore Channels</NavBackLink>
        <div className={styles.toolbarRow}>
          {neighborSlugs.length > 1 && (
            <>
              <Button
                type="button"
                size="sm"
                onClick={() => surfNeighbor(-1)}
                aria-label="Previous channel"
              >
                ◀ Prev Ch
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => surfNeighbor(1)}
                aria-label="Next channel"
              >
                Next Ch ▶
              </Button>
            </>
          )}
          <Select
            aria-label="Room layout mode"
            value={layoutMode}
            onChange={(e) =>
              setLayoutMode(e.target.value as FeyloreLayoutPreset)
            }
            style={{ width: "auto" }}
          >
            <option value="standard">Standard Room</option>
            <option value="compact">Compact Header</option>
            <option value="immersive">Immersive Theater</option>
          </Select>
        </div>
      </div>

      {layoutMode !== "immersive" && (
        <div className={styles.destinationHeader}>
          <div className={styles.channelIdentity}>
            <span className={styles.channelLogoThumb}>
              {channel.channelNumber ??
                (channel.callsign
                  ? channel.callsign.slice(0, 4)
                  : channel.name.slice(0, 2).toUpperCase())}
            </span>
            <div className={styles.titleGroup}>
              <div className={styles.toolbarRow}>
                <h1 className={styles.pageTitle}>
                  {channel.channelNumber ? `${channel.channelNumber} · ` : ""}
                  {channel.name}
                </h1>
                {channel.callsign && (
                  <span className={styles.callsignBadge}>
                    {channel.callsign}
                  </span>
                )}
                <span className={styles.callsignBadge}>
                  <span className={styles.liveDot} />
                  {viewerCount}{" "}
                  {channel.channelKind === "audio" ? "listening" : "watching"}
                </span>
              </div>
              {layoutMode === "standard" && channel.description && (
                <p className={styles.pageSubtitle}>{channel.description}</p>
              )}
            </div>
          </div>

          <div className={styles.toolbarRow}>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleToggleFollow()}
            >
              {channel.following ? "Following" : "Follow"}
            </Button>
            {channel.canEdit && (
              <ButtonLink
                to={channelStudioPath(channel.slug)}
                variant="primary"
                size="sm"
              >
                Channel Studio
              </ButtonLink>
            )}
          </div>
        </div>
      )}

      <div
        className={
          layoutMode === "immersive"
            ? styles.destinationRoomFull
            : styles.destinationRoomGrid
        }
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-3)",
            minWidth: 0,
          }}
        >
          <div ref={stageRef} className={styles.stageFrame}>
            {/* Client-side Channel Overlays (Individually suppressible by viewer) */}
            {showWatermark &&
              channel.branding.watermarkEnabled &&
              (channel.branding.watermarkText || channel.callsign) && (
                <div className={styles.stageWatermark}>
                  {channel.branding.watermarkText || channel.callsign}
                </div>
              )}

            {showAnnouncements && topAnnouncement && (
              <div className={styles.stageAnnouncementBanner}>
                {topAnnouncement.message}
              </div>
            )}

            {!nowSlot || !nowSlot.authorized || nowSlot.isIntermission ? (
              <div className={styles.intermissionStage}>
                <span className={styles.callsignBadge}>
                  {nowSlot && !nowSlot.authorized
                    ? "UNAVAILABLE SLOT"
                    : "INTERMISSION"}
                </span>
                <h2 style={{ margin: 0, fontSize: "1.35rem" }}>
                  {nowSlot?.title ??
                    channel.branding.offlineTitle ??
                    "Stand By"}
                </h2>
                <p
                  style={{
                    margin: 0,
                    maxWidth: "460px",
                    opacity: 0.82,
                    fontSize: "0.88rem",
                  }}
                >
                  {nowSlot?.subtitle ??
                    channel.branding.offlineSubtitle ??
                    "Programming continues at the next scheduled slot."}
                </p>
                {liveCountdownSec > 0 && (
                  <span style={{ fontSize: "0.8rem", opacity: 0.75 }}>
                    Next slot begins in {formatRemaining(liveCountdownSec)}
                  </span>
                )}
              </div>
            ) : nowSlot.mediaKind === "audio" ? (
              <div className={styles.audioStage}>
                <div className={styles.audioArtworkBox}>
                  {nowSlot.artworkUrl ? (
                    <img src={nowSlot.artworkUrl} alt={nowSlot.title} />
                  ) : (
                    <span style={{ fontSize: "2rem", fontWeight: 700 }}>
                      {channel.callsign ??
                        channel.name.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className={styles.audioStageInfo}>
                  <span className={styles.callsignBadge}>
                    <span className={styles.liveDot} />
                    ON AIR · {nowSlot.blockName}
                  </span>
                  <h2 style={{ margin: 0, fontSize: "1.4rem" }}>
                    {nowSlot.title}
                  </h2>
                  {nowSlot.subtitle && (
                    <p
                      style={{ margin: 0, opacity: 0.82, fontSize: "0.92rem" }}
                    >
                      {nowSlot.subtitle}
                    </p>
                  )}
                  <span style={{ fontSize: "0.8rem", opacity: 0.75 }}>
                    Remaining in slot: {formatRemaining(liveCountdownSec)}
                  </span>
                  <audio
                    ref={audioRef}
                    onPlay={() => setPlayStatus("playing")}
                    onPause={() => setPlayStatus("paused")}
                    onError={() => setPlayStatus("error")}
                  />
                </div>
              </div>
            ) : (
              <div ref={videoMountRef} className={styles.videoMount} />
            )}

            {showTicker && tickerText && (
              <div className={styles.stageTicker}>{tickerText}</div>
            )}
          </div>

          <div className={styles.stageControlBar}>
            {nowSlot && (
              <div className={styles.slotProgressTrack} aria-hidden>
                <div
                  className={styles.slotProgressFill}
                  style={{ width: `${slotProgressPct}%` }}
                />
              </div>
            )}
            <div className={styles.stageControlRow}>
              <div className={styles.mediaControlGroup}>
                {nowSlot && nowSlot.authorized && !nowSlot.isIntermission && (
                  <>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={togglePlayPause}
                    >
                      {playStatus === "playing" ? "Pause" : "Play"}
                    </Button>
                    <Button type="button" size="sm" onClick={toggleMute}>
                      {muted ? "Unmute" : "Mute"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        void refreshTuneIn().then(() =>
                          mountCurrentSlotMedia(true),
                        );
                      }}
                    >
                      Sync to Live
                    </Button>
                  </>
                )}
              </div>

              <div className={styles.mediaControlGroup}>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setOverlayMenuOpen((v) => !v)}
                  aria-expanded={overlayMenuOpen}
                >
                  Overlays
                </Button>
                {nowSlot?.mediaKind === "audio" &&
                  nowSlot.authorized &&
                  nowSlot.playbackManifest && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void handleDockToMiniPlayer()}
                    >
                      Dock to Mini-Player
                    </Button>
                  )}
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
              </div>
            </div>

            {overlayMenuOpen && (
              <div
                className={styles.toolbarRow}
                style={{
                  paddingTop: "var(--space-1)",
                  borderTop: "1px solid var(--color-border)",
                }}
              >
                <Button
                  type="button"
                  size="sm"
                  variant={showWatermark ? "primary" : "default"}
                  onClick={() => setShowWatermark((v) => !v)}
                >
                  Watermark: {showWatermark ? "On" : "Off"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={showTicker ? "primary" : "default"}
                  onClick={() => setShowTicker((v) => !v)}
                >
                  Ticker: {showTicker ? "On" : "Off"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={showAnnouncements ? "primary" : "default"}
                  onClick={() => setShowAnnouncements((v) => !v)}
                >
                  Announcements: {showAnnouncements ? "On" : "Off"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={showWhatsNextStrip ? "primary" : "default"}
                  onClick={() => setShowWhatsNextStrip((v) => !v)}
                >
                  Up Next: {showWhatsNextStrip ? "On" : "Off"}
                </Button>
              </div>
            )}
          </div>

          {showWhatsNextStrip &&
            channel.branding.showWhatsNext &&
            (nowSlot || tune.whatsNext) && (
              <div className={styles.nowBox}>
                {nowSlot && (
                  <div>
                    <span className={styles.nowLabel}>
                      On Air ({formatClock(nowSlot.startsAt)}–
                      {formatClock(nowSlot.endsAt)}) ·{" "}
                      {formatRemaining(liveCountdownSec)} left
                    </span>
                    <div className={styles.nowTitle}>{nowSlot.title}</div>
                    {nowSlot.subtitle && nowSlot.authorized && (
                      <div className={styles.nowNext}>{nowSlot.subtitle}</div>
                    )}
                  </div>
                )}
                {tune.whatsNext && (
                  <div className={styles.nowNext}>
                    <strong>
                      Up Next ({formatClock(tune.whatsNext.startsAt)}):
                    </strong>{" "}
                    {tune.whatsNext.title}
                  </div>
                )}
              </div>
            )}
        </div>

        {layoutMode !== "immersive" && (
          <aside className={styles.sidePanel} aria-label="Channel room sidebar">
            <div className={styles.sidePanelHeader}>
              <div className={styles.toolbarRow}>
                <Button
                  type="button"
                  size="sm"
                  variant={sideTab === "chat" ? "primary" : "subtle"}
                  onClick={() => setSideTab("chat")}
                >
                  Chat
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={sideTab === "schedule" ? "primary" : "subtle"}
                  onClick={() => setSideTab("schedule")}
                >
                  Schedule
                </Button>
              </div>
              <span
                style={{
                  fontSize: "0.75rem",
                  color: "var(--color-text-muted)",
                }}
              >
                {channel.chatSettings.slowModeSeconds > 0
                  ? `Slow mode: ${channel.chatSettings.slowModeSeconds}s`
                  : `${viewerCount} online`}
              </span>
            </div>

            {sideTab === "chat" ? (
              <>
                <div className={styles.chatList}>
                  {!channel.chatSettings.enabled ? (
                    <p className={styles.pageSubtitle}>
                      Chat is currently turned off for this channel.
                    </p>
                  ) : messages.length === 0 ? (
                    <p className={styles.pageSubtitle}>
                      {channel.channelKind === "audio"
                        ? "No messages yet. Start the conversation while listening!"
                        : "No messages yet. Start the conversation while watching!"}
                    </p>
                  ) : (
                    messages.map((msg) => (
                      <div key={msg.id} className={styles.chatItem}>
                        <div>
                          <span className={styles.chatAuthor}>
                            {msg.displayName}
                          </span>
                          <span>{msg.body}</span>
                        </div>
                        {channel.canModerate && (
                          <div
                            style={{ display: "flex", gap: 4, flexShrink: 0 }}
                          >
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => void handleDeleteChat(msg.id)}
                              aria-label="Delete message"
                            >
                              ✕
                            </Button>
                            {msg.userId !== channel.ownerUserId && (
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => void handleMuteUser(msg.userId)}
                                aria-label="Mute user 15m"
                              >
                                Mute
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {chatError && (
                  <div
                    style={{
                      padding: "4px 12px",
                      fontSize: "0.75rem",
                      color: "#ef4444",
                    }}
                    role="alert"
                  >
                    {chatError}
                  </div>
                )}

                {channel.chatSettings.enabled && (
                  <form
                    className={styles.chatForm}
                    onSubmit={(e) => void handleSendChat(e)}
                  >
                    <Input
                      aria-label="Chat message"
                      value={chatDraft}
                      maxLength={600}
                      onChange={(e) => setChatDraft(e.target.value)}
                      placeholder="Send a message…"
                    />
                    <Button
                      type="submit"
                      variant="primary"
                      size="sm"
                      disabled={sendingChat || !chatDraft.trim()}
                    >
                      Send
                    </Button>
                  </form>
                )}
              </>
            ) : (
              <div className={styles.chatList}>
                {nowSlot && (
                  <div className={styles.nowBox}>
                    <span className={styles.nowLabel}>Now On Air</span>
                    <span className={styles.nowTitle}>{nowSlot.title}</span>
                    <span className={styles.nowNext}>
                      {formatClock(nowSlot.startsAt)}–
                      {formatClock(nowSlot.endsAt)}
                    </span>
                  </div>
                )}
                {tune.upcoming.map((slot) => (
                  <div
                    key={slot.slotId}
                    style={{
                      paddingBottom: "var(--space-2)",
                      borderBottom: "1px solid var(--color-border)",
                    }}
                  >
                    <div style={{ fontSize: "0.82rem", fontWeight: 600 }}>
                      {slot.title}
                    </div>
                    <div
                      style={{
                        fontSize: "0.73rem",
                        color: "var(--color-text-muted)",
                      }}
                    >
                      {formatClock(slot.startsAt)}–{formatClock(slot.endsAt)} ·{" "}
                      {slot.blockName}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
