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
import {
  channelDetailPath,
  channelStudioPath,
} from "../../../routes/paths";
import { api } from "../../api";
import styles from "../../../components/channels/channels.module.css";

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
      const tz =
        Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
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
            Zero-idle virtual broadcast channels programmed from your Shelves,
            Orders, Playlists, Shows, and Albums.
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
        <SearchField
          value={query}
          onChange={setQuery}
          label="Search channels or callsigns"
          clearLabel="Clear search"
        />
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
            Launch a themed movie marathon network, Saturday morning cartoon
            block, Club watch channel, or 24/7 library radio station in Channel
            Studio.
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
          {channels.map((ch) => (
            <div key={ch.id} className={styles.channelCard}>
              <div className={styles.channelCardHeader}>
                <Link
                  to={channelDetailPath(ch.slug)}
                  className={styles.channelIdentity}
                >
                  <span className={styles.channelLogoThumb}>
                    {ch.channelNumber ??
                      (ch.callsign
                        ? ch.callsign.slice(0, 4)
                        : ch.name.slice(0, 2).toUpperCase())}
                  </span>
                  <div className={styles.epgChannelMeta}>
                    <span className={styles.epgChannelName}>
                      {ch.channelNumber ? `${ch.channelNumber} · ` : ""}
                      {ch.name}
                    </span>
                    <span className={styles.epgChannelSub}>
                      {ch.callsign ? `${ch.callsign} · ` : ""}
                      {ch.channelKind === "audio"
                        ? "Radio / Audio"
                        : ch.channelKind === "mixed"
                          ? "Mixed Media"
                          : "Video"}
                      {" · "}
                      {ch.visibility}
                    </span>
                  </div>
                </Link>

                <span className={styles.callsignBadge}>
                  <span className={styles.liveDot} />
                  {ch.viewerCount > 0 ? `${ch.viewerCount} LIVE` : "ON AIR"}
                </span>
              </div>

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
                <span className={styles.nowLabel}>Now On Air</span>
                <span className={styles.nowTitle}>
                  {ch.nowPlaying?.title ?? "Stand By"}
                </span>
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
                  {ch.canEdit && (
                    <ButtonLink to={channelStudioPath(ch.slug)} size="sm">
                      Studio
                    </ButtonLink>
                  )}
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={busyId === ch.id}
                  onClick={() => void toggleFollow(ch)}
                >
                  {ch.following ? "Following" : "Follow"}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create Feylore Channel</DialogTitle>
            <DialogDescription>
              Channels compute their current broadcast position from a
              deterministic virtual schedule—consuming zero CPU or FFmpeg
              resources when unattended.
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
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
