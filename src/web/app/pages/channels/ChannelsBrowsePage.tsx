import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import type {
  FeyloreChannelKind,
  FeyloreChannelPublic,
  FeyloreChannelStudioDetail,
  FeyloreChannelVisibility,
} from "@shared/live-tv-channels";
import {
  Button,
  ButtonLink,
  Input,
  SearchField,
  Select,
  TextArea,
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
import { channelDetailPath, channelStudioPath } from "../../../routes/paths";
import { api } from "../../api";
import styles from "../../../components/channels/channels.module.css";

function computeSlotProgressPct(startsAt?: string, endsAt?: string): number {
  if (!startsAt || !endsAt) return 0;
  const s = Date.parse(startsAt);
  const e = Date.parse(endsAt);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
  return Math.max(
    0,
    Math.min(100, Math.round(((Date.now() - s) / (e - s)) * 100)),
  );
}

function accentClassFor(preset?: string): string {
  if (preset === "violet") return styles.accent_violet;
  if (preset === "amber") return styles.accent_amber;
  if (preset === "emerald") return styles.accent_emerald;
  if (preset === "rose") return styles.accent_rose;
  if (preset === "sky") return styles.accent_sky;
  return "";
}

export function ChannelsBrowsePage({
  scope,
}: {
  scope: "discover" | "following" | "mine";
}) {
  const navigate = useNavigate();
  const [channels, setChannels] = useState<FeyloreChannelPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [kindFilter, setKindFilter] = useState<"" | FeyloreChannelKind>("");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create Channel dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCallsign, setNewCallsign] = useState("");
  const [newNumber, setNewNumber] = useState("");
  const [newKind, setNewKind] = useState<FeyloreChannelKind>("video");
  const [newVisibility, setNewVisibility] =
    useState<FeyloreChannelVisibility>("private");
  const [newDesc, setNewDesc] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ scope });
      if (query.trim()) qs.set("q", query.trim());
      if (kindFilter) qs.set("channelKind", kindFilter);
      const res = await api<{ data: FeyloreChannelPublic[] }>(
        `/channels?${qs.toString()}`,
      );
      setChannels(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load channels");
    } finally {
      setLoading(false);
    }
  }, [kindFilter, query, scope]);

  useEffect(() => {
    void load();
  }, [load]);

  async function toggleFollow(ch: FeyloreChannelPublic) {
    setBusyId(ch.id);
    try {
      const res = await api<{
        data: { following: boolean; favorite: boolean };
      }>(`/channels/${ch.slug}/follow`, {
        method: "PUT",
        body: JSON.stringify({ following: !ch.following }),
      });
      setChannels((prev) =>
        prev.map((item) =>
          item.id === ch.id
            ? {
                ...item,
                following: res.data.following,
                favorite: res.data.favorite,
              }
            : item,
        ),
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreate() {
    if (!newName.trim()) {
      setCreateError("Channel name is required.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const parsedNum = newNumber.trim()
        ? Number.parseInt(newNumber.trim(), 10)
        : null;
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
      const res = await api<{ data: FeyloreChannelStudioDetail }>("/channels", {
        method: "POST",
        body: JSON.stringify({
          name: newName.trim(),
          ...(newCallsign.trim() ? { callsign: newCallsign.trim() } : {}),
          ...(parsedNum && Number.isFinite(parsedNum)
            ? { channelNumber: parsedNum }
            : {}),
          ...(newDesc.trim() ? { description: newDesc.trim() } : {}),
          channelKind: newKind,
          visibility: newVisibility,
          timezone: tz,
        }),
      });
      setCreateOpen(false);
      navigate(channelStudioPath(res.data.slug));
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : "Could not create channel",
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className={styles.pageWrap}>
      <div className={styles.topBar}>
        <div className={styles.titleGroup}>
          <p className={styles.pageSubtitle}>
            Live video, radio, and themed channels curated from your library.
          </p>
        </div>
        <div className={styles.toolbarRow}>
          <ButtonLink to="/tv/live" size="sm">
            Live TV & IPTV
          </ButtonLink>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => {
              setNewName("");
              setNewCallsign("");
              setNewNumber("");
              setNewDesc("");
              setCreateError(null);
              setCreateOpen(true);
            }}
          >
            Create Channel
          </Button>
        </div>
      </div>

      <div className={styles.toolbarRow}>
        <div className={styles.searchFieldBox}>
          <SearchField
            value={query}
            onChange={setQuery}
            label="Search channels or callsigns"
            clearLabel="Clear search"
          />
        </div>
        <Select
          aria-label="Channel media kind"
          value={kindFilter}
          onChange={(e) =>
            setKindFilter(e.target.value as "" | FeyloreChannelKind)
          }
          style={{ width: "auto" }}
        >
          <option value="">All Media Kinds</option>
          <option value="video">Video Channels</option>
          <option value="audio">Radio / Audio Channels</option>
          <option value="mixed">Mixed Channels</option>
        </Select>
      </div>

      {error && (
        <div className={styles.warningBox} role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : channels.length === 0 ? (
        <div className={styles.panelCard}>
          <strong>
            {scope === "following"
              ? "Not following any Feylore Channels yet"
              : scope === "mine"
                ? "You haven’t created any Feylore Channels yet"
                : "No Feylore Channels found"}
          </strong>
          <p className={styles.pageSubtitle}>
            Launch a themed movie marathon network, weekly series block, Club
            watch channel, or 24/7 library radio station in Channel Studio.
          </p>
          <div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setCreateOpen(true)}
            >
              Create Channel
            </Button>
          </div>
        </div>
      ) : (
        <div className={styles.channelGrid}>
          {channels.map((ch) => {
            const bannerImg =
              ch.branding.bannerUrl ||
              (ch.nowPlaying?.authorized ? ch.nowPlaying.artworkUrl : null);
            const progressPct = computeSlotProgressPct(
              ch.nowPlaying?.startsAt,
              ch.nowPlaying?.endsAt,
            );
            const accentCls = accentClassFor(ch.branding.accentPreset);

            return (
              <div key={ch.id} className={`${styles.channelCard} ${accentCls}`}>
                <Link
                  to={channelDetailPath(ch.slug)}
                  className={styles.channelBanner}
                  style={{ textDecoration: "none" }}
                >
                  {bannerImg && (
                    <img
                      src={bannerImg}
                      alt=""
                      className={styles.channelBannerImg}
                    />
                  )}
                  <div className={styles.channelBannerScrim} />
                  <div className={styles.channelBannerContent}>
                    <div
                      className={styles.channelIdentity}
                      style={{ color: "#f8fafc" }}
                    >
                      {ch.branding.avatarUrl ? (
                        <img
                          src={ch.branding.avatarUrl}
                          alt=""
                          className={styles.channelLogoThumb}
                        />
                      ) : (
                        <span
                          className={styles.channelLogoThumb}
                          style={{
                            background: "rgba(255,255,255,0.16)",
                            color: "#f8fafc",
                          }}
                        >
                          {ch.channelNumber ??
                            (ch.callsign
                              ? ch.callsign.slice(0, 4)
                              : ch.name.slice(0, 2).toUpperCase())}
                        </span>
                      )}
                      <div className={styles.epgChannelMeta}>
                        <span className={styles.epgChannelName}>
                          {ch.channelNumber ? `${ch.channelNumber} · ` : ""}
                          {ch.name}
                        </span>
                        <span
                          className={styles.epgChannelSub}
                          style={{ color: "rgba(248,250,252,0.8)" }}
                        >
                          {ch.callsign ? `${ch.callsign} · ` : ""}
                          {ch.channelKind === "audio"
                            ? "Radio"
                            : ch.channelKind === "mixed"
                              ? "Mixed"
                              : "Video"}
                        </span>
                      </div>
                    </div>

                    <span
                      className={styles.callsignBadge}
                      style={{
                        background: "rgba(15, 23, 42, 0.72)",
                        color: "#f8fafc",
                        border: "1px solid rgba(255,255,255,0.22)",
                      }}
                    >
                      <span className={styles.liveDot} />
                      {ch.viewerCount > 0
                        ? `${ch.viewerCount} ${ch.channelKind === "audio" ? "LISTENING" : "WATCHING"}`
                        : "ON AIR"}
                    </span>
                  </div>
                </Link>

                <div className={styles.channelCardBody}>
                  {ch.description && (
                    <p
                      className={styles.pageSubtitle}
                      style={{
                        display: "-webkit-box",
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      }}
                    >
                      {ch.description}
                    </p>
                  )}

                  <div className={styles.nowBox}>
                    <span className={styles.nowLabel}>
                      {ch.nowPlaying?.authorized === false
                        ? "Scheduled Slot"
                        : "Now On Air"}
                    </span>
                    <span className={styles.nowTitle}>
                      {ch.nowPlaying?.title ?? "Stand By"}
                    </span>
                    {ch.nowPlaying && (
                      <div className={styles.slotProgressTrack} aria-hidden>
                        <div
                          className={styles.slotProgressFill}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    )}
                    {ch.whatsNext && (
                      <span className={styles.nowNext}>
                        Up Next: {ch.whatsNext.title}
                      </span>
                    )}
                  </div>

                  <div className={styles.cardActions}>
                    <div className={styles.toolbarRow}>
                      <ButtonLink
                        to={channelDetailPath(ch.slug)}
                        variant="primary"
                        size="sm"
                      >
                        {ch.channelKind === "audio" ? "Tune In" : "Watch Live"}
                      </ButtonLink>
                      {scope === "mine" && ch.canEdit && (
                        <ButtonLink to={channelStudioPath(ch.slug)} size="sm">
                          Studio
                        </ButtonLink>
                      )}
                    </div>
                    {scope !== "mine" && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyId === ch.id}
                        onClick={() => void toggleFollow(ch)}
                      >
                        {ch.following ? "Following" : "Follow"}
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Feylore Channel</DialogTitle>
            <DialogDescription>
              Build a personal, Club, or shared channel programmed from your
              library collections and playlists.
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
              {createError && (
                <div className={styles.warningBox} role="alert">
                  {createError}
                </div>
              )}
              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="ch-new-name">
                  Channel Name
                </label>
                <Input
                  id="ch-new-name"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Midnight Sci-Fi Cinema"
                />
              </div>

              <div className={styles.formGrid}>
                <div className={styles.fieldGroup}>
                  <label
                    className={styles.fieldLabel}
                    htmlFor="ch-new-callsign"
                  >
                    Callsign (Optional)
                  </label>
                  <Input
                    id="ch-new-callsign"
                    maxLength={16}
                    value={newCallsign}
                    onChange={(e) => setNewCallsign(e.target.value)}
                    placeholder="e.g. KFEY"
                  />
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="ch-new-number">
                    Channel Number
                  </label>
                  <Input
                    id="ch-new-number"
                    type="number"
                    min={1}
                    max={9999}
                    value={newNumber}
                    onChange={(e) => setNewNumber(e.target.value)}
                    placeholder="e.g. 42"
                  />
                </div>
              </div>

              <div className={styles.formGrid}>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="ch-new-kind">
                    Media Kind
                  </label>
                  <Select
                    id="ch-new-kind"
                    value={newKind}
                    onChange={(e) =>
                      setNewKind(e.target.value as FeyloreChannelKind)
                    }
                  >
                    <option value="video">Video Channel</option>
                    <option value="audio">Audio / Radio Station</option>
                    <option value="mixed">Mixed Video & Audio</option>
                  </Select>
                </div>
                <div className={styles.fieldGroup}>
                  <label className={styles.fieldLabel} htmlFor="ch-new-vis">
                    Visibility
                  </label>
                  <Select
                    id="ch-new-vis"
                    value={newVisibility}
                    onChange={(e) =>
                      setNewVisibility(
                        e.target.value as FeyloreChannelVisibility,
                      )
                    }
                  >
                    <option value="private">Private (Only You)</option>
                    <option value="shared">Shared (Invited Viewers)</option>
                    <option value="instance">Instance-wide (All Users)</option>
                  </Select>
                </div>
              </div>

              <div className={styles.fieldGroup}>
                <label className={styles.fieldLabel} htmlFor="ch-new-desc">
                  Description
                </label>
                <TextArea
                  id="ch-new-desc"
                  rows={2}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="What airs on this channel?"
                />
              </div>
            </div>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              disabled={creating}
              onClick={() => setCreateOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={creating}
              onClick={() => void handleCreate()}
            >
              {creating ? "Creating…" : "Create & Open Studio"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
