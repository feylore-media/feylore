import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import type {
  WishlistItemPublic,
  WishlistMedium,
  WishlistPublic,
  WishlistStatus,
} from "@shared/wishlist";
import { WISHLIST_MEDIUMS, WISHLIST_STATUSES } from "@shared/wishlist";
import { CalendarSubNav } from "../../components/calendar/CalendarSubNav";
import { CalendarCover } from "../../components/calendar/CalendarCover";
import { Button, Input, TextArea } from "../../components/primitives";
import {
  Badge,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  SelectField,
  ToggleChip,
} from "../../components/ui";
import { ErrorState, LoadingState } from "../../components/states";
import { api } from "../api";
import styles from "../../components/calendar/calendar.module.css";

const STATUS_LABELS: Record<WishlistStatus, string> = {
  wanted: "Wanted",
  announced: "Announced",
  preordered: "Preordered",
  ordered: "Ordered",
  acquired: "Acquired",
  no_longer_wanted: "Dropped",
};

export function WishlistPage() {
  const { wishlistId: paramWishlistId } = useParams<{ wishlistId?: string }>();
  const [wishlists, setWishlists] = useState<WishlistPublic[]>([]);
  const [activeWishlistId, setActiveWishlistId] = useState<string | null>(
    paramWishlistId ?? null,
  );
  const [items, setItems] = useState<WishlistItemPublic[]>([]);
  const [statusFilter, setStatusFilter] = useState<WishlistStatus | "all">(
    "all",
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Add item dialog
  const [addOpen, setAddOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newMedium, setNewMedium] = useState<WishlistMedium>("any");
  const [newFormat, setNewFormat] = useState("");
  const [newPriority, setNewPriority] = useState("3");
  const [newUrl, setNewUrl] = useState("");
  const [newNotes, setNewNotes] = useState("");

  // Acquire dialog
  const [acquireTarget, setAcquireTarget] = useState<WishlistItemPublic | null>(
    null,
  );

  const loadWishlists = useCallback(async () => {
    const res = await api<{ data: WishlistPublic[] }>("/wishlists");
    setWishlists(res.data);
    if (!activeWishlistId && res.data.length > 0) {
      const def = res.data.find((w) => w.isDefault) ?? res.data[0]!;
      setActiveWishlistId(def.id);
    }
  }, [activeWishlistId]);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (activeWishlistId) qs.set("wishlistId", activeWishlistId);
      if (statusFilter !== "all") qs.set("status", statusFilter);
      const res = await api<{ data: WishlistItemPublic[] }>(
        `/wishlist-items?${qs.toString()}`,
      );
      setItems(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load wishlist");
    } finally {
      setLoading(false);
    }
  }, [activeWishlistId, statusFilter]);

  useEffect(() => {
    void loadWishlists();
  }, [loadWishlists]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const activeWishlist = useMemo(
    () => wishlists.find((w) => w.id === activeWishlistId) ?? null,
    [wishlists, activeWishlistId],
  );

  async function handleAddItem(e: React.FormEvent) {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await api("/wishlist-items", {
      method: "POST",
      body: JSON.stringify({
        wishlistId: activeWishlistId ?? undefined,
        targetKind: "manual",
        titleSnapshot: newTitle.trim(),
        acquisitionMedium: newMedium,
        desiredFormat: newFormat.trim() || null,
        priority: Number.parseInt(newPriority, 10) || 3,
        acquisitionUrl: newUrl.trim() || null,
        notes: newNotes.trim() || null,
      }),
    });
    setNewTitle("");
    setNewFormat("");
    setNewUrl("");
    setNewNotes("");
    setAddOpen(false);
    await loadItems();
    await loadWishlists();
  }

  async function handleAcquire(
    mode: "untracked" | "physical_copy" | "digital_library",
  ) {
    if (!acquireTarget) return;
    await api(
      `/wishlist-items/${encodeURIComponent(acquireTarget.id)}/acquire`,
      {
        method: "POST",
        body: JSON.stringify({ mode }),
      },
    );
    setAcquireTarget(null);
    await loadItems();
  }

  async function handleRemove(id: string) {
    await api(`/wishlist-items/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    await loadItems();
    await loadWishlists();
  }

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <h1 className={styles.pageTitle}>Wishlist</h1>
        <p className={styles.pageSubtitle}>
          Desired books, editions, and media.
        </p>
      </div>

      <CalendarSubNav />

      <div className={styles.toolbarRow} style={{ marginBottom: "1rem" }}>
        <div className={styles.filterGroup}>
          {wishlists.map((wl) => (
            <ToggleChip
              key={wl.id}
              isSelected={wl.id === activeWishlistId}
              count={wl.itemCount}
              onChange={() => setActiveWishlistId(wl.id)}
            >
              {wl.name}
            </ToggleChip>
          ))}
        </div>
        {(!activeWishlist || activeWishlist.canEdit) && (
          <Button type="button" size="sm" onClick={() => setAddOpen(true)}>
            + Add to wishlist
          </Button>
        )}
      </div>

      <div className={styles.filterGroup} style={{ marginBottom: "1.5rem" }}>
        <ToggleChip
          isSelected={statusFilter === "all"}
          onChange={() => setStatusFilter("all")}
        >
          All statuses
        </ToggleChip>
        {WISHLIST_STATUSES.map((st) => (
          <ToggleChip
            key={st}
            isSelected={statusFilter === st}
            onChange={() => setStatusFilter(st)}
          >
            {STATUS_LABELS[st]}
          </ToggleChip>
        ))}
      </div>

      {error && <ErrorState message={error} onRetry={() => void loadItems()} />}
      {loading && items.length === 0 ? (
        <LoadingState />
      ) : items.length === 0 ? (
        <p className={styles.pageSubtitle}>
          No items in this wishlist view yet. Add a work, edition, or upcoming
          release to track what you want to acquire.
        </p>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(18rem, 1fr))",
            gap: "1rem",
          }}
        >
          {items.map((item) => (
            <article
              key={item.id}
              style={{
                border: "1px solid var(--color-border)",
                borderRadius: "var(--radius-md)",
                background: "var(--color-surface)",
                padding: "0.875rem",
                display: "flex",
                gap: "0.875rem",
                alignItems: "flex-start",
              }}
            >
              <CalendarCover
                artworkFileId={item.artworkFileId}
                title={item.titleSnapshot}
                size="popover"
              />
              <div
                style={{
                  minWidth: 0,
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.35rem",
                }}
              >
                <div className={styles.eventTop}>
                  <Badge variant="soft">{STATUS_LABELS[item.status]}</Badge>
                  <Badge variant="soft">
                    {item.desiredFormat
                      ? `Desired: ${item.acquisitionMedium} · ${item.desiredFormat}`
                      : `Desired: ${item.acquisitionMedium}`}
                  </Badge>
                  {item.inLibrary && (
                    <Badge variant="soft">
                      {item.availableFormats && item.availableFormats.length > 0
                        ? `In library: ${item.availableFormats.join(", ")}`
                        : "In library"}
                    </Badge>
                  )}
                  {item.exactOwnedMatch && (
                    <Badge variant="solid">Matching edition owned</Badge>
                  )}
                </div>
                {item.href ? (
                  <Link to={item.href} className={styles.eventTitle}>
                    {item.titleSnapshot}
                  </Link>
                ) : (
                  <p className={styles.eventTitle}>{item.titleSnapshot}</p>
                )}
                {item.creatorSnapshot && (
                  <p className={styles.detailSub}>{item.creatorSnapshot}</p>
                )}
                {item.notes && (
                  <p className={styles.detailDesc}>{item.notes}</p>
                )}
                <div
                  style={{
                    display: "flex",
                    gap: "0.5rem",
                    marginTop: "0.35rem",
                    flexWrap: "wrap",
                  }}
                >
                  {item.status !== "acquired" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      onClick={() => setAcquireTarget(item)}
                    >
                      Mark acquired
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="subtle"
                    onClick={() => void handleRemove(item.id)}
                  >
                    Remove
                  </Button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent size="default">
          <form onSubmit={handleAddItem}>
            <DialogHeader>
              <DialogTitle>Add to wishlist</DialogTitle>
            </DialogHeader>
            <DialogBody>
              <div className={styles.modalFields}>
                <FormField label="Title" required>
                  <Input
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Book, album, edition, or release title"
                    autoFocus
                  />
                </FormField>
                <div className={styles.modalRow}>
                  <SelectField
                    label="Medium"
                    selectedKey={newMedium}
                    onSelectionChange={(v) =>
                      setNewMedium(String(v) as WishlistMedium)
                    }
                    options={WISHLIST_MEDIUMS.map((m) => ({
                      id: m,
                      label: m[0]!.toUpperCase() + m.slice(1),
                    }))}
                  />
                  <FormField label="Desired format (optional)">
                    <Input
                      value={newFormat}
                      onChange={(e) => setNewFormat(e.target.value)}
                      placeholder="Hardcover, 4K UHD, Vinyl..."
                    />
                  </FormField>
                </div>
                <FormField label="Priority (1 = highest, 5 = lowest)">
                  <Input
                    type="number"
                    min={1}
                    max={5}
                    value={newPriority}
                    onChange={(e) => setNewPriority(e.target.value)}
                  />
                </FormField>
                <FormField label="Acquisition link (optional)">
                  <Input
                    value={newUrl}
                    onChange={(e) => setNewUrl(e.target.value)}
                    placeholder="https://..."
                  />
                </FormField>
                <FormField label="Notes (optional)">
                  <TextArea
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    rows={2}
                  />
                </FormField>
              </div>
            </DialogBody>
            <DialogFooter>
              <Button
                type="button"
                variant="default"
                onClick={() => setAddOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit">Add item</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={acquireTarget !== null}
        onOpenChange={(open) => {
          if (!open) setAcquireTarget(null);
        }}
      >
        <DialogContent size="default">
          <DialogHeader>
            <DialogTitle>Resolve acquisition</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p className={styles.detailDesc}>
              Choose how "{acquireTarget?.titleSnapshot}" was acquired. Marking
              an item acquired never fabricates library files or physical copies
              automatically.
            </p>
          </DialogBody>
          <DialogFooter>
            <Button
              type="button"
              variant="default"
              onClick={() => void handleAcquire("untracked")}
            >
              Mark acquired only
            </Button>
            <Button
              type="button"
              variant="default"
              onClick={() => void handleAcquire("physical_copy")}
            >
              Acquired physical copy
            </Button>
            <Button
              type="button"
              onClick={() => void handleAcquire("digital_library")}
            >
              Acquired digital edition
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
