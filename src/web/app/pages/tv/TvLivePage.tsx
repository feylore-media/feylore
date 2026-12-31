import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type {
  LiveTvAuthType,
  LiveTvGuideChannelEntry,
  LiveTvGuideResponse,
  LiveTvSourceTestResult,
  LiveTvVisibility,
} from "@shared/live-tv-channels";
import type { PlaybackManifest } from "@shared/playback";
import type { LiveTvPlaylistPublic } from "@shared/tv";
import {
  Button,
  ButtonLink,
  Checkbox,
  Input,
  SearchField,
  Select,
} from "../../../components/primitives";
import { LoadingState } from "../../../components/states";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../../components/ui/Dialog";
import { usePlayback } from "../../../playback/context/PlaybackContext";
import { channelsPath, tvLiveChannelPath } from "../../../routes/paths";
import { api } from "../../api";
import styles from "../../../components/channels/channels.module.css";

type LiveTvTab = "guide" | "channels" | "radio" | "sources";

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function TvLivePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = (
    ["guide", "channels", "radio", "sources"].includes(
      searchParams.get("tab") ?? "",
    )
      ? searchParams.get("tab")
      : "guide"
  ) as LiveTvTab;

  const setTab = (tab: LiveTvTab) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    setSearchParams(next, { replace: true });
  };

  const [windowOffsetHours, setWindowOffsetHours] = useState(0);
  const [selectedGroup, setSelectedGroup] = useState<string>("");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [guide, setGuide] = useState<LiveTvGuideResponse | null>(null);
  const [playlists, setPlaylists] = useState<LiveTvPlaylistPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Source creation / edit modal state
  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(
    null,
  );
  const [srcName, setSrcName] = useState("");
  const [srcVisibility, setSrcVisibility] =
    useState<LiveTvVisibility>("instance");
  const [srcUrl, setSrcUrl] = useState("");
  const [srcEpgUrl, setSrcEpgUrl] = useState("");
  const [srcAuthType, setSrcAuthType] = useState<LiveTvAuthType>("none");
  const [srcAuthUser, setSrcAuthUser] = useState("");
  const [srcAuthSecret, setSrcAuthSecret] = useState("");
  const [srcAuthHeader, setSrcAuthHeader] = useState("X-API-Key");
  const [srcMaxConns, setSrcMaxConns] = useState(2);
  const [srcRefreshMins, setSrcRefreshMins] = useState(360);
  const [testResult, setTestResult] = useState<LiveTvSourceTestResult | null>(
    null,
  );
  const [sourceFormError, setSourceFormError] = useState<string | null>(null);
  const [sourceBusy, setSourceBusy] = useState(false);

  const { playManifest } = usePlayback();

  const windowBounds = useMemo(() => {
    const baseMs =
      Math.floor(Date.now() / (30 * 60_000)) * (30 * 60_000) +
      windowOffsetHours * 3600_000;
    return {
      startMs: baseMs,
      endMs: baseMs + 4 * 3600_000,
    };
  }, [windowOffsetHours]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        start: new Date(windowBounds.startMs).toISOString(),
        end: new Date(windowBounds.endMs).toISOString(),
        limit: "200",
      });
      if (favoritesOnly) qs.set("favoritesOnly", "true");

      const [guideRes, playlistsRes] = await Promise.all([
        api<{ data: LiveTvGuideResponse }>(`/tv/live/guide?${qs.toString()}`),
        api<{ data: LiveTvPlaylistPublic[] }>("/tv/live/playlists"),
      ]);
      setGuide(guideRes.data);
      setPlaylists(playlistsRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Live TV");
    } finally {
      setLoading(false);
    }
  }, [favoritesOnly, windowBounds.endMs, windowBounds.startMs]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredChannels = useMemo(() => {
    const all = guide?.channels ?? [];
    const term = query.trim().toLowerCase();
    return all.filter((ch) => {
      if (activeTab === "channels" && ch.mediaKind !== "video") return false;
      if (activeTab === "radio" && ch.mediaKind !== "audio") return false;
      if (selectedGroup && ch.groupTitle !== selectedGroup) return false;
      if (favoritesOnly && !ch.favorite) return false;
      if (!term) return true;
      return (
        ch.name.toLowerCase().includes(term) ||
        (ch.groupTitle ?? "").toLowerCase().includes(term) ||
        (ch.nowPlaying?.title ?? "").toLowerCase().includes(term) ||
        ch.programs.some((p) => p.title.toLowerCase().includes(term))
      );
    });
  }, [activeTab, favoritesOnly, guide?.channels, query, selectedGroup]);

  const rulerTicks = useMemo(() => {
    const ticks: string[] = [];
    for (let i = 0; i < 8; i++) {
      ticks.push(
        formatShortTime(
          new Date(windowBounds.startMs + i * 30 * 60_000).toISOString(),
        ),
      );
    }
    return ticks;
  }, [windowBounds.startMs]);

  const nowLinePercent = useMemo(() => {
    const now = Date.now();
    if (now < windowBounds.startMs || now > windowBounds.endMs) return null;
    return (
      ((now - windowBounds.startMs) /
        (windowBounds.endMs - windowBounds.startMs)) *
      100
    );
  }, [windowBounds.endMs, windowBounds.startMs]);

  async function toggleFavorite(ch: LiveTvGuideChannelEntry) {
    setBusyId(ch.id);
    try {
      const res = await api<{ data: { favorite: boolean } }>(
        `/tv/live/channels/${ch.id}/favorite`,
        {
          method: "PUT",
          body: JSON.stringify({ favorite: !ch.favorite }),
        },
      );
      setGuide((prev) =>
        prev
          ? {
              ...prev,
              channels: prev.channels.map((item) =>
                item.id === ch.id
                  ? { ...item, favorite: res.data.favorite }
                  : item,
              ),
            }
          : prev,
      );
    } finally {
      setBusyId(null);
    }
  }

  async function playRadioOrCatchup(urlPath: string, id: string) {
    setBusyId(id);
    setError(null);
    try {
      const res = await api<{ data: PlaybackManifest }>(urlPath);
      await playManifest(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Playback failed");
    } finally {
      setBusyId(null);
    }
  }

  function openCreateSourceModal() {
    setEditingPlaylistId(null);
    setSrcName("");
    setSrcVisibility("instance");
    setSrcUrl("");
    setSrcEpgUrl("");
    setSrcAuthType("none");
    setSrcAuthUser("");
    setSrcAuthSecret("");
    setSrcAuthHeader("X-API-Key");
    setSrcMaxConns(2);
    setSrcRefreshMins(360);
    setTestResult(null);
    setSourceFormError(null);
    setSourceModalOpen(true);
  }

  function openEditSourceModal(pl: LiveTvPlaylistPublic) {
    setEditingPlaylistId(pl.id);
    setSrcName(pl.name);
    setSrcVisibility(pl.visibility ?? "instance");
    setSrcUrl("");
    setSrcEpgUrl(pl.epgUrl ?? "");
    setSrcAuthType(pl.authType ?? "none");
    setSrcAuthUser("");
    setSrcAuthSecret("");
    setSrcAuthHeader("X-API-Key");
    setSrcMaxConns(pl.maxConnections ?? 2);
    setSrcRefreshMins(pl.refreshIntervalMinutes ?? 360);
    setTestResult(null);
    setSourceFormError(null);
    setSourceModalOpen(true);
  }

  async function handleTestSource() {
    if (!srcUrl.trim()) {
      setSourceFormError("Enter an M3U / M3U8 playlist URL to test.");
      return;
    }
    setSourceBusy(true);
    setSourceFormError(null);
    setTestResult(null);
    try {
      const res = await api<{ data: LiveTvSourceTestResult }>(
        "/tv/live/sources/test",
        {
          method: "POST",
          body: JSON.stringify({
            sourceUrl: srcUrl.trim(),
            ...(srcEpgUrl.trim() ? { epgUrl: srcEpgUrl.trim() } : {}),
            authType: srcAuthType,
            ...(srcAuthUser.trim() ? { authUsername: srcAuthUser.trim() } : {}),
            ...(srcAuthSecret.trim()
              ? { authSecret: srcAuthSecret.trim() }
              : {}),
            ...(srcAuthType === "header" && srcAuthHeader.trim()
              ? { authHeaderName: srcAuthHeader.trim() }
              : {}),
          }),
        },
      );
      setTestResult(res.data);
    } catch (err) {
      setSourceFormError(
        err instanceof Error ? err.message : "Source test failed",
      );
    } finally {
      setSourceBusy(false);
    }
  }

  async function handleSaveSource() {
    if (!srcName.trim()) {
      setSourceFormError("Source name is required.");
      return;
    }
    if (!editingPlaylistId && !srcUrl.trim()) {
      setSourceFormError("M3U playlist URL is required.");
      return;
    }
    setSourceBusy(true);
    setSourceFormError(null);
    try {
      const payload: Record<string, unknown> = {
        name: srcName.trim(),
        sourceKind: "m3u",
        visibility: srcVisibility,
        maxConnections: srcMaxConns,
        refreshIntervalMinutes: srcRefreshMins,
        authType: srcAuthType,
      };
      if (srcUrl.trim()) payload.sourceUrl = srcUrl.trim();
      if (srcEpgUrl.trim()) payload.epgUrl = srcEpgUrl.trim();
      if (srcAuthUser.trim()) payload.authUsername = srcAuthUser.trim();
      if (srcAuthSecret.trim()) payload.authSecret = srcAuthSecret.trim();
      if (srcAuthType === "header" && srcAuthHeader.trim()) {
        payload.authHeaderName = srcAuthHeader.trim();
      }

      if (editingPlaylistId) {
        await api(`/tv/live/playlists/${editingPlaylistId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        const created = await api<{ data: LiveTvPlaylistPublic }>(
          "/tv/live/playlists",
          {
            method: "POST",
            body: JSON.stringify(payload),
          },
        );
        // Trigger initial sync automatically when possible
        await api(`/tv/live/playlists/${created.data.id}/sync`, {
          method: "POST",
        }).catch(() => undefined);
      }
      setSourceModalOpen(false);
      await loadData();
    } catch (err) {
      setSourceFormError(
        err instanceof Error ? err.message : "Could not save IPTV source",
      );
    } finally {
      setSourceBusy(false);
    }
  }

  async function handleSyncPlaylist(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await api(`/tv/live/playlists/${id}/sync`, { method: "POST" });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sync failed");
      await loadData();
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeletePlaylist(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await api(`/tv/live/playlists/${id}`, { method: "DELETE" });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={styles.pageWrap}>
      <div className={styles.topBar}>
        <div className={styles.titleGroup}>
          <h1 className={styles.pageTitle}>Live TV & Radio</h1>
          <p className={styles.pageSubtitle}>
            IPTV channels, XMLTV electronic program guide, internet radio, and
            source diagnostics.
          </p>
        </div>
        <div className={styles.toolbarRow}>
          <ButtonLink to={channelsPath()} size="sm">
            Feylore Channels
          </ButtonLink>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={openCreateSourceModal}
          >
            Add IPTV Source
          </Button>
        </div>
      </div>

      <div className={styles.subTabs} role="tablist" aria-label="Live TV views">
        {(
          [
            ["guide", "Guide"],
            ["channels", "Channels"],
            ["radio", "Radio"],
            ["sources", `Sources (${playlists.length})`],
          ] as const
        ).map(([tabKey, label]) => (
          <button
            key={tabKey}
            type="button"
            role="tab"
            aria-selected={activeTab === tabKey}
            className={`${styles.subTab} ${
              activeTab === tabKey ? styles.subTabActive : ""
            }`}
            onClick={() => setTab(tabKey)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className={styles.warningBox} role="alert">
          {error}
        </div>
      )}

      {activeTab !== "sources" && (
        <div className={styles.toolbarRow}>
          <div className={styles.searchFieldBox}>
            <SearchField
              value={query}
              onChange={setQuery}
              label="Search channels, groups, or programs"
              clearLabel="Clear search"
            />
          </div>
          <Checkbox
            isSelected={favoritesOnly}
            onChange={(checked) => setFavoritesOnly(checked)}
          >
            Favorites only
          </Checkbox>
        </div>
      )}

      {activeTab !== "sources" && (guide?.groups.length ?? 0) > 0 && (
        <div className={styles.groupPills} aria-label="Channel groups">
          <button
            type="button"
            className={`${styles.pill} ${
              selectedGroup === "" ? styles.pillActive : ""
            }`}
            onClick={() => setSelectedGroup("")}
          >
            All Groups
          </button>
          {guide?.groups.map((grp) => (
            <button
              key={grp}
              type="button"
              className={`${styles.pill} ${
                selectedGroup === grp ? styles.pillActive : ""
              }`}
              onClick={() => setSelectedGroup(grp)}
            >
              {grp}
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : activeTab === "guide" ? (
        filteredChannels.length === 0 ? (
          <div className={styles.panelCard}>
            <strong>No Live TV channels available</strong>
            <p className={styles.pageSubtitle}>
              Add an instance or personal M3U8 playlist source to populate the
              electronic program guide.
            </p>
            <div>
              <Button
                type="button"
                variant="primary"
                size="sm"
                onClick={openCreateSourceModal}
              >
                Add IPTV Source
              </Button>
            </div>
          </div>
        ) : (
          <div className={styles.epgContainer}>
            <div className={styles.epgHeaderBar}>
              <span style={{ fontSize: "0.82rem", fontWeight: 600 }}>
                {new Date(windowBounds.startMs).toLocaleDateString([], {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                })}{" "}
                ·{" "}
                {formatShortTime(new Date(windowBounds.startMs).toISOString())}{" "}
                – {formatShortTime(new Date(windowBounds.endMs).toISOString())}
              </span>
              <div className={styles.toolbarRow}>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setWindowOffsetHours((h) => h - 2)}
                >
                  −2h
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={windowOffsetHours === 0 ? "primary" : "default"}
                  onClick={() => setWindowOffsetHours(0)}
                >
                  Now
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setWindowOffsetHours((h) => h + 2)}
                >
                  +2h
                </Button>
              </div>
            </div>

            <div className={styles.epgTimeScroll}>
              <div className={styles.epgTable}>
                <div className={styles.epgRulerRow}>
                  <div className={styles.epgRulerCorner}>Channel</div>
                  <div className={styles.epgRulerTicks}>
                    {rulerTicks.map((tick, idx) => (
                      <div key={idx} className={styles.epgTick}>
                        {tick}
                      </div>
                    ))}
                  </div>
                </div>

                {filteredChannels.map((ch) => {
                  const spanMs = windowBounds.endMs - windowBounds.startMs;
                  return (
                    <div key={ch.id} className={styles.epgRow}>
                      <Link
                        to={tvLiveChannelPath(ch.id)}
                        className={styles.epgChannelCell}
                      >
                        {ch.logoUrl ? (
                          <img
                            src={ch.logoUrl}
                            alt=""
                            className={styles.channelLogoThumb}
                          />
                        ) : (
                          <span className={styles.channelLogoThumb}>
                            {ch.channelNumber ??
                              ch.name.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                        <div className={styles.epgChannelMeta}>
                          <span className={styles.epgChannelName}>
                            {ch.channelNumber ? `${ch.channelNumber} · ` : ""}
                            {ch.name}
                          </span>
                          <span className={styles.epgChannelSub}>
                            {ch.groupTitle ??
                              (ch.mediaKind === "audio" ? "Radio" : "Live TV")}
                            {ch.playlistVisibility === "personal"
                              ? " · Personal"
                              : ""}
                          </span>
                        </div>
                      </Link>

                      <div className={styles.epgTimelineTrack}>
                        {nowLinePercent !== null && (
                          <div
                            className={styles.epgNowLine}
                            style={{ left: `${nowLinePercent}%` }}
                          />
                        )}
                        {ch.programs.length === 0 ? (
                          <div className={styles.epgMissingSlot}>
                            Live broadcast — No XMLTV schedule data
                          </div>
                        ) : (
                          ch.programs.map((prog) => {
                            const s = Math.max(
                              windowBounds.startMs,
                              Date.parse(prog.startsAt),
                            );
                            const e = Math.min(
                              windowBounds.endMs,
                              Date.parse(prog.endsAt),
                            );
                            const leftPct =
                              ((s - windowBounds.startMs) / spanMs) * 100;
                            const widthPct = Math.max(
                              2,
                              ((e - s) / spanMs) * 100,
                            );
                            const isNow = ch.nowPlaying?.id === prog.id;

                            return (
                              <Link
                                key={prog.id}
                                to={
                                  prog.catchupAvailable
                                    ? `${tvLiveChannelPath(ch.id)}?catchup=${prog.id}`
                                    : tvLiveChannelPath(ch.id)
                                }
                                className={`${styles.epgProgramBlock} ${
                                  isNow ? styles.epgProgramActive : ""
                                }`}
                                style={{
                                  left: `${leftPct}%`,
                                  width: `calc(${widthPct}% - 3px)`,
                                }}
                                title={`${prog.title} (${formatShortTime(prog.startsAt)}–${formatShortTime(prog.endsAt)})${prog.category ? ` · ${prog.category}` : ""}`}
                                aria-label={`${prog.title}, ${formatShortTime(prog.startsAt)} to ${formatShortTime(prog.endsAt)}${prog.category ? `, ${prog.category}` : ""}`}
                              >
                                <span className={styles.epgProgramTitle}>
                                  {prog.catchupAvailable ? "↺ " : ""}
                                  {prog.title}
                                </span>
                                <span className={styles.epgProgramTime}>
                                  {formatShortTime(prog.startsAt)}–
                                  {formatShortTime(prog.endsAt)}
                                  {prog.category ? ` · ${prog.category}` : ""}
                                </span>
                              </Link>
                            );
                          })
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )
      ) : activeTab === "channels" || activeTab === "radio" ? (
        filteredChannels.length === 0 ? (
          <div className={styles.panelCard}>
            <strong>
              {activeTab === "radio"
                ? "No internet radio stations matched"
                : "No live video channels matched"}
            </strong>
            <p className={styles.pageSubtitle}>
              {activeTab === "radio"
                ? 'Add an M3U playlist containing radio streams (radio="true" or MP3/AAC streams) to listen here.'
                : "Adjust your filters or add an M3U8 IPTV source."}
            </p>
          </div>
        ) : (
          <div className={styles.channelGrid}>
            {filteredChannels.map((ch) => (
              <div
                key={ch.id}
                className={`${styles.channelCard} ${styles.channelCardPadded}`}
              >
                <div className={styles.channelCardHeader}>
                  <Link
                    to={tvLiveChannelPath(ch.id)}
                    className={styles.channelIdentity}
                  >
                    {ch.logoUrl ? (
                      <img
                        src={ch.logoUrl}
                        alt=""
                        className={styles.channelLogoThumb}
                      />
                    ) : (
                      <span className={styles.channelLogoThumb}>
                        {ch.channelNumber ?? ch.name.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                    <div className={styles.epgChannelMeta}>
                      <span className={styles.epgChannelName}>
                        {ch.channelNumber ? `${ch.channelNumber}. ` : ""}
                        {ch.name}
                      </span>
                      <span className={styles.epgChannelSub}>
                        {ch.groupTitle ??
                          (ch.mediaKind === "audio" ? "Radio" : "Live")}
                        {ch.playlistVisibility === "personal"
                          ? " · Personal"
                          : ""}
                      </span>
                    </div>
                  </Link>
                  <span className={styles.callsignBadge}>
                    <span className={styles.liveDot} />
                    {ch.mediaKind === "audio" ? "RADIO" : "LIVE"}
                  </span>
                </div>

                <div className={styles.nowBox}>
                  <span className={styles.nowLabel}>Now Playing</span>
                  <span className={styles.nowTitle}>
                    {ch.nowPlaying?.title ?? "Live Stream"}
                  </span>
                  {ch.whatsNext && (
                    <span className={styles.nowNext}>
                      Next ({formatShortTime(ch.whatsNext.startsAt)}):{" "}
                      {ch.whatsNext.title}
                    </span>
                  )}
                </div>

                <div className={styles.cardActions}>
                  <div className={styles.toolbarRow}>
                    {ch.mediaKind === "audio" ? (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={busyId === ch.id}
                        onClick={() =>
                          void playRadioOrCatchup(
                            `/tv/live/channels/${ch.id}/playback`,
                            ch.id,
                          )
                        }
                      >
                        Listen Live
                      </Button>
                    ) : (
                      <ButtonLink
                        to={tvLiveChannelPath(ch.id)}
                        variant="primary"
                        size="sm"
                      >
                        Watch Live
                      </ButtonLink>
                    )}
                    <ButtonLink to={tvLiveChannelPath(ch.id)} size="sm">
                      Schedule
                    </ButtonLink>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyId === ch.id}
                    onClick={() => void toggleFavorite(ch)}
                  >
                    {ch.favorite ? "★ Favorited" : "☆ Favorite"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        <div className={styles.channelGrid}>
          {playlists.length === 0 ? (
            <div className={styles.panelCard}>
              <strong>No IPTV sources configured</strong>
              <p className={styles.pageSubtitle}>
                Configure instance-wide or personal M3U/M3U8 playlists and XMLTV
                guides. Credentials are encrypted at rest and never exposed to
                other users.
              </p>
              <div>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={openCreateSourceModal}
                >
                  Add IPTV Source
                </Button>
              </div>
            </div>
          ) : (
            playlists.map((pl) => (
              <div
                key={pl.id}
                className={`${styles.channelCard} ${styles.channelCardPadded}`}
              >
                <div className={styles.channelCardHeader}>
                  <div className={styles.epgChannelMeta}>
                    <span className={styles.epgChannelName}>{pl.name}</span>
                    <span className={styles.epgChannelSub}>
                      {pl.visibility === "personal"
                        ? "Personal Source (Isolated)"
                        : "Instance Source"}
                      {" · "}
                      {pl.channelCount ?? 0} channels
                    </span>
                  </div>
                  <span className={styles.callsignBadge}>
                    {(pl.consecutiveFailures ?? 0) > 0 ? "DEGRADED" : "HEALTHY"}
                  </span>
                </div>

                <div className={styles.nowBox}>
                  <span className={styles.nowNext}>
                    Playlist Sync:{" "}
                    {(pl.consecutiveFailures ?? 0) > 0
                      ? "Sync Error (retrying)"
                      : pl.lastSyncedAt
                        ? "Synced"
                        : "Pending"}
                    {" · "}Max Streams: {pl.maxConnections ?? 2}
                  </span>
                  <span className={styles.nowNext}>
                    Last Updated:{" "}
                    {pl.lastSyncedAt
                      ? new Date(pl.lastSyncedAt).toLocaleString()
                      : "Never"}
                  </span>
                  {(pl.epgUrl || pl.autoDiscoveredEpgUrl) && (
                    <span className={styles.nowNext}>
                      Program Guide:{" "}
                      {pl.epgUrl
                        ? "Configured"
                        : "Auto-discovered from playlist"}
                    </span>
                  )}
                  <span className={styles.nowNext}>
                    Individual stream availability is checked when tuning in.
                  </span>
                  {pl.lastError && (
                    <span
                      style={{
                        fontSize: "0.75rem",
                        color: "#ef4444",
                        marginTop: 4,
                      }}
                    >
                      Sync issue: {pl.lastError}
                    </span>
                  )}
                </div>

                <div className={styles.cardActions}>
                  <div className={styles.toolbarRow}>
                    {pl.sourceKind === "m3u" && (
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={busyId === pl.id || pl.syncInProgress}
                        onClick={() => void handleSyncPlaylist(pl.id)}
                      >
                        {pl.syncInProgress ? "Syncing…" : "Sync Now"}
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => openEditSourceModal(pl)}
                    >
                      Edit
                    </Button>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busyId === pl.id}
                    onClick={() => void handleDeletePlaylist(pl.id)}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      <Dialog open={sourceModalOpen} onOpenChange={setSourceModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingPlaylistId ? "Edit IPTV Source" : "Add IPTV Source"}
            </DialogTitle>
            <DialogDescription>
              Connect an M3U/M3U8 playlist and optional XMLTV program guide.
              Streams and nested HLS resources are proxied through Feylore’s
              SSRF-validated boundary.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "var(--space-3)",
              }}
            >
              {sourceFormError && (
                <div className={styles.warningBox} role="alert">
                  {sourceFormError}
                </div>
              )}
              <div className={styles.formGrid}>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="iptv-src-name">
                    Source Name
                  </label>
                  <Input
                    id="iptv-src-name"
                    value={srcName}
                    onChange={(e) => setSrcName(e.target.value)}
                    placeholder="e.g. Home Antenna / Public IPTV"
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="iptv-src-vis">
                    Ownership Scope
                  </label>
                  <Select
                    id="iptv-src-vis"
                    value={srcVisibility}
                    disabled={Boolean(editingPlaylistId)}
                    onChange={(e) =>
                      setSrcVisibility(e.target.value as LiveTvVisibility)
                    }
                  >
                    <option value="instance">Instance-wide (Shared)</option>
                    <option value="personal">Personal (Only You)</option>
                  </Select>
                </div>
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="iptv-src-url">
                  M3U / M3U8 Playlist URL{" "}
                  {editingPlaylistId ? "(leave blank to keep current)" : ""}
                </label>
                <Input
                  id="iptv-src-url"
                  value={srcUrl}
                  onChange={(e) => setSrcUrl(e.target.value)}
                  placeholder="https://provider.example/playlist.m3u8"
                />
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="iptv-epg-url">
                  XMLTV Guide URL (Optional — auto-discovered if in #EXTM3U)
                </label>
                <Input
                  id="iptv-epg-url"
                  value={srcEpgUrl}
                  onChange={(e) => setSrcEpgUrl(e.target.value)}
                  placeholder="https://provider.example/xmltv.xml"
                />
              </div>

              <div className={styles.formGrid}>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="iptv-auth-type">
                    Authentication
                  </label>
                  <Select
                    id="iptv-auth-type"
                    value={srcAuthType}
                    onChange={(e) =>
                      setSrcAuthType(e.target.value as LiveTvAuthType)
                    }
                  >
                    <option value="none">None</option>
                    <option value="basic">HTTP Basic</option>
                    <option value="bearer">Bearer Token</option>
                    <option value="header">Custom Header</option>
                  </Select>
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="iptv-max-conns">
                    Max Concurrent Streams
                  </label>
                  <Input
                    id="iptv-max-conns"
                    type="number"
                    min={1}
                    max={32}
                    value={String(srcMaxConns)}
                    onChange={(e) =>
                      setSrcMaxConns(
                        Math.max(1, Number.parseInt(e.target.value, 10) || 1),
                      )
                    }
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="iptv-refresh">
                    Refresh Interval (min)
                  </label>
                  <Input
                    id="iptv-refresh"
                    type="number"
                    min={15}
                    max={10080}
                    value={String(srcRefreshMins)}
                    onChange={(e) =>
                      setSrcRefreshMins(
                        Math.max(
                          15,
                          Number.parseInt(e.target.value, 10) || 360,
                        ),
                      )
                    }
                  />
                </div>
              </div>

              {srcAuthType !== "none" && (
                <div className={styles.formGrid}>
                  {srcAuthType === "basic" && (
                    <div className={styles.fieldGroup}>
                      <label className={styles.fieldLabel} htmlFor="iptv-user">
                        Username
                      </label>
                      <Input
                        id="iptv-user"
                        value={srcAuthUser}
                        onChange={(e) => setSrcAuthUser(e.target.value)}
                      />
                    </div>
                  )}
                  {srcAuthType === "header" && (
                    <div className={styles.fieldGroup}>
                      <label
                        className={styles.fieldLabel}
                        htmlFor="iptv-header"
                      >
                        Header Name
                      </label>
                      <Input
                        id="iptv-header"
                        value={srcAuthHeader}
                        onChange={(e) => setSrcAuthHeader(e.target.value)}
                      />
                    </div>
                  )}
                  <div className={styles.fieldGroup}>
                    <label className={styles.fieldLabel} htmlFor="iptv-secret">
                      {srcAuthType === "basic" ? "Password" : "Token / Secret"}
                    </label>
                    <Input
                      id="iptv-secret"
                      type="password"
                      value={srcAuthSecret}
                      onChange={(e) => setSrcAuthSecret(e.target.value)}
                      placeholder={
                        editingPlaylistId ? "Leave blank to keep existing" : ""
                      }
                    />
                  </div>
                </div>
              )}

              {testResult && (
                <div
                  style={{
                    padding: "var(--space-2) var(--space-3)",
                    borderRadius: "var(--radius-sm)",
                    border: "1px solid rgba(16, 185, 129, 0.4)",
                    background: "rgba(16, 185, 129, 0.1)",
                    fontSize: "0.82rem",
                  }}
                >
                  <strong>Connection verified:</strong>{" "}
                  {testResult.channelCount} channels ({testResult.videoCount}{" "}
                  video, {testResult.radioCount} radio) across{" "}
                  {testResult.groups.length} groups.
                  {testResult.epgProgramCount > 0 &&
                    ` Matched ${testResult.epgProgramCount} XMLTV programs across ${testResult.matchedEpgChannels} channels.`}
                </div>
              )}
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              disabled={sourceBusy}
              onClick={() => void handleTestSource()}
            >
              Test Connection
            </Button>
            <Button
              type="button"
              disabled={sourceBusy}
              onClick={() => setSourceModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={sourceBusy}
              onClick={() => void handleSaveSource()}
            >
              {sourceBusy ? "Saving…" : "Save Source"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
