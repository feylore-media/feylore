import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type {
  FeyloreAccentPreset,
  FeyloreBlockKind,
  FeyloreBlockSourceKind,
  FeyloreChannelKind,
  FeyloreChannelManualItemInput,
  FeyloreChannelStudioDetail,
  FeyloreChannelTuneInResponse,
  FeyloreChannelVisibility,
  FeyloreChannelWorkType,
  FeyloreLayoutPreset,
  FeylorePlaybackOrder,
  UpsertChannelBlockInput,
} from "@shared/live-tv-channels";
import { NavBackLink } from "../../../components/icons/NavLinks";
import {
  Button,
  ButtonLink,
  Checkbox,
  Input,
  Select,
  Switch,
  TextArea,
} from "../../../components/primitives";
import { ErrorState, LoadingState } from "../../../components/states";
import { channelDetailPath, channelsPath } from "../../../routes/paths";
import { api } from "../../api";
import styles from "../../../components/channels/channels.module.css";

interface StudioPickerSources {
  shelves: Array<{ id: string; name: string }>;
  orders: Array<{ id: string; name: string }>;
  playlists: Array<{ id: string; name: string }>;
  clubs: Array<{ id: string; name: string }>;
  shows: Array<{ id: string; title: string }>;
  albums: Array<{ id: string; title: string }>;
  movies: Array<{ id: string; title: string; runtimeSeconds: number | null }>;
  episodes: Array<{ id: string; label: string; runtimeSeconds: number | null }>;
  tracks: Array<{ id: string; label: string; durationSeconds: number | null }>;
  liveChannels: Array<{ id: string; name: string; mediaKind: string }>;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function ChannelStudioPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();

  const [studio, setStudio] = useState<FeyloreChannelStudioDetail | null>(null);
  const [sources, setSources] = useState<StudioPickerSources | null>(null);
  const [schedulePreview, setSchedulePreview] =
    useState<FeyloreChannelTuneInResponse | null>(null);
  const [expandedBlocks, setExpandedBlocks] = useState<Record<number, boolean>>(
    {},
  );
  const [pickerFilterByBlock, setPickerFilterByBlock] = useState<
    Record<number, string>
  >({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const activeTab: "programming" | "branding" | "announcements" | "moderation" =
    rawTab === "branding" ||
    rawTab === "announcements" ||
    rawTab === "moderation"
      ? rawTab
      : "programming";
  const setActiveTab = (
    tab: "programming" | "branding" | "announcements" | "moderation",
  ) => {
    const next = new URLSearchParams(searchParams);
    if (tab === "programming") next.delete("tab");
    else next.set("tab", tab);
    setSearchParams(next, { replace: true });
  };

  // Identity & Branding form state
  const [name, setName] = useState("");
  const [callsign, setCallsign] = useState("");
  const [channelNumber, setChannelNumber] = useState("");
  const [description, setDescription] = useState("");
  const [channelKind, setChannelKind] = useState<FeyloreChannelKind>("video");
  const [visibility, setVisibility] =
    useState<FeyloreChannelVisibility>("private");
  const [clubId, setClubId] = useState("");
  const [timezone, setTimezone] = useState("UTC");
  const [enabled, setEnabled] = useState(true);

  const [avatarUrl, setAvatarUrl] = useState("");
  const [bannerUrl, setBannerUrl] = useState("");
  const [backgroundPreset, setBackgroundPreset] = useState<
    "default" | "slate" | "midnight" | "warm" | "studio"
  >("default");
  const [accentPreset, setAccentPreset] =
    useState<FeyloreAccentPreset>("default");
  const [layoutPreset, setLayoutPreset] =
    useState<FeyloreLayoutPreset>("standard");
  const [watermarkEnabled, setWatermarkEnabled] = useState(false);
  const [watermarkText, setWatermarkText] = useState("");
  const [showWhatsNext, setShowWhatsNext] = useState(true);
  const [tickerEnabled, setTickerEnabled] = useState(false);
  const [tickerText, setTickerText] = useState("");
  const [offlineTitle, setOfflineTitle] = useState("");
  const [offlineSubtitle, setOfflineSubtitle] = useState("");
  const [intermissionTitle, setIntermissionTitle] = useState("");
  const [intermissionSubtitle, setIntermissionSubtitle] = useState("");

  // Chat settings state
  const [chatEnabled, setChatEnabled] = useState(true);
  const [followersOnly, setFollowersOnly] = useState(false);
  const [slowModeSeconds, setSlowModeSeconds] = useState(0);
  const [historyRetentionCount, setHistoryRetentionCount] = useState(100);

  // Blocks state
  const [blocks, setBlocks] = useState<UpsertChannelBlockInput[]>([]);
  const [immediateEffective, setImmediateEffective] = useState(false);
  const [pickerTypeByBlock, setPickerTypeByBlock] = useState<
    Record<number, FeyloreChannelWorkType>
  >({});
  const [pickerIdByBlock, setPickerIdByBlock] = useState<
    Record<number, string>
  >({});

  // Live Override state
  const [overrideType, setOverrideType] =
    useState<FeyloreChannelWorkType>("movie");
  const [overrideWorkId, setOverrideWorkId] = useState("");
  const [overrideMinutes, setOverrideMinutes] = useState(60);

  // Announcement draft
  const [annKind, setAnnKind] = useState<
    "pinned" | "scheduled" | "repeating" | "ticker"
  >("pinned");
  const [annMessage, setAnnMessage] = useState("");
  const [annRepeatMins, setAnnRepeatMins] = useState(30);

  const hydrateFromDetail = useCallback((d: FeyloreChannelStudioDetail) => {
    setStudio(d);
    setName(d.name);
    setCallsign(d.callsign ?? "");
    setChannelNumber(d.channelNumber ? String(d.channelNumber) : "");
    setDescription(d.description ?? "");
    setChannelKind(d.channelKind);
    setVisibility(d.visibility);
    setClubId(d.clubId ?? "");
    setTimezone(d.timezone);
    setEnabled(d.enabled);

    setAvatarUrl(d.branding.avatarUrl ?? "");
    setBannerUrl(d.branding.bannerUrl ?? "");
    setBackgroundPreset(d.branding.backgroundPreset ?? "default");
    setAccentPreset(d.branding.accentPreset ?? "default");
    setLayoutPreset(d.branding.layoutPreset ?? "standard");
    setWatermarkEnabled(d.branding.watermarkEnabled ?? false);
    setWatermarkText(d.branding.watermarkText ?? "");
    setShowWhatsNext(d.branding.showWhatsNext ?? true);
    setTickerEnabled(d.branding.tickerEnabled ?? false);
    setTickerText(d.branding.tickerText ?? "");
    setOfflineTitle(d.branding.offlineTitle ?? "");
    setOfflineSubtitle(d.branding.offlineSubtitle ?? "");
    setIntermissionTitle(d.branding.intermissionTitle ?? "");
    setIntermissionSubtitle(d.branding.intermissionSubtitle ?? "");

    setChatEnabled(d.chatSettings.enabled ?? true);
    setFollowersOnly(d.chatSettings.followersOnly ?? false);
    setSlowModeSeconds(d.chatSettings.slowModeSeconds ?? 0);
    setHistoryRetentionCount(d.chatSettings.historyRetentionCount ?? 100);

    setBlocks(
      d.blocks.map((b) => ({
        id: b.id,
        name: b.name,
        blockKind: b.blockKind,
        playbackOrder: b.playbackOrder,
        repeatAvoidanceWindow: b.repeatAvoidanceWindow,
        sourceKind: b.sourceKind,
        sourceId: b.sourceId,
        manualItems: b.manualItems,
        scheduleRule: b.scheduleRule,
        weight: b.weight,
        isIntermission: b.isIntermission,
      })),
    );
  }, []);

  const loadStudio = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    try {
      const [detailRes, srcRes, tuneRes] = await Promise.all([
        api<{ data: FeyloreChannelStudioDetail }>(`/channels/${slug}/studio`),
        api<{ data: StudioPickerSources }>("/channels/studio/sources"),
        api<{ data: FeyloreChannelTuneInResponse }>(
          `/channels/${slug}/tune-in`,
        ).catch(() => ({ data: null })),
      ]);
      hydrateFromDetail(detailRes.data);
      setSources(srcRes.data);
      setSchedulePreview(tuneRes.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Studio");
    } finally {
      setLoading(false);
    }
  }, [hydrateFromDetail, slug]);

  useEffect(() => {
    void loadStudio();
  }, [loadStudio]);

  function addBlock() {
    setBlocks((prev) => {
      const nextIdx = prev.length;
      setExpandedBlocks((exp) => ({ ...exp, [nextIdx]: true }));
      return [
        ...prev,
        {
          name: `Program Block ${prev.length + 1}`,
          blockKind: "rotation",
          playbackOrder: "sequential",
          repeatAvoidanceWindow: 2,
          sourceKind: "manual_items",
          sourceId: null,
          manualItems: [],
          scheduleRule: {},
          weight: 1,
          isIntermission: false,
        },
      ];
    });
  }

  function updateBlock(idx: number, patch: Partial<UpsertChannelBlockInput>) {
    setBlocks((prev) =>
      prev.map((b, i) => (i === idx ? { ...b, ...patch } : b)),
    );
  }

  function moveBlock(idx: number, delta: -1 | 1) {
    setBlocks((prev) => {
      const target = idx + delta;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const tmp = copy[idx]!;
      copy[idx] = copy[target]!;
      copy[target] = tmp;
      return copy;
    });
  }

  function removeBlock(idx: number) {
    setBlocks((prev) => prev.filter((_, i) => i !== idx));
  }

  function addManualItemToBlock(idx: number) {
    const wType = pickerTypeByBlock[idx] ?? "movie";
    const wId = pickerIdByBlock[idx] ?? "";
    if (!wId) return;
    const item: FeyloreChannelManualItemInput = {
      workType: wType,
      workId: wId,
      weight: 1,
      ...(wType === "live_tv_channel" ? { maxDurationSeconds: 3600 } : {}),
    };
    setBlocks((prev) =>
      prev.map((b, i) =>
        i === idx ? { ...b, manualItems: [...b.manualItems, item] } : b,
      ),
    );
  }

  function resolveManualItemLabel(item: FeyloreChannelManualItemInput): string {
    if (!sources) return `${item.workType}:${item.workId}`;
    if (item.workType === "movie") {
      const m = sources.movies.find((x) => x.id === item.workId);
      return m ? `Movie · ${m.title}` : `Movie · ${item.workId}`;
    }
    if (item.workType === "tv_episode") {
      const ep = sources.episodes.find((x) => x.id === item.workId);
      return ep ? `TV · ${ep.label}` : `Episode · ${item.workId}`;
    }
    if (item.workType === "track") {
      const tr = sources.tracks.find((x) => x.id === item.workId);
      return tr ? `Track · ${tr.label}` : `Track · ${item.workId}`;
    }
    if (item.workType === "live_tv_channel") {
      const lc = sources.liveChannels.find((x) => x.id === item.workId);
      return lc
        ? `Live Relay · ${lc.name} (${Math.round((item.maxDurationSeconds ?? 3600) / 60)}m cap)`
        : `Live Relay · ${item.workId}`;
    }
    return `${item.workType} · ${item.workId}`;
  }

  async function handleSaveBlocks() {
    if (!studio) return;
    setSaving(true);
    setError(null);
    setStatusNotice(null);
    try {
      const res = await api<{ data: FeyloreChannelStudioDetail }>(
        `/channels/${studio.slug}/blocks`,
        {
          method: "PUT",
          body: JSON.stringify({
            blocks,
            immediateEffective,
          }),
        },
      );
      hydrateFromDetail(res.data);
      const tuneRes = await api<{ data: FeyloreChannelTuneInResponse }>(
        `/channels/${studio.slug}/tune-in`,
      ).catch(() => ({ data: null }));
      setSchedulePreview(tuneRes.data);
      setStatusNotice(
        immediateEffective
          ? "Schedule updated and applied immediately."
          : "Schedule saved — takes effect cleanly after the current program finishes.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not save programming",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveBrandingAndSettings() {
    if (!studio) return;
    setSaving(true);
    setError(null);
    setStatusNotice(null);
    try {
      const parsedNum = channelNumber.trim()
        ? Number.parseInt(channelNumber.trim(), 10)
        : null;
      const res = await api<{ data: FeyloreChannelStudioDetail }>(
        `/channels/${studio.slug}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: name.trim(),
            callsign: callsign.trim(),
            channelNumber:
              parsedNum && Number.isFinite(parsedNum) ? parsedNum : null,
            description: description.trim(),
            channelKind,
            visibility,
            clubId: visibility === "club" && clubId ? clubId : null,
            timezone: timezone.trim() || "UTC",
            enabled,
            branding: {
              avatarUrl: avatarUrl.trim() || null,
              bannerUrl: bannerUrl.trim() || null,
              backgroundPreset,
              accentPreset,
              layoutPreset,
              watermarkEnabled,
              watermarkText: watermarkText.trim() || null,
              showWhatsNext,
              tickerEnabled,
              tickerText: tickerText.trim() || null,
              offlineTitle: offlineTitle.trim() || null,
              offlineSubtitle: offlineSubtitle.trim() || null,
              intermissionTitle: intermissionTitle.trim() || null,
              intermissionSubtitle: intermissionSubtitle.trim() || null,
            },
            chatSettings: {
              enabled: chatEnabled,
              followersOnly,
              slowModeSeconds,
              historyRetentionCount,
            },
          }),
        },
      );
      hydrateFromDetail(res.data);
      setStatusNotice("Channel settings and branding saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings");
    } finally {
      setSaving(false);
    }
  }

  async function handleTriggerOverride() {
    if (!studio || !overrideWorkId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api<{ data: FeyloreChannelStudioDetail }>(
        `/channels/${studio.slug}/override`,
        {
          method: "PUT",
          body: JSON.stringify({
            workType: overrideType,
            workId: overrideWorkId,
            durationMinutes: overrideMinutes,
          }),
        },
      );
      hydrateFromDetail(res.data);
      setStatusNotice("Live manual override activated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Override failed");
    } finally {
      setSaving(false);
    }
  }

  async function handleClearOverride() {
    if (!studio) return;
    setSaving(true);
    try {
      const res = await api<{ data: FeyloreChannelStudioDetail }>(
        `/channels/${studio.slug}/override`,
        { method: "DELETE" },
      );
      hydrateFromDetail(res.data);
      setStatusNotice("Manual override cleared; regular schedule restored.");
    } finally {
      setSaving(false);
    }
  }

  async function handleCreateAnnouncement() {
    if (!studio || !annMessage.trim()) return;
    setSaving(true);
    try {
      await api(`/channels/${studio.slug}/announcements`, {
        method: "POST",
        body: JSON.stringify({
          kind: annKind,
          message: annMessage.trim(),
          ...(annKind === "repeating"
            ? { repeatIntervalMinutes: annRepeatMins }
            : {}),
        }),
      });
      setAnnMessage("");
      await loadStudio();
      setStatusNotice("Announcement published to channel.");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not post announcement",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAnnouncement(id: string) {
    if (!studio) return;
    await api(`/channels/${studio.slug}/announcements/${id}`, {
      method: "DELETE",
    });
    await loadStudio();
  }

  async function handleDeleteChannel() {
    if (!studio) return;
    setSaving(true);
    try {
      await api(`/channels/${studio.slug}`, { method: "DELETE" });
      navigate(channelsPath());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete channel");
      setSaving(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error && !studio) {
    return <ErrorState message={error} />;
  }
  if (!studio) return <ErrorState message="Channel Studio unavailable" />;

  return (
    <div className={styles.pageWrap}>
      <div className={styles.topBar}>
        <div className={styles.titleGroup}>
          <NavBackLink to={channelDetailPath(studio.slug)}>
            {studio.name}
          </NavBackLink>
          <h1 className={styles.pageTitle}>Channel Studio · {studio.name}</h1>
          <p className={styles.pageSubtitle}>
            Schedule v{studio.currentRevision} · Timezone {studio.timezone} ·{" "}
            {studio.channelKind === "audio"
              ? "Radio"
              : studio.channelKind === "mixed"
                ? "Mixed"
                : "Video"}
          </p>
        </div>
        <div className={styles.toolbarRow}>
          <ButtonLink
            to={channelDetailPath(studio.slug)}
            variant="primary"
            size="sm"
          >
            Open Live Channel
          </ButtonLink>
        </div>
      </div>

      <div
        className={styles.subTabs}
        role="tablist"
        aria-label="Studio sections"
      >
        {(
          [
            ["programming", "Programming & Schedule"],
            ["branding", "Identity & Appearance"],
            ["announcements", `Announcements (${studio.announcements.length})`],
            ["moderation", "Chat & Moderation"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            className={`${styles.subTab} ${
              activeTab === key ? styles.subTabActive : ""
            }`}
            onClick={() => setActiveTab(key)}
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

      {statusNotice && (
        <div
          style={{
            padding: "var(--space-2) var(--space-3)",
            borderRadius: "var(--radius-sm)",
            border: "1px solid rgba(16, 185, 129, 0.45)",
            background: "rgba(16, 185, 129, 0.1)",
            fontSize: "0.82rem",
          }}
          role="status"
        >
          {statusNotice}
        </div>
      )}

      {activeTab === "programming" && (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-3)",
          }}
        >
          {(studio.accessibilityWarnings.length > 0 ||
            studio.scheduleConflicts.length > 0) && (
            <div className={styles.warningBox}>
              {studio.scheduleConflicts.map((c, i) => (
                <div key={`conf-${i}`}>
                  <strong>Schedule Overlap:</strong> {c}
                </div>
              ))}
              {studio.accessibilityWarnings.map((w, i) => (
                <div key={`acc-${i}`}>{w}</div>
              ))}
            </div>
          )}

          <div className={styles.panelCard}>
            <div className={styles.topBar}>
              <div>
                <strong>Programming Blocks</strong>
                <p className={styles.pageSubtitle}>
                  Combine 24/7 continuous rotations with fixed prime-time
                  premieres, recurring weekly slots, time-of-day blocks, and
                  filler.
                </p>
              </div>
              <Button type="button" size="sm" onClick={addBlock}>
                + Add Block
              </Button>
            </div>

            {blocks.length === 0 ? (
              <p className={styles.pageSubtitle}>
                No blocks configured yet. Click “+ Add Block” to program this
                channel from a Shelf, Order, Playlist, Show, Album, or manual
                media picks.
              </p>
            ) : (
              blocks.map((block, idx) => {
                const isExpanded = Boolean(expandedBlocks[idx]);
                const pickType = pickerTypeByBlock[idx] ?? "movie";
                const filterTerm = (pickerFilterByBlock[idx] ?? "")
                  .trim()
                  .toLowerCase();
                const rawOptions =
                  pickType === "movie"
                    ? (sources?.movies ?? []).map((m) => ({
                        id: m.id,
                        label: m.title,
                      }))
                    : pickType === "tv_episode"
                      ? (sources?.episodes ?? []).map((e) => ({
                          id: e.id,
                          label: e.label,
                        }))
                      : pickType === "track"
                        ? (sources?.tracks ?? []).map((t) => ({
                            id: t.id,
                            label: t.label,
                          }))
                        : (sources?.liveChannels ?? []).map((l) => ({
                            id: l.id,
                            label: `${l.name} (${l.mediaKind})`,
                          }));
                const candidateOptions = filterTerm
                  ? rawOptions.filter((o) =>
                      o.label.toLowerCase().includes(filterTerm),
                    )
                  : rawOptions;

                const kindSummary =
                  block.blockKind === "rotation"
                    ? "24/7 Rotation"
                    : block.blockKind === "recurring_slot"
                      ? "Weekly Slot"
                      : block.blockKind === "time_of_day"
                        ? "Time-of-Day"
                        : block.blockKind === "fixed_event"
                          ? "Fixed Event"
                          : "Filler";
                const sourceSummary =
                  block.sourceKind === "manual_items"
                    ? `${block.manualItems.length} item(s)`
                    : `${block.sourceKind} source`;

                return (
                  <div key={block.id ?? idx} className={styles.blockCard}>
                    <div className={styles.blockSummaryHeader}>
                      <div className={styles.blockSummaryMeta}>
                        <strong>
                          #{idx + 1} · {block.name}
                        </strong>
                        <span className={styles.epgChannelSub}>
                          {kindSummary} ·{" "}
                          {block.playbackOrder === "seeded_shuffle"
                            ? "Shuffled"
                            : block.playbackOrder === "weighted"
                              ? "Weighted"
                              : "Sequential"}{" "}
                          · {sourceSummary}
                        </span>
                      </div>
                      <div className={styles.toolbarRow}>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() =>
                            setExpandedBlocks((prev) => ({
                              ...prev,
                              [idx]: !isExpanded,
                            }))
                          }
                        >
                          {isExpanded ? "Collapse" : "Edit Block"}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={idx === 0}
                          onClick={() => moveBlock(idx, -1)}
                        >
                          ↑
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={idx === blocks.length - 1}
                          onClick={() => moveBlock(idx, 1)}
                        >
                          ↓
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => removeBlock(idx)}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>

                    {isExpanded && (
                      <>
                        <div className={styles.formGrid}>
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Block Name
                            </label>
                            <Input
                              aria-label={`Block ${idx + 1} name`}
                              value={block.name}
                              onChange={(e) =>
                                updateBlock(idx, { name: e.target.value })
                              }
                            />
                          </div>

                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Block Kind
                            </label>
                            <Select
                              aria-label={`Block ${idx + 1} kind`}
                              value={block.blockKind}
                              onChange={(e) =>
                                updateBlock(idx, {
                                  blockKind: e.target.value as FeyloreBlockKind,
                                })
                              }
                            >
                              <option value="rotation">
                                24/7 Base Rotation
                              </option>
                              <option value="recurring_slot">
                                Recurring Weekly Slot
                              </option>
                              <option value="time_of_day">
                                Time-of-Day Window
                              </option>
                              <option value="fixed_event">
                                Fixed Date/Time Event
                              </option>
                              <option value="filler">
                                Short Filler / Intermission
                              </option>
                            </Select>
                          </div>

                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Playback Order
                            </label>
                            <Select
                              aria-label={`Block ${idx + 1} order`}
                              value={block.playbackOrder}
                              onChange={(e) =>
                                updateBlock(idx, {
                                  playbackOrder: e.target
                                    .value as FeylorePlaybackOrder,
                                })
                              }
                            >
                              <option value="sequential">Sequential</option>
                              <option value="seeded_shuffle">
                                Deterministic Seeded Shuffle
                              </option>
                              <option value="weighted">
                                Weighted Rotation
                              </option>
                            </Select>
                          </div>

                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Content Source
                            </label>
                            <Select
                              aria-label={`Block ${idx + 1} source`}
                              value={block.sourceKind}
                              onChange={(e) =>
                                updateBlock(idx, {
                                  sourceKind: e.target
                                    .value as FeyloreBlockSourceKind,
                                  sourceId: null,
                                })
                              }
                            >
                              <option value="manual_items">
                                Manual Media Lineup
                              </option>
                              <option value="shelf">Dynamic Shelf</option>
                              <option value="order">Media Order</option>
                              <option value="playlist">Music Playlist</option>
                              <option value="show">
                                TV Show (All Episodes)
                              </option>
                              <option value="album">Music Album</option>
                            </Select>
                          </div>
                        </div>

                        {block.sourceKind !== "manual_items" ? (
                          <div className={styles.fieldGroup}>
                            <label className={styles.fieldLabel}>
                              Select {block.sourceKind.toUpperCase()}
                            </label>
                            <Select
                              aria-label={`Block ${idx + 1} source target`}
                              value={block.sourceId ?? ""}
                              onChange={(e) =>
                                updateBlock(idx, {
                                  sourceId: e.target.value || null,
                                })
                              }
                            >
                              <option value="">Choose a source…</option>
                              {block.sourceKind === "shelf" &&
                                sources?.shelves.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name}
                                  </option>
                                ))}
                              {block.sourceKind === "order" &&
                                sources?.orders.map((o) => (
                                  <option key={o.id} value={o.id}>
                                    {o.name}
                                  </option>
                                ))}
                              {block.sourceKind === "playlist" &&
                                sources?.playlists.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}
                                  </option>
                                ))}
                              {block.sourceKind === "show" &&
                                sources?.shows.map((sh) => (
                                  <option key={sh.id} value={sh.id}>
                                    {sh.title}
                                  </option>
                                ))}
                              {block.sourceKind === "album" &&
                                sources?.albums.map((al) => (
                                  <option key={al.id} value={al.id}>
                                    {al.title}
                                  </option>
                                ))}
                            </Select>
                          </div>
                        ) : (
                          <div
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              gap: "var(--space-2)",
                            }}
                          >
                            <div className={styles.toolbarRow}>
                              <Input
                                aria-label={`Filter media for block ${idx + 1}`}
                                placeholder="Filter library items…"
                                value={pickerFilterByBlock[idx] ?? ""}
                                onChange={(e) =>
                                  setPickerFilterByBlock((p) => ({
                                    ...p,
                                    [idx]: e.target.value,
                                  }))
                                }
                                style={{ width: 170 }}
                              />
                              <Select
                                aria-label="Item type"
                                value={pickType}
                                onChange={(e) => {
                                  const nextType = e.target
                                    .value as FeyloreChannelWorkType;
                                  setPickerTypeByBlock((p) => ({
                                    ...p,
                                    [idx]: nextType,
                                  }));
                                  setPickerIdByBlock((p) => ({
                                    ...p,
                                    [idx]: "",
                                  }));
                                }}
                                style={{ width: "auto" }}
                              >
                                <option value="movie">Movie</option>
                                <option value="tv_episode">TV Episode</option>
                                <option value="track">Music Track</option>
                                <option value="live_tv_channel">
                                  Live TV Relay
                                </option>
                              </Select>

                              <Select
                                aria-label="Select media item"
                                value={pickerIdByBlock[idx] ?? ""}
                                onChange={(e) =>
                                  setPickerIdByBlock((p) => ({
                                    ...p,
                                    [idx]: e.target.value,
                                  }))
                                }
                                style={{ flex: 1, minWidth: 180 }}
                              >
                                <option value="">Choose media item…</option>
                                {candidateOptions.map((opt) => (
                                  <option key={opt.id} value={opt.id}>
                                    {opt.label}
                                  </option>
                                ))}
                              </Select>

                              <Button
                                type="button"
                                size="sm"
                                onClick={() => addManualItemToBlock(idx)}
                              >
                                Add Item
                              </Button>
                            </div>

                            {block.manualItems.length > 0 && (
                              <div
                                style={{
                                  display: "flex",
                                  flexDirection: "column",
                                  gap: 4,
                                }}
                              >
                                {block.manualItems.map((it, itemIdx) => (
                                  <div
                                    key={`${it.workType}-${it.workId}-${itemIdx}`}
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      justifyContent: "space-between",
                                      gap: "var(--space-2)",
                                      fontSize: "0.8rem",
                                      padding: "4px 8px",
                                      borderRadius: "var(--radius-sm)",
                                      background: "var(--color-surface)",
                                    }}
                                  >
                                    <span>{resolveManualItemLabel(it)}</span>
                                    <Button
                                      type="button"
                                      size="sm"
                                      onClick={() =>
                                        updateBlock(idx, {
                                          manualItems: block.manualItems.filter(
                                            (_, k) => k !== itemIdx,
                                          ),
                                        })
                                      }
                                    >
                                      ✕
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {(block.blockKind === "recurring_slot" ||
                          block.blockKind === "time_of_day") && (
                          <div className={styles.formGrid}>
                            <div className={styles.fieldGroup}>
                              <label className={styles.fieldLabel}>
                                Start Time (HH:MM in {timezone})
                              </label>
                              <Input
                                placeholder="20:00"
                                value={block.scheduleRule.startTimeLocal ?? ""}
                                onChange={(e) =>
                                  updateBlock(idx, {
                                    scheduleRule: {
                                      ...block.scheduleRule,
                                      startTimeLocal: e.target.value,
                                    },
                                  })
                                }
                              />
                            </div>
                            {block.blockKind === "time_of_day" ? (
                              <div className={styles.fieldGroup}>
                                <label className={styles.fieldLabel}>
                                  End Time (HH:MM)
                                </label>
                                <Input
                                  placeholder="23:00"
                                  value={block.scheduleRule.endTimeLocal ?? ""}
                                  onChange={(e) =>
                                    updateBlock(idx, {
                                      scheduleRule: {
                                        ...block.scheduleRule,
                                        endTimeLocal: e.target.value,
                                      },
                                    })
                                  }
                                />
                              </div>
                            ) : (
                              <div className={styles.fieldGroup}>
                                <label className={styles.fieldLabel}>
                                  Duration (Minutes)
                                </label>
                                <Input
                                  type="number"
                                  min={5}
                                  max={1440}
                                  value={String(
                                    block.scheduleRule.durationMinutes ?? 120,
                                  )}
                                  onChange={(e) =>
                                    updateBlock(idx, {
                                      scheduleRule: {
                                        ...block.scheduleRule,
                                        durationMinutes:
                                          Number.parseInt(e.target.value, 10) ||
                                          120,
                                      },
                                    })
                                  }
                                />
                              </div>
                            )}
                            <div className={styles.fieldGroup}>
                              <label className={styles.fieldLabel}>
                                Days of Week
                              </label>
                              <div className={styles.toolbarRow}>
                                {WEEKDAYS.map((dayLabel, dIdx) => {
                                  const days =
                                    block.scheduleRule.daysOfWeek ?? [];
                                  const selected = days.includes(dIdx);
                                  return (
                                    <button
                                      key={dayLabel}
                                      type="button"
                                      className={`${styles.pill} ${
                                        selected ? styles.pillActive : ""
                                      }`}
                                      onClick={() => {
                                        const nextDays = selected
                                          ? days.filter((d) => d !== dIdx)
                                          : [...days, dIdx].sort();
                                        updateBlock(idx, {
                                          scheduleRule: {
                                            ...block.scheduleRule,
                                            daysOfWeek: nextDays,
                                          },
                                        });
                                      }}
                                    >
                                      {dayLabel}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })
            )}

            <div className={styles.topBar}>
              <Checkbox
                isSelected={immediateEffective}
                onChange={(checked) => setImmediateEffective(checked)}
              >
                Switch immediately (interrupts current program; leave unchecked
                to apply after the current program finishes)
              </Checkbox>
              <Button
                type="button"
                variant="primary"
                disabled={saving}
                onClick={() => void handleSaveBlocks()}
              >
                {saving ? "Saving…" : "Save Programming Schedule"}
              </Button>
            </div>
          </div>

          {schedulePreview && (
            <div className={styles.panelCard}>
              <strong>Upcoming Lineup Preview</strong>
              <p className={styles.pageSubtitle}>
                Live preview of what airs now and next on this channel.
              </p>
              {schedulePreview.nowPlaying && (
                <div className={styles.nowBox}>
                  <span className={styles.nowLabel}>
                    On Air Now ·{" "}
                    {new Date(
                      schedulePreview.nowPlaying.startsAt,
                    ).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                    –
                    {new Date(
                      schedulePreview.nowPlaying.endsAt,
                    ).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  <span className={styles.nowTitle}>
                    {schedulePreview.nowPlaying.title}
                  </span>
                </div>
              )}
              {schedulePreview.upcoming.slice(0, 6).map((slot) => (
                <div
                  key={slot.slotId}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: "var(--space-2)",
                    fontSize: "0.82rem",
                    paddingBottom: 4,
                    borderBottom: "1px solid var(--color-border)",
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{slot.title}</span>
                  <span style={{ color: "var(--color-text-muted)" }}>
                    {new Date(slot.startsAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    · {slot.blockName}
                  </span>
                </div>
              ))}
            </div>
          )}

          <div className={styles.panelCard}>
            <strong>Live Manual Override</strong>
            <p className={styles.pageSubtitle}>
              Temporarily preempt the virtual schedule with a special broadcast
              item, then automatically resume normal programming.
            </p>
            <div className={styles.toolbarRow}>
              <Select
                aria-label="Override item type"
                value={overrideType}
                onChange={(e) => {
                  setOverrideType(e.target.value as FeyloreChannelWorkType);
                  setOverrideWorkId("");
                }}
                style={{ width: "auto" }}
              >
                <option value="movie">Movie</option>
                <option value="tv_episode">TV Episode</option>
                <option value="track">Music Track</option>
              </Select>
              <Select
                aria-label="Override item"
                value={overrideWorkId}
                onChange={(e) => setOverrideWorkId(e.target.value)}
                style={{ flex: 1, minWidth: 180 }}
              >
                <option value="">Choose override media…</option>
                {overrideType === "movie" &&
                  sources?.movies.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}
                    </option>
                  ))}
                {overrideType === "tv_episode" &&
                  sources?.episodes.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      {ep.label}
                    </option>
                  ))}
                {overrideType === "track" &&
                  sources?.tracks.map((tr) => (
                    <option key={tr.id} value={tr.id}>
                      {tr.label}
                    </option>
                  ))}
              </Select>
              <Input
                type="number"
                aria-label="Override duration minutes"
                min={5}
                max={720}
                value={String(overrideMinutes)}
                onChange={(e) =>
                  setOverrideMinutes(
                    Math.max(5, Number.parseInt(e.target.value, 10) || 60),
                  )
                }
                style={{ width: 90 }}
              />
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={saving || !overrideWorkId}
                onClick={() => void handleTriggerOverride()}
              >
                Start Override
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saving}
                onClick={() => void handleClearOverride()}
              >
                Clear Override
              </Button>
            </div>
          </div>
        </div>
      )}

      {activeTab === "branding" && (
        <div className={styles.panelCard}>
          <strong>Channel Identity & Presentation</strong>
          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-name">
                Channel Name
              </label>
              <Input
                id="st-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-callsign">
                Callsign
              </label>
              <Input
                id="st-callsign"
                maxLength={16}
                value={callsign}
                onChange={(e) => setCallsign(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-chno">
                Channel Number
              </label>
              <Input
                id="st-chno"
                type="number"
                min={1}
                max={9999}
                value={channelNumber}
                onChange={(e) => setChannelNumber(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-tz">
                IANA Timezone
              </label>
              <Input
                id="st-tz"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-kind">
                Media Kind
              </label>
              <Select
                id="st-kind"
                value={channelKind}
                onChange={(e) =>
                  setChannelKind(e.target.value as FeyloreChannelKind)
                }
              >
                <option value="video">Video</option>
                <option value="audio">Audio / Radio</option>
                <option value="mixed">Mixed Video & Audio</option>
              </Select>
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-vis">
                Visibility
              </label>
              <Select
                id="st-vis"
                value={visibility}
                onChange={(e) =>
                  setVisibility(e.target.value as FeyloreChannelVisibility)
                }
              >
                <option value="private">Private</option>
                <option value="shared">Shared (Members)</option>
                <option value="club">Club Channel</option>
                <option value="instance">Instance-wide</option>
              </Select>
            </div>
            {visibility === "club" && (
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="st-club">
                  Linked Club
                </label>
                <Select
                  id="st-club"
                  value={clubId}
                  onChange={(e) => setClubId(e.target.value)}
                >
                  <option value="">Select Club…</option>
                  {sources?.clubs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </div>
            )}
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-accent">
                Accent Preset
              </label>
              <Select
                id="st-accent"
                value={accentPreset}
                onChange={(e) =>
                  setAccentPreset(e.target.value as FeyloreAccentPreset)
                }
              >
                <option value="default">Feylore Default</option>
                <option value="violet">Broadcast Violet</option>
                <option value="amber">Cinema Amber</option>
                <option value="emerald">Signal Emerald</option>
                <option value="rose">Late-Night Rose</option>
                <option value="sky">Daytime Sky</option>
              </Select>
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-layout">
                Default Room Layout
              </label>
              <Select
                id="st-layout"
                value={layoutPreset}
                onChange={(e) =>
                  setLayoutPreset(e.target.value as FeyloreLayoutPreset)
                }
              >
                <option value="standard">Standard Room</option>
                <option value="compact">Compact Header</option>
                <option value="immersive">Immersive Theater</option>
              </Select>
            </div>
          </div>

          <div className={styles.fieldGroup}>
            <label className={styles.fieldLabel} htmlFor="st-desc">
              Description
            </label>
            <TextArea
              id="st-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <Switch
                isSelected={watermarkEnabled}
                onChange={(v) => setWatermarkEnabled(v)}
              >
                Show Corner Watermark / Bug
              </Switch>
              <Input
                placeholder="Custom watermark text (defaults to callsign)"
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <Switch
                isSelected={tickerEnabled}
                onChange={(v) => setTickerEnabled(v)}
              >
                Show Lower-Third Ticker Bar
              </Switch>
              <Input
                placeholder="Ticker headline text"
                value={tickerText}
                onChange={(e) => setTickerText(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-avatar-url">
                Channel Avatar URL
              </label>
              <Input
                id="st-avatar-url"
                placeholder="/api/v1/files/..."
                value={avatarUrl}
                onChange={(e) => setAvatarUrl(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-banner-url">
                Channel Banner URL
              </label>
              <Input
                id="st-banner-url"
                placeholder="/api/v1/files/..."
                value={bannerUrl}
                onChange={(e) => setBannerUrl(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-bg-preset">
                Stage Background Preset
              </label>
              <Select
                id="st-bg-preset"
                value={backgroundPreset}
                onChange={(e) =>
                  setBackgroundPreset(
                    e.target.value as
                      "default" | "slate" | "midnight" | "warm" | "studio",
                  )
                }
              >
                <option value="default">Default</option>
                <option value="slate">Slate</option>
                <option value="midnight">Midnight</option>
                <option value="warm">Warm</option>
                <option value="studio">Studio</option>
              </Select>
            </div>
          </div>

          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-int-title">
                Intermission Card Title
              </label>
              <Input
                id="st-int-title"
                placeholder="Programming Intermission"
                value={intermissionTitle}
                onChange={(e) => setIntermissionTitle(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-int-sub">
                Intermission Card Subtitle
              </label>
              <Input
                id="st-int-sub"
                placeholder="Next feature starts shortly"
                value={intermissionSubtitle}
                onChange={(e) => setIntermissionSubtitle(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-off-title">
                Offline Card Title
              </label>
              <Input
                id="st-off-title"
                placeholder="Channel Currently Off Air"
                value={offlineTitle}
                onChange={(e) => setOfflineTitle(e.target.value)}
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-off-sub">
                Offline Card Subtitle
              </label>
              <Input
                id="st-off-sub"
                placeholder="Check the programming guide for upcoming airings"
                value={offlineSubtitle}
                onChange={(e) => setOfflineSubtitle(e.target.value)}
              />
            </div>
          </div>

          <div className={styles.toolbarRow}>
            <Switch
              isSelected={showWhatsNext}
              onChange={(v) => setShowWhatsNext(v)}
            >
              Show Up Next Strip
            </Switch>
            <Switch isSelected={enabled} onChange={(v) => setEnabled(v)}>
              Channel Enabled (On Air)
            </Switch>
          </div>

          <div
            className={`${styles.stageFrame} ${
              accentPreset === "violet"
                ? styles.accent_violet
                : accentPreset === "amber"
                  ? styles.accent_amber
                  : accentPreset === "emerald"
                    ? styles.accent_emerald
                    : accentPreset === "rose"
                      ? styles.accent_rose
                      : accentPreset === "sky"
                        ? styles.accent_sky
                        : ""
            }`}
            style={{ maxHeight: 210 }}
          >
            {bannerUrl.trim() && (
              <img
                src={bannerUrl.trim()}
                alt=""
                className={styles.channelBannerImg}
                style={{ opacity: 0.35 }}
              />
            )}
            {watermarkEnabled && (watermarkText || callsign) && (
              <div className={styles.stageWatermark}>
                {watermarkText || callsign}
              </div>
            )}
            <div className={styles.intermissionStage}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {avatarUrl.trim() && (
                  <img
                    src={avatarUrl.trim()}
                    alt=""
                    className={styles.channelLogoThumb}
                  />
                )}
                <span className={styles.callsignBadge}>PREVIEW</span>
              </div>
              <strong style={{ fontSize: "1.05rem" }}>
                {intermissionTitle || name || "Channel Preview"}
              </strong>
              <span style={{ fontSize: "0.8rem", opacity: 0.8 }}>
                {intermissionSubtitle ||
                  "Accent, watermark, and ticker preview"}
              </span>
            </div>
            {tickerEnabled && tickerText && (
              <div className={styles.stageTicker}>{tickerText}</div>
            )}
          </div>

          <div className={styles.topBar}>
            <Button
              type="button"
              size="sm"
              disabled={saving}
              onClick={() => void handleDeleteChannel()}
            >
              Delete Channel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={saving}
              onClick={() => void handleSaveBrandingAndSettings()}
            >
              {saving ? "Saving…" : "Save Identity & Appearance"}
            </Button>
          </div>
        </div>
      )}

      {activeTab === "announcements" && (
        <div className={styles.panelCard}>
          <strong>Channel Banners & Scheduled Announcements</strong>
          <p className={styles.pageSubtitle}>
            Broadcast pinned banners, lower-third tickers, or repeating interval
            reminders to active viewers.
          </p>
          <div className={styles.toolbarRow}>
            <Select
              aria-label="Announcement kind"
              value={annKind}
              onChange={(e) =>
                setAnnKind(
                  e.target.value as
                    "pinned" | "scheduled" | "repeating" | "ticker",
                )
              }
              style={{ width: "auto" }}
            >
              <option value="pinned">Pinned Top Banner</option>
              <option value="ticker">Lower-Third Ticker</option>
              <option value="repeating">Repeating Interval Banner</option>
            </Select>
            {annKind === "repeating" && (
              <Input
                type="number"
                min={5}
                max={1440}
                aria-label="Repeat every N minutes"
                value={String(annRepeatMins)}
                onChange={(e) =>
                  setAnnRepeatMins(
                    Math.max(5, Number.parseInt(e.target.value, 10) || 30),
                  )
                }
                style={{ width: 90 }}
              />
            )}
            <Input
              aria-label="Announcement message"
              placeholder="e.g. Friday Double Feature starts at 8 PM!"
              value={annMessage}
              onChange={(e) => setAnnMessage(e.target.value)}
              style={{ flex: 1, minWidth: 200 }}
            />
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={saving || !annMessage.trim()}
              onClick={() => void handleCreateAnnouncement()}
            >
              Publish
            </Button>
          </div>

          {studio.announcements.length === 0 ? (
            <p className={styles.pageSubtitle}>No active announcements.</p>
          ) : (
            studio.announcements.map((a) => (
              <div
                key={a.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "var(--space-2)",
                  padding: "var(--space-2)",
                  borderBottom: "1px solid var(--color-border)",
                }}
              >
                <div>
                  <span className={styles.callsignBadge}>{a.kind}</span>{" "}
                  <span style={{ fontSize: "0.85rem" }}>{a.message}</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void handleDeleteAnnouncement(a.id)}
                >
                  Remove
                </Button>
              </div>
            ))
          )}
        </div>
      )}

      {activeTab === "moderation" && (
        <div className={styles.panelCard}>
          <strong>Chat & Moderation Controls</strong>
          <div className={styles.toolbarRow}>
            <Switch
              isSelected={chatEnabled}
              onChange={(v) => setChatEnabled(v)}
            >
              Enable Channel Chat
            </Switch>
            <Switch
              isSelected={followersOnly}
              onChange={(v) => setFollowersOnly(v)}
            >
              Followers-Only Chat
            </Switch>
          </div>

          <div className={styles.formGrid}>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-slow">
                Slow Mode (Seconds between messages, 0 = off)
              </label>
              <Input
                id="st-slow"
                type="number"
                min={0}
                max={300}
                value={String(slowModeSeconds)}
                onChange={(e) =>
                  setSlowModeSeconds(
                    Math.max(0, Number.parseInt(e.target.value, 10) || 0),
                  )
                }
              />
            </div>
            <div className={styles.fieldGroup}>
              <label className={styles.fieldLabel} htmlFor="st-retain">
                Recent Message Retention Limit (10–500)
              </label>
              <Input
                id="st-retain"
                type="number"
                min={10}
                max={500}
                value={String(historyRetentionCount)}
                onChange={(e) =>
                  setHistoryRetentionCount(
                    Math.min(
                      500,
                      Math.max(10, Number.parseInt(e.target.value, 10) || 100),
                    ),
                  )
                }
              />
            </div>
          </div>

          <div>
            <Button
              type="button"
              variant="primary"
              disabled={saving}
              onClick={() => void handleSaveBrandingAndSettings()}
            >
              {saving ? "Saving…" : "Save Chat Settings"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
