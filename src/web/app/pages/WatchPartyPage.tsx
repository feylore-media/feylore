import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useTranslation } from "react-i18next";
import Hls from "hls.js";
import type {
  PlaybackPartyDetail,
  PlaybackPartyMessagePublic,
  PlaybackPartyRealtimeEvent,
  PlaybackPartySyncState,
} from "@shared/playback-party";
import type { VideoPlaybackPlan } from "@shared/video";
import { api, formatApiError } from "../api";
import { Button, Select } from "../../components/primitives";
import {
  Badge,
  ConfirmDialog,
  Notice,
  StatusIndicator,
} from "../../components/ui";
import { LoadingState, EmptyState } from "../../components/states";
import { UserIdentity } from "../../components/users";
import { MentionText, MentionTextArea } from "../../components/mentions";
import { formatPlaybackTime } from "../../playback/components/playbackUtils";
import styles from "./watch-party.module.css";
import pageStyles from "./pages.module.css";

const DRIFT_CORRECTION_THRESHOLD_SECONDS = 1.5;

function computeEffectivePosition(sync: PlaybackPartySyncState): number {
  if (sync.playbackState !== "playing") return sync.positionSeconds;
  const elapsed = Math.max(
    0,
    (Date.now() - Date.parse(sync.stateUpdatedAt)) / 1000,
  );
  return sync.positionSeconds + elapsed * sync.playbackRate;
}

export function WatchPartyPage() {
  const { id: clubId, partyId } = useParams<{ id?: string; partyId: string }>();
  const { t } = useTranslation("clubs");

  const [party, setParty] = useState<PlaybackPartyDetail | null>(null);
  const [messages, setMessages] = useState<PlaybackPartyMessagePublic[]>([]);
  const [plan, setPlan] = useState<VideoPlaybackPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [chatBody, setChatBody] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [confirmEndOpen, setConfirmEndOpen] = useState(false);
  const [confirmCancelOpen, setConfirmCancelOpen] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const syncRef = useRef<PlaybackPartySyncState | null>(null);
  const roleKeyRef = useRef<string>("");
  const lastJoinedRef = useRef(false);

  const loadInitial = useCallback(async () => {
    if (!partyId) return;
    setLoading(true);
    setError("");
    try {
      const [detailRes, msgRes] = await Promise.all([
        api<{ data: PlaybackPartyDetail }>(`/playback/parties/${partyId}`),
        api<{ data: PlaybackPartyMessagePublic[] }>(
          `/playback/parties/${partyId}/messages?limit=50`,
        ),
      ]);
      setParty(detailRes.data);
      syncRef.current = detailRes.data.sync;
      setMessages(msgRes.data);

      if (
        detailRes.data.viewerMediaAccess.authorized &&
        detailRes.data.viewerMediaAccess.fileId
      ) {
        const planRes = await api<{ data: VideoPlaybackPlan }>(
          "/video/playback-plan",
          {
            method: "POST",
            body: JSON.stringify({
              fileId: detailRes.data.viewerMediaAccess.fileId,
              startSession: true,
              capabilities: {
                mp4: true,
                webm: true,
                hls: true,
                h264: true,
                hevc: false,
                av1: false,
                aac: true,
                opus: true,
              },
            }),
          },
        );
        setPlan(planRes.data);
      } else {
        setPlan(null);
      }
    } catch (err) {
      setError(
        formatApiError(
          err,
          t("watchPartyLoadError", {
            defaultValue: "Could not load watch party.",
          }),
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [partyId, t]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  // Apply authoritative sync state to local video element without feedback loops.
  const applySyncToVideo = useCallback((sync: PlaybackPartySyncState) => {
    const video = videoRef.current;
    if (!video) return;
    const targetPos = computeEffectivePosition(sync);
    if (
      Math.abs(video.currentTime - targetPos) >
      DRIFT_CORRECTION_THRESHOLD_SECONDS
    ) {
      video.currentTime = targetPos;
    }
    if (video.playbackRate !== sync.playbackRate) {
      video.playbackRate = sync.playbackRate;
    }
    if (sync.playbackState === "playing" && video.paused) {
      void video.play().catch(() => {
        // Browser autoplay policy may require user click; controls remain available.
      });
    } else if (sync.playbackState === "paused" && !video.paused) {
      video.pause();
    }
  }, []);

  // Attach media source when playback plan resolves.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !plan) return;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (plan.hlsPlaylistUrl && Hls.isSupported()) {
      const hls = new Hls({ enableWorker: true });
      hls.loadSource(plan.hlsPlaylistUrl);
      hls.attachMedia(video);
      hlsRef.current = hls;
    } else {
      video.src = plan.hlsPlaylistUrl ?? `/api/v1/files/${plan.fileId}/content`;
    }
    if (syncRef.current) {
      applySyncToVideo(syncRef.current);
    }
    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [plan, applySyncToVideo]);

  // Subscribe to SSE party stream for live state, participants, chat, and revocation.
  useEffect(() => {
    if (!partyId) return;
    const es = new EventSource(`/api/v1/playback/parties/${partyId}/stream`, {
      withCredentials: true,
    });

    const onSnapshot = (e: MessageEvent) => {
      const evt = JSON.parse(e.data) as Extract<
        PlaybackPartyRealtimeEvent,
        { type: "party.snapshot" }
      >;
      roleKeyRef.current = evt.party.participants
        .map((p) => `${p.userId}:${p.role}`)
        .sort()
        .join(",");
      setParty(evt.party);
      syncRef.current = evt.party.sync;
      applySyncToVideo(evt.party.sync);
    };
    const onState = (e: MessageEvent) => {
      const evt = JSON.parse(e.data) as Extract<
        PlaybackPartyRealtimeEvent,
        { type: "party.state" }
      >;
      syncRef.current = evt.sync;
      setParty((prev) => (prev ? { ...prev, sync: evt.sync } : prev));
      applySyncToVideo(evt.sync);
    };
    const onParticipant = (e: MessageEvent) => {
      const evt = JSON.parse(e.data) as Extract<
        PlaybackPartyRealtimeEvent,
        { type: "party.participant" }
      >;
      const roleKey = evt.participants
        .map((p) => `${p.userId}:${p.role}`)
        .sort()
        .join(",");
      const roleChanged =
        Boolean(roleKeyRef.current) && roleKeyRef.current !== roleKey;
      roleKeyRef.current = roleKey;
      setParty((prev) =>
        prev ? { ...prev, participants: evt.participants } : prev,
      );
      if (roleChanged) {
        void loadInitial();
      }
    };
    const onMessage = (e: MessageEvent) => {
      const evt = JSON.parse(e.data) as Extract<
        PlaybackPartyRealtimeEvent,
        { type: "party.message" }
      >;
      setMessages((prev) =>
        prev.some((m) => m.id === evt.message.id)
          ? prev
          : [...prev, evt.message].slice(-50),
      );
    };
    const onEnded = (e: MessageEvent) => {
      const evt = JSON.parse(e.data) as Extract<
        PlaybackPartyRealtimeEvent,
        { type: "party.ended" }
      >;
      setParty((prev) => (prev ? { ...prev, status: evt.status } : prev));
      es.close();
    };

    es.addEventListener("party.snapshot", onSnapshot);
    es.addEventListener("party.state", onState);
    es.addEventListener("party.participant", onParticipant);
    es.addEventListener("party.message", onMessage);
    es.addEventListener("party.ended", onEnded);

    return () => {
      es.close();
    };
  }, [partyId, applySyncToVideo, loadInitial]);

  // Periodic drift-correction check while playing (handles local buffering recovery).
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (syncRef.current && !buffering) {
        applySyncToVideo(syncRef.current);
      }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [applySyncToVideo, buffering]);

  // Auto-join active party once when opened.
  useEffect(() => {
    if (
      !partyId ||
      !party ||
      party.status !== "active" ||
      lastJoinedRef.current
    ) {
      return;
    }
    lastJoinedRef.current = true;
    void api<{ data: PlaybackPartyDetail }>(
      `/playback/parties/${partyId}/join`,
      {
        method: "POST",
      },
    )
      .then((res) => setParty(res.data))
      .catch(() => {
        // Ignore if already joined or unauthorized.
      });
  }, [partyId, party]);

  async function sendControl(
    action: "play" | "pause" | "seek" | "rate",
    extra?: { positionSeconds?: number; playbackRate?: number },
  ) {
    if (!partyId || !party) return;
    const res = await api<{ data: PlaybackPartySyncState }>(
      `/playback/parties/${partyId}/control`,
      {
        method: "POST",
        body: JSON.stringify({
          action,
          ...extra,
          expectedRevision: party.sync.syncRevision,
        }),
      },
    );
    syncRef.current = res.data;
    setParty((prev) => (prev ? { ...prev, sync: res.data } : prev));
    applySyncToVideo(res.data);
  }

  async function handleStartScheduled() {
    if (!partyId) return;
    const res = await api<{ data: PlaybackPartyDetail }>(
      `/playback/parties/${partyId}/start`,
      { method: "POST" },
    );
    setParty(res.data);
    syncRef.current = res.data.sync;
  }

  async function handleSendChat(e: React.FormEvent) {
    e.preventDefault();
    if (!partyId || !chatBody.trim()) return;
    setSendingChat(true);
    try {
      await api(`/playback/parties/${partyId}/messages`, {
        method: "POST",
        body: JSON.stringify({ body: chatBody.trim() }),
      });
      setChatBody("");
    } finally {
      setSendingChat(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error || !party) {
    return (
      <EmptyState
        title={t("watchPartyNotFound", {
          defaultValue: "Watch party unavailable",
        })}
        detail={error || undefined}
      />
    );
  }

  const backHref = clubId ? `/clubs/${clubId}` : "/clubs";

  return (
    <div className={pageStyles.page}>
      <p>
        <Link to={backHref}>
          {clubId
            ? t("backToClub", { defaultValue: "Back to club" })
            : t("backToClubs")}
        </Link>
      </p>

      <header className={styles.controlsBar}>
        <div>
          <h1 style={{ margin: 0 }}>{party.title}</h1>
          <p className={pageStyles.lead} style={{ margin: 0 }}>
            {party.workSubtitle ? `${party.workSubtitle} · ` : ""}
            {party.workTitle}
          </p>
        </div>
        <div className={styles.controlsGroup}>
          <StatusIndicator
            role={
              party.status === "active"
                ? "success"
                : party.status === "scheduled"
                  ? "info"
                  : "neutral"
            }
            label={party.status}
          />
          {party.canManage && party.status === "scheduled" && (
            <Button
              type="button"
              variant="primary"
              onClick={() => void handleStartScheduled()}
            >
              {t("watchPartyStartAction", { defaultValue: "Start party" })}
            </Button>
          )}
          {party.canManage && party.status === "active" && (
            <Button type="button" onClick={() => setConfirmEndOpen(true)}>
              {t("watchPartyEndAction", { defaultValue: "End party" })}
            </Button>
          )}
          {party.canManage &&
            (party.status === "scheduled" || party.status === "active") && (
              <Button type="button" onClick={() => setConfirmCancelOpen(true)}>
                {t("watchPartyCancelAction", { defaultValue: "Cancel party" })}
              </Button>
            )}
        </div>
      </header>

      {party.viewerMediaAccess.cutMismatchWarning && (
        <Notice tone="warning">
          {t("watchPartyCutMismatch", {
            defaultValue:
              "Your local file duration differs from the host's copy; playback timing may not align.",
          })}
        </Notice>
      )}

      <div className={styles.partyLayout}>
        <div className={styles.playerStage}>
          {!party.viewerMediaAccess.authorized ? (
            <div className={styles.blockedStage}>
              <Notice tone="warning">
                {party.viewerMediaAccess.reason ??
                  t("watchPartyNoMediaAccess", {
                    defaultValue:
                      "You do not have library access to play this title.",
                  })}
              </Notice>
            </div>
          ) : party.status !== "active" ? (
            <div className={styles.blockedStage}>
              <div>
                <p style={{ margin: 0, fontWeight: 600 }}>
                  {party.status === "scheduled" && party.scheduledStartAt
                    ? t("watchPartyScheduledFor", {
                        defaultValue: "Scheduled for {{date}}",
                        date: new Date(party.scheduledStartAt).toLocaleString(),
                      })
                    : t("watchPartyNotActive", {
                        defaultValue: "This watch party is not active.",
                      })}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className={styles.videoFrame}>
                <video
                  ref={videoRef}
                  className={styles.videoElement}
                  playsInline
                  controls={!party.canControl}
                  onWaiting={() => setBuffering(true)}
                  onPlaying={() => setBuffering(false)}
                />
              </div>
              <div className={styles.controlsBar}>
                <div className={styles.controlsGroup}>
                  {party.canControl ? (
                    <>
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() =>
                          void sendControl(
                            party.sync.playbackState === "playing"
                              ? "pause"
                              : "play",
                          )
                        }
                      >
                        {party.sync.playbackState === "playing"
                          ? t("pause", { defaultValue: "Pause" })
                          : t("play", { defaultValue: "Play" })}
                      </Button>
                      <Button
                        type="button"
                        onClick={() =>
                          void sendControl("seek", {
                            positionSeconds: Math.max(
                              0,
                              computeEffectivePosition(party.sync) - 10,
                            ),
                          })
                        }
                      >
                        -10s
                      </Button>
                      <Button
                        type="button"
                        onClick={() =>
                          void sendControl("seek", {
                            positionSeconds:
                              computeEffectivePosition(party.sync) + 10,
                          })
                        }
                      >
                        +10s
                      </Button>
                      <Select
                        aria-label={t("playbackRate", {
                          defaultValue: "Playback speed",
                        })}
                        value={String(party.sync.playbackRate)}
                        onChange={(e) =>
                          void sendControl("rate", {
                            playbackRate: Number(e.target.value),
                          })
                        }
                      >
                        {[0.5, 1, 1.25, 1.5, 2].map((rate) => (
                          <option key={rate} value={String(rate)}>
                            {rate}x
                          </option>
                        ))}
                      </Select>
                    </>
                  ) : (
                    <span className={pageStyles.lead}>
                      {t("watchPartySyncedToHost", {
                        defaultValue: "Synced to host",
                      })}
                    </span>
                  )}
                </div>
                <div className={styles.controlsGroup}>
                  {buffering && (
                    <Badge>
                      {t("buffering", { defaultValue: "Buffering" })}
                    </Badge>
                  )}
                  <span>
                    {formatPlaybackTime(computeEffectivePosition(party.sync))}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>

        <aside className={styles.sidebar}>
          <section className={styles.panelCard}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>
              {t("watchPartyParticipants", { defaultValue: "Participants" })} (
              {party.participants.length})
            </h2>
            <ul className={styles.participantList}>
              {party.participants.map((p) => (
                <li key={p.userId} className={styles.participantRow}>
                  <UserIdentity
                    user={{
                      id: p.userId,
                      displayName: p.displayName,
                      discriminator: p.discriminator ?? null,
                      profileHandle: p.profileHandle ?? null,
                      cosmetics: p.cosmetics,
                    }}
                  />
                  <Badge>
                    {p.role === "host"
                      ? t("watchPartyHost", { defaultValue: "Host" })
                      : p.isConnected
                        ? t("watchPartyLive", { defaultValue: "Live" })
                        : p.rsvpStatus}
                  </Badge>
                </li>
              ))}
            </ul>
          </section>

          <section className={styles.panelCard}>
            <h2 style={{ margin: 0, fontSize: "1rem" }}>
              {t("watchPartyChat", { defaultValue: "Party chat" })}
            </h2>
            <ul className={styles.chatList}>
              {messages.map((msg) => (
                <li key={msg.id} className={styles.chatMessage}>
                  <div className={styles.chatMeta}>
                    <UserIdentity
                      user={{
                        id: msg.authorUserId,
                        displayName: msg.authorDisplayName,
                        discriminator: msg.authorDiscriminator ?? null,
                        profileHandle: msg.authorProfileHandle ?? null,
                        cosmetics: msg.authorCosmetics,
                      }}
                    />
                    <span>
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>
                    <MentionText text={msg.body} mentions={msg.mentions} />
                  </p>
                </li>
              ))}
            </ul>
            {(party.status === "active" || party.status === "scheduled") && (
              <form
                onSubmit={(e) => void handleSendChat(e)}
                style={{ display: "grid", gap: "var(--space-2)" }}
              >
                <MentionTextArea
                  contextType="playback_party"
                  contextId={party.id}
                  value={chatBody}
                  onChange={setChatBody}
                  rows={2}
                  maxLength={1000}
                  placeholder={t("watchPartyChatPlaceholder", {
                    defaultValue: "Message participants (@mention)...",
                  })}
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={sendingChat || !chatBody.trim()}
                >
                  {t("send", { defaultValue: "Send" })}
                </Button>
              </form>
            )}
          </section>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmEndOpen}
        onOpenChange={setConfirmEndOpen}
        title={t("watchPartyEndAction", { defaultValue: "End party" })}
        description={t("watchPartyEndConfirm", {
          defaultValue: "End this watch party for all participants?",
        })}
        confirmLabel={t("watchPartyEndAction", { defaultValue: "End party" })}
        onConfirm={() => {
          void api(`/playback/parties/${party.id}/end`, {
            method: "POST",
          }).then(() => void loadInitial());
        }}
      />
      <ConfirmDialog
        open={confirmCancelOpen}
        onOpenChange={setConfirmCancelOpen}
        title={t("watchPartyCancelAction", { defaultValue: "Cancel party" })}
        description={t("watchPartyCancelConfirm", {
          defaultValue: "Cancel this watch party and notify participants?",
        })}
        confirmLabel={t("watchPartyCancelAction", {
          defaultValue: "Cancel party",
        })}
        onConfirm={() => {
          void api(`/playback/parties/${party.id}/cancel`, {
            method: "POST",
          }).then(() => void loadInitial());
        }}
      />
    </div>
  );
}
