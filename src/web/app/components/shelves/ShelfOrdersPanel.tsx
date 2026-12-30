import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type {
  OrderAssociation,
  OrderDetail,
  OrderEntry,
  OrderEntryInput,
  OrderPublic,
  OrderResolutionPreview,
} from "@shared/orders";
import { WORK_SUBJECT_TYPES } from "@shared/subject";
import { formatPlainTextOrder, parsePlainTextOrder } from "@shared/orders-text";
import { api, apiText } from "../../api";
import { Button, Input, Select, TextArea } from "../../../components/primitives";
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
  const { t } = useTranslation("shelves");
  if (!entry) return null;
  if (entry.resolution.state === "unavailable") return <p className={styles.entryState}>{t("orderComicUnavailable")}</p>;
  if (entry.resolution.state !== "resolved") return <p className={styles.entryState}>{t("orderComicUnresolved")}</p>;
  if (entry.resolution.subjectType !== "comic") return null;
  const reading = entry.readingState;
  const stateLabel = reading?.direct
    ? "orderComicReadDirectly"
    : reading?.derived
      ? "orderComicReadThroughCollection"
      : reading?.partial
        ? "orderComicPartialCoverage"
        : "orderComicUnread";
  const availability = reading?.digital
    ? null
    : reading?.physical
      ? "orderComicPhysicalOnly"
      : reading?.external
        ? "orderComicExternalOnly"
        : "orderComicUnavailableDigitally";
  return <p className={styles.entryState}>{t(stateLabel)}{availability ? ` · ${t(availability)}` : ""}</p>;
}

export function ShelfOrdersPanel({
  shelfId,
  canCreate,
}: {
  shelfId: string;
  canCreate: boolean;
}) {
  const { t } = useTranslation("shelves");
  const [orders, setOrders] = useState<OrderListItem[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<OrderDetail | null>(null);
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
    async (orderId: string) => {
      setSelectedId(orderId);
      setDetail(null);
      setError("");
      setNotice("");
      try {
        const response = await api<{ data: OrderDetail }>(`/orders/${orderId}`);
        setDetail(response.data);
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
          caught instanceof Error ? caught.message : t("orderLoadError"),
        );
      }
    },
    [t],
  );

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
          <Button type="button" onClick={() => setCreating((value) => !value)}>
            {t("createOrder")}
          </Button>
        )}
      </div>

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
      ) : (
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
                <small>
                  {t("orderRevision", { revision: order.currentRevision })}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selectedId && detail && (
        <div className={styles.editor}>
          <div className={styles.editorHeader}>
            <h3>{detail.revision.name}</h3>
            <span>
              {t("orderRevision", { revision: detail.revision.number })}
            </span>
          </div>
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
                      onChange={(event) => setMediaQuery(event.target.value)}
                    />
                    <Button type="submit" disabled={busy || !mediaQuery.trim()}>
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
                  <OrderEntryState entry={entry.id ? detail.entries.find((saved) => saved.id === entry.id) : undefined} />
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
                        updateEntry(index, { optional: event.target.checked })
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
                      <div className={styles.matchState} key={match.entryId}>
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
                            {t("linkOrderMedia", { title: candidate.title })}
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
              <label htmlFor="order-plain-text">{t("plainTextEditor")}</label>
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
        </div>
      )}
    </section>
  );
}
