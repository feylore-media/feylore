import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  OrderAssociation,
  OrderDetail,
  OrderEntry,
  OrderEntryInput,
  OrderGeneratedPreview,
  OrderProgressSummary,
  OrderPublic,
  OrderResolutionPreview,
} from "@shared/orders";
import { WORK_SUBJECT_TYPES } from "@shared/subject";
import { formatPlainTextOrder, parsePlainTextOrder } from "@shared/orders-text";
import { api, apiText } from "../../api";
import {
  Button,
  Checkbox,
  Input,
  Select,
  TextArea,
} from "../../../components/primitives";
import { CompactMenuItem, OverflowMenu, Tag } from "../../../components/ui";
import { ProgressBar } from "../../../components/ui/ProgressBar";
import { MediaTypeIcon } from "../../../components/universes/MediaTypeIcon";
import styles from "./ShelfOrdersPanel.module.css";

type OrderListItem = { order: OrderPublic; associations: OrderAssociation[] };
type EditorMode = "visual" | "text" | "yaml";
type PreviewEntry = {
  title: string;
  position: number;
  match: OrderResolutionPreview["entries"][number];
};
type SearchHit = { type: string; id: string; title: string };

function toDraft(entry: OrderEntry): OrderEntryInput {
  return {
    id: entry.id,
    title: entry.title,
    domain: entry.domain,
    creator: entry.creator,
    releaseYear: entry.releaseYear,
    seasonNumber: entry.seasonNumber,
    episodeNumber: entry.episodeNumber,
    identifiers: entry.identifiers,
    source: entry.source,
    note: entry.note,
    optional: entry.optional,
    alternatives: entry.alternatives,
    group: entry.group,
    segment: entry.segment,
  };
}

function referenceKey(entry: OrderEntryInput): string {
  return JSON.stringify([
    entry.title.trim().toLowerCase(),
    entry.domain ?? null,
    entry.releaseYear ?? null,
    entry.seasonNumber ?? null,
    entry.episodeNumber ?? null,
  ]);
}

function mergePlainTextEntries(
  current: OrderEntryInput[],
  parsed: OrderEntryInput[],
): OrderEntryInput[] {
  const queues = new Map<string, OrderEntryInput[]>();
  for (const entry of current) {
    const key = referenceKey(entry);
    queues.set(key, [...(queues.get(key) ?? []), entry]);
  }
  const used = new Set<OrderEntryInput>();
  return parsed.map((entry, index) => {
    const sameReference = queues
      .get(referenceKey(entry))
      ?.find((item) => !used.has(item));
    const previous =
      sameReference ??
      (current[index] && !used.has(current[index])
        ? current[index]
        : undefined);
    if (!previous) return entry;
    used.add(previous);
    return {
      ...previous,
      title: entry.title,
      domain: entry.domain,
      releaseYear: entry.releaseYear,
      seasonNumber: entry.seasonNumber,
      episodeNumber: entry.episodeNumber,
    };
  });
}

function OrderEntryState({ entry }: { entry: OrderEntry | undefined }) {
  const { t } = useTranslation(["shelves", "universes"]);
  if (!entry) return null;
  const badges: React.ReactNode[] = [];
  if (entry.optional) {
    badges.push(<Tag key="opt">{t("universes:order.optionalBadge")}</Tag>);
  }
  if (entry.group) {
    badges.push(
      <Tag key="grp">
        {entry.group.mode === "parallel"
          ? `${t("universes:order.parallelBadge")}: ${entry.group.name}`
          : entry.group.name}
      </Tag>,
    );
  }
  if (entry.segment) {
    badges.push(
      <Tag key="seg">
        {entry.segment.label}
        {!entry.completion?.segmentAutoTracked
          ? ` (${t("universes:order.segmentNotAutoTracked")})`
          : ""}
      </Tag>,
    );
  }
  if (entry.resolution.state === "unavailable") {
    badges.push(
      <Tag key="unavail">{t("universes:order.unavailableBadge")}</Tag>,
    );
  } else if (entry.resolution.state !== "resolved") {
    badges.push(<Tag key="unres">{t("shelves:orderComicUnresolved")}</Tag>);
  } else if (entry.completion?.status === "completed") {
    badges.push(
      <Tag key="done" role="success">
        {t("universes:order.completedBadge")}
      </Tag>,
    );
  } else if (entry.completion?.status === "skipped") {
    badges.push(<Tag key="skip">{t("universes:order.skippedBadge")}</Tag>);
  } else if (entry.completion?.status === "in_progress") {
    badges.push(
      <Tag key="prog" role="accent">
        {t("universes:order.inProgressBadge")}
        {entry.completion.progressPercent !== null
          ? ` · ${entry.completion.progressPercent}%`
          : ""}
      </Tag>,
    );
  }

  let comicNote: string | null = null;
  if (
    entry.resolution.state === "resolved" &&
    entry.resolution.subjectType === "comic"
  ) {
    const reading = entry.readingState;
    const stateLabel = reading?.direct
      ? "shelves:orderComicReadDirectly"
      : reading?.derived
        ? "shelves:orderComicReadThroughCollection"
        : reading?.partial
          ? "shelves:orderComicPartialCoverage"
          : "shelves:orderComicUnread";
    const availability = reading?.digital
      ? null
      : reading?.physical
        ? "shelves:orderComicPhysicalOnly"
        : reading?.external
          ? "shelves:orderComicExternalOnly"
          : "shelves:orderComicUnavailableDigitally";
    comicNote = `${t(stateLabel)}${availability ? ` · ${t(availability)}` : ""}`;
  }

  return (
    <div
      className={styles.entryState}
      style={{
        display: "flex",
        flexWrap: "wrap",
        gap: "0.4rem",
        alignItems: "center",
      }}
    >
      {badges}
      {entry.completion?.href && <Link to={entry.completion.href}>Open</Link>}
      {entry.alternatives.length > 0 && (
        <small>
          Alternatives: {entry.alternatives.map((a) => a.title).join(", ")}
        </small>
      )}
      {comicNote && <small>{comicNote}</small>}
    </div>
  );
}

export function ShelfOrdersPanel({
  shelfId,
  canCreate,
  initialOrderId,
}: {
  shelfId: string;
  canCreate: boolean;
  initialOrderId?: string;
}) {
  const { t } = useTranslation(["shelves", "universes"]);
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [progressSummary, setProgressSummary] =
    useState<OrderProgressSummary | null>(null);
  const [pageOffset, setPageOffset] = useState(0);
  const PAGE_LIMIT = 50;
  const [generating, setGenerating] = useState(false);
  const [genMode, setGenMode] = useState<"publication" | "release">(
    "publication",
  );
  const [genPreview, setGenPreview] = useState<OrderGeneratedPreview | null>(
    null,
  );
  const [genName, setGenName] = useState("");
  const [draft, setDraft] = useState<OrderEntryInput[]>([]);
  const [mode, setMode] = useState<EditorMode>("visual");
  const [textDraft, setTextDraft] = useState("");
  const [textDirty, setTextDirty] = useState(false);
  const [yamlDraft, setYamlDraft] = useState("");
  const [yamlDirty, setYamlDirty] = useState(false);
  const [preview, setPreview] = useState<PreviewEntry[]>([]);
  const [mediaQuery, setMediaQuery] = useState("");
  const [mediaResults, setMediaResults] = useState<SearchHit[]>([]);
  const [matchPreview, setMatchPreview] = useState<
    OrderResolutionPreview["entries"]
  >([]);
  const [pendingResolutions, setPendingResolutions] = useState<
    Map<string, SearchHit>
  >(new Map());
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [textIssues, setTextIssues] = useState<string[]>([]);

  const loadOrders = useCallback(async () => {
    try {
      const response = await api<{ data: OrderListItem[] }>(
        `/orders?shelfId=${encodeURIComponent(shelfId)}`,
      );
      setOrders(response.data);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("ordersLoadError"));
    }
  }, [shelfId, t]);

  useEffect(() => {
    void loadOrders();
  }, [loadOrders]);

  const openOrder = useCallback(
    async (orderId: string, offset = 0) => {
      setSelectedId(orderId);
      setEditing(false);
      setPageOffset(offset);
      setDetail(null);
      setProgressSummary(null);
      setError("");
      setNotice("");
      try {
        const [response, progressRes] = await Promise.all([
          api<{ data: OrderDetail }>(
            `/orders/${orderId}?offset=${offset}&limit=${PAGE_LIMIT}`,
          ),
          api<{ data: OrderProgressSummary }>(`/orders/${orderId}/progress`),
        ]);
        setDetail(response.data);
        setProgressSummary(progressRes.data);
        setDraft(response.data.entries.map(toDraft));
        setTextDraft("");
        setTextDirty(false);
        setYamlDraft("");
        setYamlDirty(false);
        setPreview([]);
        setMatchPreview([]);
        setPendingResolutions(new Map());
        setMode("visual");
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : t("shelves:orderLoadError"),
        );
      }
    },
    [t],
  );

  const updateEntryState = useCallback(
    async (entryId: string, state: "completed" | "skipped" | "none") => {
      if (!detail) return;
      setBusy(true);
      setError("");
      try {
        await api(
          `/orders/${detail.order.id}/entries/${encodeURIComponent(entryId)}/state`,
          {
            method: "PUT",
            body: JSON.stringify({ state }),
          },
        );
        await openOrder(detail.order.id, pageOffset);
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : t("shelves:orderSaveError"),
        );
      } finally {
        setBusy(false);
      }
    },
    [detail, openOrder, pageOffset, t],
  );

  const updateBulkState = useCallback(
    async (entryIds: string[], state: "completed" | "skipped" | "none") => {
      if (!detail || !entryIds.length) return;
      setBusy(true);
      setError("");
      try {
        await api(`/orders/${detail.order.id}/entries/bulk-state`, {
          method: "POST",
          body: JSON.stringify({ entryIds, state }),
        });
        await openOrder(detail.order.id, pageOffset);
      } catch (caught) {
        setError(
          caught instanceof Error
            ? caught.message
            : t("shelves:orderSaveError"),
        );
      } finally {
        setBusy(false);
      }
    },
    [detail, openOrder, pageOffset, t],
  );

  useEffect(() => {
    if (selectedId || orders.length === 0) return;
    if (initialOrderId && orders.some((o) => o.order.id === initialOrderId)) {
      void openOrder(initialOrderId);
    } else if (orders.length === 1) {
      void openOrder(orders[0]!.order.id);
    }
  }, [initialOrderId, selectedId, orders, openOrder]);

  async function runGeneratePreview() {
    setBusy(true);
    setError("");
    try {
      const res = await api<{ data: OrderGeneratedPreview }>(
        "/orders/generate/preview",
        {
          method: "POST",
          body: JSON.stringify({ shelfId, mode: genMode }),
        },
      );
      setGenPreview(res.data);
      setGenName(res.data.suggestedName);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : t("shelves:orderLoadError"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function approveGeneratedOrder() {
    if (!genPreview || !genName.trim()) return;
    setBusy(true);
    setError("");
    try {
      const created = await api<{ data: { id: string } }>("/orders", {
        method: "POST",
        body: JSON.stringify({
          name: genName.trim(),
          type: genPreview.mode,
          shelfId,
          entries: genPreview.entries.map((entry) => ({
            title: entry.title,
            domain: entry.domain,
            creator: entry.creator,
            releaseYear: entry.releaseYear,
            optional: false,
            identifiers: [],
            alternatives: [],
          })),
        }),
      });
      // Explicitly resolve generated entries to their exact source works
      const createdDetail = await api<{ data: OrderDetail }>(
        `/orders/${created.data.id}`,
      );
      let rev = createdDetail.data.revision.number;
      for (
        let i = 0;
        i <
        Math.min(
          genPreview.entries.length,
          createdDetail.data.entries.length,
          50,
        );
        i++
      ) {
        const src = genPreview.entries[i]!;
        const target = createdDetail.data.entries[i]!;
        if (
          (WORK_SUBJECT_TYPES as readonly string[]).includes(src.subjectType)
        ) {
          const res = await api<{ data: { revision: number } }>(
            `/orders/${created.data.id}/entries/${encodeURIComponent(target.id)}/resolve`,
            {
              method: "POST",
              body: JSON.stringify({
                expectedRevision: rev,
                subjectType: src.subjectType,
                subjectId: src.subjectId,
              }),
            },
          );
          rev = res.data.revision;
        }
      }
      setGenerating(false);
      setGenPreview(null);
      await loadOrders();
      await openOrder(created.data.id);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : t("shelves:orderSaveError"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function createOrder() {
    if (!newName.trim()) return;
    setBusy(true);
    setError("");
    try {
      const response = await api<{ data: { id: string } }>("/orders", {
        method: "POST",
        body: JSON.stringify({
          name: newName.trim(),
          shelfId,
          entries: [],
        }),
      });
      setNewName("");
      setCreating(false);
      await loadOrders();
      await openOrder(response.data.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("orderSaveError"));
    } finally {
      setBusy(false);
    }
  }

  async function saveEntries(entries: OrderEntryInput[] = draft) {
    if (!detail) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const saved = await api<{ data: { revision: number } }>(
        `/orders/${detail.order.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            expectedRevision: detail.revision.number,
            entries,
          }),
        },
      );
      let revision = saved.data.revision;
      for (const [entryId, candidate] of pendingResolutions) {
        if (!entries.some((entry) => entry.id === entryId)) continue;
        const resolved = await api<{ data: { revision: number } }>(
          `/orders/${detail.order.id}/entries/${encodeURIComponent(entryId)}/resolve`,
          {
            method: "POST",
            body: JSON.stringify({
              expectedRevision: revision,
              subjectType: candidate.type,
              subjectId: candidate.id,
            }),
          },
        );
        revision = resolved.data.revision;
      }
      setPendingResolutions(new Map());
      await openOrder(detail.order.id);
      await loadOrders();
      setNotice(t("orderSaved"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("orderSaveError"));
    } finally {
      setBusy(false);
    }
  }

  async function loadYaml() {
    if (!detail) return;
    setError("");
    try {
      const yaml = await apiText(
        `/orders/${detail.order.id}/export?revision=${detail.revision.number}`,
      );
      setYamlDraft(yaml);
      setYamlDirty(false);
      setPreview([]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("orderLoadError"));
    }
  }

  async function previewYaml() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await api<{
        data: { entries: PreviewEntry[] };
      }>("/orders/import/preview", {
        method: "POST",
        body: JSON.stringify({ yaml: yamlDraft }),
      });
      setPreview(response.data.entries);
    } catch (caught) {
      setPreview([]);
      setError(caught instanceof Error ? caught.message : t("orderYamlError"));
    } finally {
      setBusy(false);
    }
  }

  async function searchMedia(event: React.FormEvent) {
    event.preventDefault();
    const query = mediaQuery.trim();
    if (!query) return;
    setBusy(true);
    setError("");
    try {
      const response = await api<{ data: SearchHit[] }>(
        `/search?q=${encodeURIComponent(query)}&types=${WORK_SUBJECT_TYPES.join(",")}`,
      );
      setMediaResults(response.data);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : t("orderSearchError"),
      );
    } finally {
      setBusy(false);
    }
  }

  function addSearchResult(candidate: SearchHit) {
    const domain = WORK_SUBJECT_TYPES.find((type) => type === candidate.type);
    if (!domain) return;
    const id = crypto.randomUUID();
    setDraft((current) => [
      ...current,
      {
        id,
        title: candidate.title,
        domain,
        identifiers: [],
        alternatives: [],
        optional: false,
      },
    ]);
    setPendingResolutions((current) => new Map(current).set(id, candidate));
    setNotice(t("orderMediaSelected", { title: candidate.title }));
  }

  async function findMatches() {
    if (!detail) return;
    setBusy(true);
    setError("");
    try {
      const response = await api<{ data: OrderResolutionPreview }>(
        `/orders/${detail.order.id}/resolution-preview`,
      );
      setMatchPreview(response.data.entries);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : t("orderSearchError"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function resolveMatch(entryId: string, candidate: SearchHit) {
    if (!detail) return;
    setBusy(true);
    setError("");
    try {
      await api(
        `/orders/${detail.order.id}/entries/${encodeURIComponent(entryId)}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({
            expectedRevision: detail.revision.number,
            subjectType: candidate.type,
            subjectId: candidate.id,
          }),
        },
      );
      await openOrder(detail.order.id);
      setNotice(t("orderMediaLinked", { title: candidate.title }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("orderSaveError"));
    } finally {
      setBusy(false);
    }
  }

  async function saveYaml() {
    if (!detail) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await api(`/orders/${detail.order.id}/yaml`, {
        method: "PUT",
        body: JSON.stringify({
          yaml: yamlDraft,
          expectedRevision: detail.revision.number,
        }),
      });
      await openOrder(detail.order.id);
      await loadOrders();
      setNotice(t("orderSaved"));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t("orderSaveError"));
    } finally {
      setBusy(false);
    }
  }

  function applyText() {
    const result = parsePlainTextOrder(textDraft);
    setTextIssues(
      result.issues.map((issue) =>
        t("plainTextIssue", {
          line: issue.line,
          message: issue.message,
        }),
      ),
    );
    if (result.issues.length) return;
    const merged = mergePlainTextEntries(draft, result.entries);
    setDraft(merged);
    setPendingResolutions(
      (current) =>
        new Map(
          [...current].filter(([id, candidate]) => {
            const entry = merged.find((item) => item.id === id);
            return (
              entry?.title === candidate.title &&
              entry.domain === candidate.type
            );
          }),
        ),
    );
    setTextDirty(false);
    setNotice(t("plainTextApplied"));
  }

  async function changeMode(next: EditorMode) {
    setMode(next);
    setNotice("");
    if (next === "text" && !textDirty) {
      setTextDraft(formatPlainTextOrder(draft));
      setTextIssues([]);
    }
    if (next === "yaml" && !yamlDirty) await loadYaml();
  }

  function updateEntry(index: number, patch: Partial<OrderEntryInput>) {
    setDraft((current) =>
      current.map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, ...patch } : entry,
      ),
    );
    if (
      "title" in patch ||
      "domain" in patch ||
      "creator" in patch ||
      "releaseYear" in patch ||
      "seasonNumber" in patch ||
      "episodeNumber" in patch
    ) {
      const entryId = draft[index]?.id;
      if (entryId) {
        setPendingResolutions((current) => {
          const next = new Map(current);
          next.delete(entryId);
          return next;
        });
      }
    }
  }

  function moveEntry(index: number, offset: number) {
    const target = index + offset;
    if (target < 0 || target >= draft.length) return;
    setDraft((current) => {
      const next = [...current];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  }

  return (
    <section className={styles.panel} aria-labelledby="shelf-orders-title">
      <div className={styles.heading}>
        <div>
          <h2 id="shelf-orders-title">{t("ordersTitle")}</h2>
          <p>{t("ordersDescription")}</p>
        </div>
        {canCreate && (
          <OverflowMenu label={t("universes:order.manageOrders")}>
            <CompactMenuItem onClick={() => setCreating((value) => !value)}>
              {t("shelves:createOrder")}
            </CompactMenuItem>
            <CompactMenuItem
              onClick={() => {
                setGenerating((value) => !value);
                setGenPreview(null);
              }}
            >
              {t("universes:order.generateFromMetadata")}
            </CompactMenuItem>
          </OverflowMenu>
        )}
      </div>

      {generating && (
        <div
          className={styles.createForm}
          style={{ flexDirection: "column", alignItems: "stretch" }}
        >
          <strong>{t("universes:order.generateTitle")}</strong>
          <div
            style={{
              display: "flex",
              gap: "0.5rem",
              flexWrap: "wrap",
              alignItems: "center",
            }}
          >
            <Select
              aria-label="Order generation mode"
              value={genMode}
              onChange={(e) => {
                setGenMode(e.target.value as "publication" | "release");
                setGenPreview(null);
              }}
            >
              <option value="publication">
                {t("universes:order.generatePublication")}
              </option>
              <option value="release">
                {t("universes:order.generateRelease")}
              </option>
            </Select>
            <Button
              type="button"
              disabled={busy}
              onClick={() => void runGeneratePreview()}
            >
              {t("universes:order.generatePreview")}
            </Button>
          </div>
          {genPreview && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.5rem",
              }}
            >
              <Input
                aria-label="Generated Order name"
                value={genName}
                onChange={(e) => setGenName(e.target.value)}
              />
              {genPreview.undatedCount > 0 && (
                <p className={styles.muted}>
                  {t("universes:order.undatedWarning", {
                    count: genPreview.undatedCount,
                  })}
                </p>
              )}
              {genPreview.truncated && (
                <p className={styles.muted}>
                  {t("universes:order.truncatedWarning")}
                </p>
              )}
              <ol>
                {genPreview.entries.slice(0, 20).map((e, i) => (
                  <li key={`${e.subjectType}:${e.subjectId}:${i}`}>
                    {e.title} ({e.domain}
                    {e.releaseDate ? ` · ${e.releaseDate}` : " · undated"})
                  </li>
                ))}
              </ol>
              {genPreview.entries.length > 20 && (
                <p className={styles.muted}>
                  …and {genPreview.entries.length - 20} more entries
                </p>
              )}
              <div>
                <Button
                  type="button"
                  variant="primary"
                  disabled={
                    busy || !genName.trim() || genPreview.entries.length === 0
                  }
                  onClick={() => void approveGeneratedOrder()}
                >
                  {t("universes:order.generateApprove")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {creating && (
        <form
          className={styles.createForm}
          onSubmit={(event) => {
            event.preventDefault();
            void createOrder();
          }}
        >
          <label htmlFor="new-order-name">{t("orderName")}</label>
          <Input
            id="new-order-name"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            maxLength={200}
            required
          />
          <Button type="submit" disabled={busy || !newName.trim()}>
            {t("createOrder")}
          </Button>
        </form>
      )}

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}

      {orders.length === 0 ? (
        <p className={styles.muted}>{t("noOrders")}</p>
      ) : orders.length > 1 ? (
        <ul className={styles.orderList}>
          {orders.map(({ order }) => (
            <li key={order.id}>
              <button
                type="button"
                className={
                  selectedId === order.id
                    ? styles.orderActive
                    : styles.orderButton
                }
                aria-current={selectedId === order.id ? "page" : undefined}
                onClick={() => void openOrder(order.id)}
              >
                <span>{order.name}</span>
                {order.type && <small>{order.type}</small>}
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {selectedId && detail && (
        <div className={styles.editor}>
          <div className={styles.editorHeader}>
            <div>
              <h3>{detail.revision.name}</h3>
              {detail.revision.description && (
                <p className={styles.muted} style={{ margin: "0.25rem 0 0" }}>
                  {detail.revision.description}
                </p>
              )}
              {detail.revision.continuity && (
                <Tag>{detail.revision.continuity}</Tag>
              )}
            </div>
            <div
              style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}
            >
              {editing && (
                <span>
                  {t("shelves:orderRevision", {
                    revision: detail.revision.number,
                  })}
                </span>
              )}
              {detail.order.canEdit && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setEditing((v) => !v)}
                >
                  {editing
                    ? t("universes:order.readingView")
                    : t("universes:order.editOrder")}
                </Button>
              )}
            </div>
          </div>
          {progressSummary && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.4rem",
                marginBottom: "0.75rem",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  gap: "0.5rem",
                }}
              >
                <span>
                  {t("universes:order.progressSummary", {
                    completed: progressSummary.completedRequiredEntries,
                    required: progressSummary.requiredEntries,
                    percent: progressSummary.percentComplete,
                  })}
                </span>
                {progressSummary.nextEntry && (
                  <span>
                    {t("universes:order.nextUp", {
                      title: progressSummary.nextEntry.title,
                    })}{" "}
                    {progressSummary.nextEntry.href && (
                      <Link to={progressSummary.nextEntry.href}>
                        {t("universes:order.continueNext")}
                      </Link>
                    )}
                  </span>
                )}
              </div>
              <ProgressBar
                value={progressSummary.percentComplete}
                label={detail.revision.name}
              />
            </div>
          )}
          {detail.page && detail.page.totalEntries > PAGE_LIMIT && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "0.5rem",
                marginBottom: "0.5rem",
                flexWrap: "wrap",
              }}
            >
              <span>
                {t("universes:order.pageIndicator", {
                  from: pageOffset + 1,
                  to: Math.min(
                    pageOffset + detail.entries.length,
                    detail.page.totalEntries,
                  ),
                  total: detail.page.totalEntries,
                })}
              </span>
              <Button
                type="button"
                size="sm"
                disabled={pageOffset === 0 || busy}
                onClick={() =>
                  void openOrder(
                    detail.order.id,
                    Math.max(0, pageOffset - PAGE_LIMIT),
                  )
                }
              >
                {t("universes:order.previousPage")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={
                  pageOffset + PAGE_LIMIT >= detail.page.totalEntries || busy
                }
                onClick={() =>
                  void openOrder(detail.order.id, pageOffset + PAGE_LIMIT)
                }
              >
                {t("universes:order.nextPage")}
              </Button>
            </div>
          )}
          {!editing ? (
            (() => {
              type Bucket =
                | { kind: "single"; entry: OrderEntry; index: number }
                | {
                    kind: "group";
                    id: string;
                    name: string;
                    mode: string;
                    items: Array<{ entry: OrderEntry; index: number }>;
                  };
              const buckets: Bucket[] = [];
              for (let idx = 0; idx < detail.entries.length; idx++) {
                const entry = detail.entries[idx]!;
                if (entry.group) {
                  const last = buckets.at(-1);
                  if (
                    last &&
                    last.kind === "group" &&
                    last.id === entry.group.id
                  ) {
                    last.items.push({ entry, index: idx });
                  } else {
                    buckets.push({
                      kind: "group",
                      id: entry.group.id,
                      name: entry.group.name,
                      mode: entry.group.mode,
                      items: [{ entry, index: idx }],
                    });
                  }
                } else {
                  buckets.push({ kind: "single", entry, index: idx });
                }
              }

              const renderConsumerEntry = (entry: OrderEntry, idx: number) => {
                const isCurrent =
                  progressSummary?.nextEntry?.entryId === entry.id;
                const status = entry.completion?.status ?? "unstarted";
                const isCompleted = status === "completed";
                const isSkipped = status === "skipped";
                return (
                  <li
                    key={entry.id}
                    className={`${styles.consumerItem} ${
                      isCurrent ? styles.consumerItemCurrent : ""
                    } ${isSkipped ? styles.consumerItemSkipped : ""}`}
                  >
                    <Checkbox
                      isSelected={isCompleted}
                      isDisabled={busy}
                      aria-label={t("universes:order.markCompleteLabel", {
                        title: entry.title,
                      })}
                      onChange={(checked) =>
                        void updateEntryState(
                          entry.id,
                          checked ? "completed" : "none",
                        )
                      }
                    />
                    <span className={styles.consumerIndex}>
                      {pageOffset + idx + 1}
                    </span>
                    <div className={styles.consumerThumb}>
                      <MediaTypeIcon subjectType={entry.domain} size="sm" />
                    </div>
                    <div className={styles.consumerBody}>
                      <div className={styles.consumerTitleRow}>
                        {entry.completion?.href ? (
                          <Link
                            to={entry.completion.href}
                            className={styles.consumerTitle}
                          >
                            {entry.title}
                          </Link>
                        ) : (
                          <span className={styles.consumerTitle}>
                            {entry.title}
                          </span>
                        )}
                        {isCurrent && (
                          <Tag role="accent">
                            {t("universes:order.currentBadge")}
                          </Tag>
                        )}
                      </div>
                      <span className={styles.consumerMeta}>
                        {[
                          entry.creator,
                          entry.releaseYear,
                          entry.seasonNumber != null
                            ? `S${entry.seasonNumber}`
                            : null,
                          entry.episodeNumber != null
                            ? `E${entry.episodeNumber}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      <OrderEntryState entry={entry} />
                      {entry.note && (
                        <details className={styles.consumerNoteDetails}>
                          <summary>{t("universes:order.curatorNote")}</summary>
                          <p className={styles.consumerNote}>{entry.note}</p>
                        </details>
                      )}
                    </div>
                    <div className={styles.consumerRowActions}>
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() =>
                          void updateEntryState(
                            entry.id,
                            isSkipped ? "none" : "skipped",
                          )
                        }
                      >
                        {isSkipped
                          ? t("universes:order.undoSkipAction")
                          : t("universes:order.skipAction")}
                      </Button>
                    </div>
                  </li>
                );
              };

              return (
                <ol className={styles.consumerList}>
                  {buckets.map((bucket) => {
                    if (bucket.kind === "single") {
                      return renderConsumerEntry(bucket.entry, bucket.index);
                    }
                    const completedInGroup = bucket.items.filter(
                      (i) => i.entry.completion?.status === "completed",
                    ).length;
                    const groupEntryIds = bucket.items.map((i) => i.entry.id);
                    const allGroupDone =
                      completedInGroup === bucket.items.length;
                    return (
                      <li key={`grp-${bucket.id}-${bucket.items[0]?.index}`}>
                        <details open className={styles.consumerGroup}>
                          <summary className={styles.consumerGroupSummary}>
                            <span>
                              <strong>{bucket.name}</strong>{" "}
                              <small className={styles.muted}>
                                ({bucket.mode})
                              </small>
                            </span>
                            <span
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "0.5rem",
                              }}
                            >
                              <span className={styles.muted}>
                                {completedInGroup} / {bucket.items.length}
                              </span>
                              <Button
                                type="button"
                                size="sm"
                                disabled={busy}
                                onClick={(e) => {
                                  e.preventDefault();
                                  void updateBulkState(
                                    groupEntryIds,
                                    allGroupDone ? "none" : "completed",
                                  );
                                }}
                              >
                                {allGroupDone
                                  ? t("universes:order.clearSection")
                                  : t("universes:order.completeSection")}
                              </Button>
                            </span>
                          </summary>
                          <ol className={styles.consumerList}>
                            {bucket.items.map((item) =>
                              renderConsumerEntry(item.entry, item.index),
                            )}
                          </ol>
                        </details>
                      </li>
                    );
                  })}
                </ol>
              );
            })()
          ) : (
            <>
              <nav
                className={styles.modes}
                role="tablist"
                aria-label={t("orderEditorModes")}
              >
                {(["visual", "text", "yaml"] as const).map((editorMode) => (
                  <button
                    key={editorMode}
                    type="button"
                    role="tab"
                    aria-selected={mode === editorMode}
                    className={
                      mode === editorMode ? styles.modeActive : styles.mode
                    }
                    onClick={() => void changeMode(editorMode)}
                  >
                    {t(`orderEditor.${editorMode}`)}
                  </button>
                ))}
              </nav>

              {mode === "visual" && (
                <div className={styles.entries}>
                  {detail.order.canEdit && (
                    <section className={styles.searchSection}>
                      <form
                        className={styles.searchForm}
                        onSubmit={(event) => void searchMedia(event)}
                      >
                        <label htmlFor="order-media-search">
                          {t("searchOrderMedia")}
                        </label>
                        <Input
                          id="order-media-search"
                          value={mediaQuery}
                          onChange={(event) =>
                            setMediaQuery(event.target.value)
                          }
                        />
                        <Button
                          type="submit"
                          disabled={busy || !mediaQuery.trim()}
                        >
                          {t("searchOrder")}
                        </Button>
                      </form>
                      {mediaResults.length > 0 && (
                        <ul className={styles.searchResults}>
                          {mediaResults.map((candidate) => (
                            <li key={`${candidate.type}:${candidate.id}`}>
                              <span>{candidate.title}</span>
                              <Button
                                type="button"
                                onClick={() => addSearchResult(candidate)}
                              >
                                {t("addToOrder")}
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  )}
                  {draft.map((entry, index) => (
                    <fieldset
                      className={styles.entry}
                      key={entry.id ?? `new-${index}`}
                    >
                      <legend>{t("orderEntry", { number: index + 1 })}</legend>
                      <OrderEntryState
                        entry={
                          entry.id
                            ? detail.entries.find(
                                (saved) => saved.id === entry.id,
                              )
                            : undefined
                        }
                      />
                      <label>
                        {t("orderEntryTitle")}
                        <Input
                          value={entry.title}
                          maxLength={500}
                          disabled={!detail.order.canEdit}
                          onChange={(event) =>
                            updateEntry(index, { title: event.target.value })
                          }
                        />
                      </label>
                      <label>
                        {t("orderEntryCreator")}
                        <Input
                          value={entry.creator ?? ""}
                          maxLength={300}
                          disabled={!detail.order.canEdit}
                          onChange={(event) =>
                            updateEntry(index, {
                              creator: event.target.value || undefined,
                            })
                          }
                        />
                      </label>
                      <div className={styles.entryMeta}>
                        <label>
                          {t("orderEntryDomain")}
                          <Select
                            value={entry.domain ?? ""}
                            disabled={!detail.order.canEdit}
                            onChange={(event) =>
                              updateEntry(index, {
                                domain: WORK_SUBJECT_TYPES.find(
                                  (domain) => domain === event.target.value,
                                ),
                              })
                            }
                          >
                            <option value="">{t("orderDomainAny")}</option>
                            {WORK_SUBJECT_TYPES.map((domain) => (
                              <option key={domain} value={domain}>
                                {t(`orderDomains.${domain}`)}
                              </option>
                            ))}
                          </Select>
                        </label>
                        <label>
                          {t("orderEntryYear")}
                          <Input
                            type="number"
                            min={1}
                            max={9999}
                            disabled={!detail.order.canEdit}
                            value={entry.releaseYear ?? ""}
                            onChange={(event) =>
                              updateEntry(index, {
                                releaseYear: event.target.value
                                  ? Number(event.target.value)
                                  : undefined,
                              })
                            }
                          />
                        </label>
                      </div>
                      {entry.domain === "tv_episode" && (
                        <div className={styles.entryMeta}>
                          <label>
                            {t("orderSeasonNumber")}
                            <Input
                              type="number"
                              min={1}
                              max={999}
                              disabled={!detail.order.canEdit}
                              value={entry.seasonNumber ?? ""}
                              onChange={(event) =>
                                updateEntry(index, {
                                  seasonNumber: event.target.value
                                    ? Number(event.target.value)
                                    : undefined,
                                })
                              }
                            />
                          </label>
                          <label>
                            {t("orderEpisodeNumber")}
                            <Input
                              type="number"
                              min={1}
                              max={9999}
                              disabled={!detail.order.canEdit}
                              value={entry.episodeNumber ?? ""}
                              onChange={(event) =>
                                updateEntry(index, {
                                  episodeNumber: event.target.value
                                    ? Number(event.target.value)
                                    : undefined,
                                })
                              }
                            />
                          </label>
                        </div>
                      )}
                      <label>
                        {t("orderEntryNote")}
                        <Input
                          value={entry.note ?? ""}
                          maxLength={4000}
                          disabled={!detail.order.canEdit}
                          onChange={(event) =>
                            updateEntry(index, {
                              note: event.target.value || undefined,
                            })
                          }
                        />
                      </label>
                      <label className={styles.optional}>
                        <input
                          type="checkbox"
                          checked={entry.optional ?? false}
                          disabled={!detail.order.canEdit}
                          onChange={(event) =>
                            updateEntry(index, {
                              optional: event.target.checked,
                            })
                          }
                        />
                        {t("optionalOrderEntry")}
                      </label>
                      <div className={styles.entryActions}>
                        <Button
                          type="button"
                          disabled={!detail.order.canEdit || index === 0}
                          onClick={() => moveEntry(index, -1)}
                        >
                          {t("moveOrderEntryUp")}
                        </Button>
                        <Button
                          type="button"
                          disabled={
                            !detail.order.canEdit || index === draft.length - 1
                          }
                          onClick={() => moveEntry(index, 1)}
                        >
                          {t("moveOrderEntryDown")}
                        </Button>
                        <Button
                          type="button"
                          disabled={!detail.order.canEdit}
                          onClick={() =>
                            setDraft((current) =>
                              current.filter((_, i) => i !== index),
                            )
                          }
                        >
                          {t("removeOrderEntry")}
                        </Button>
                      </div>
                      {matchPreview
                        .filter((match) => match.entryId === entry.id)
                        .map((match) => (
                          <div
                            className={styles.matchState}
                            key={match.entryId}
                          >
                            <strong>{t(`orderMatch.${match.state}`)}</strong>
                            {match.candidates.length === 0 && (
                              <span>{t("noAccessibleOrderMatch")}</span>
                            )}
                            {match.candidates.map((candidate) => (
                              <Button
                                key={`${candidate.type}:${candidate.id}`}
                                type="button"
                                disabled={!detail.order.canEdit || busy}
                                onClick={() =>
                                  void resolveMatch(match.entryId, candidate)
                                }
                              >
                                {t("linkOrderMedia", {
                                  title: candidate.title,
                                })}
                              </Button>
                            ))}
                          </div>
                        ))}
                    </fieldset>
                  ))}
                  {detail.order.canEdit && (
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => void findMatches()}
                    >
                      {t("findOrderMatches")}
                    </Button>
                  )}
                  <Button
                    type="button"
                    disabled={!detail.order.canEdit}
                    onClick={() =>
                      setDraft((current) => [
                        ...current,
                        {
                          title: "",
                          optional: false,
                          identifiers: [],
                          alternatives: [],
                        },
                      ])
                    }
                  >
                    {t("addOrderEntry")}
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={!detail.order.canEdit || busy}
                    onClick={() => void saveEntries()}
                  >
                    {t("saveOrder")}
                  </Button>
                </div>
              )}

              {mode === "text" && (
                <div className={styles.editorContent}>
                  <label htmlFor="order-plain-text">
                    {t("plainTextEditor")}
                  </label>
                  <TextArea
                    id="order-plain-text"
                    className={styles.textarea}
                    value={textDraft}
                    readOnly={!detail.order.canEdit}
                    onChange={(event) => {
                      setTextDraft(event.target.value);
                      setTextDirty(true);
                    }}
                  />
                  {textIssues.map((issue) => (
                    <p className={styles.error} key={issue}>
                      {issue}
                    </p>
                  ))}
                  <div className={styles.entryActions}>
                    <Button
                      type="button"
                      disabled={!detail.order.canEdit}
                      onClick={applyText}
                    >
                      {t("previewPlainText")}
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      disabled={!detail.order.canEdit || busy}
                      onClick={() => void saveEntries()}
                    >
                      {t("saveOrder")}
                    </Button>
                  </div>
                </div>
              )}

              {mode === "yaml" && (
                <div className={styles.editorContent}>
                  <label htmlFor="order-yaml">{t("yamlEditor")}</label>
                  <TextArea
                    id="order-yaml"
                    className={`${styles.textarea} ${styles.yaml}`}
                    value={yamlDraft}
                    readOnly={!detail.order.canEdit}
                    onChange={(event) => {
                      setYamlDraft(event.target.value);
                      setYamlDirty(true);
                      setPreview([]);
                    }}
                  />
                  <div className={styles.entryActions}>
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => void previewYaml()}
                    >
                      {t("previewYaml")}
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      disabled={!detail.order.canEdit || busy}
                      onClick={() => void saveYaml()}
                    >
                      {t("saveOrder")}
                    </Button>
                  </div>
                  {preview.length > 0 && (
                    <ul
                      className={styles.previewList}
                      aria-label={t("orderMatchPreview")}
                    >
                      {preview.map(({ title, position, match }) => (
                        <li key={`${position}-${match.entryId}`}>
                          <span>{title}</span>
                          <strong>{t(`orderMatch.${match.state}`)}</strong>
                          {match.candidates.length > 1 && (
                            <small>
                              {t("ambiguousOrderMatches", {
                                count: match.candidates.length,
                              })}
                            </small>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
