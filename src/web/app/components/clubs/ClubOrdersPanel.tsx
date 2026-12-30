import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type {
  OrderDetail,
  OrderProgressSummary,
  OrderPublic,
} from "@shared/orders";
import { api, formatApiError } from "../../api";
import { Button, Select } from "../../../components/primitives";
import { EmptyState, LoadingState } from "../../../components/states";
import {
  Badge,
  ConfirmDialog,
  FormField,
  Notice,
  Tag,
} from "../../../components/ui";
import { ProgressBar } from "../../../components/ui/ProgressBar";
import styles from "./clubs.module.css";

interface ClubOrdersPanelProps {
  clubId: string;
  canManage: boolean;
}

export function ClubOrdersPanel({ clubId, canManage }: ClubOrdersPanelProps) {
  const { t } = useTranslation("clubs");
  const [clubOrders, setClubOrders] = useState<OrderPublic[]>([]);
  const [accessibleOrders, setAccessibleOrders] = useState<OrderPublic[]>([]);
  const [progressMap, setProgressMap] = useState<
    Record<string, OrderProgressSummary>
  >({});
  const [expandedOrder, setExpandedOrder] = useState<OrderDetail | null>(null);
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [unlinkTarget, setUnlinkTarget] = useState<OrderPublic | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [clubRes, allRes] = await Promise.all([
        api<{ data: Array<{ order: OrderPublic }> }>(
          `/orders?clubId=${clubId}`,
        ),
        canManage
          ? api<{ data: Array<{ order: OrderPublic }> }>("/orders")
          : Promise.resolve({ data: [] as Array<{ order: OrderPublic }> }),
      ]);
      const clubOrderList = clubRes.data.map((item) => item.order);
      setClubOrders(clubOrderList);
      setAccessibleOrders(allRes.data.map((item) => item.order));

      const summaries = await Promise.all(
        clubOrderList.slice(0, 10).map(async (order) => {
          try {
            const p = await api<{ data: OrderProgressSummary }>(
              `/orders/${order.id}/progress`,
            );
            return [order.id, p.data] as const;
          } catch {
            return null;
          }
        }),
      );
      const nextMap: Record<string, OrderProgressSummary> = {};
      for (const entry of summaries) {
        if (entry) nextMap[entry[0]] = entry[1];
      }
      setProgressMap(nextMap);
    } catch (err) {
      setError(
        formatApiError(
          err,
          t("ordersLoadError", { defaultValue: "Could not load club orders." }),
        ),
      );
    } finally {
      setLoading(false);
    }
  }, [clubId, canManage, t]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleLink(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedOrderId) return;
    setBusy(true);
    setError("");
    try {
      await api(`/orders/${selectedOrderId}/associations`, {
        method: "POST",
        body: JSON.stringify({ clubId }),
      });
      setSelectedOrderId("");
      await load();
    } catch (err) {
      setError(
        formatApiError(
          err,
          t("ordersLinkError", { defaultValue: "Could not link order." }),
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlink(orderId: string) {
    setBusy(true);
    try {
      await api(`/orders/${orderId}/associations`, {
        method: "DELETE",
        body: JSON.stringify({ clubId }),
      });
      if (expandedOrder?.order.id === orderId) setExpandedOrder(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function toggleDetail(orderId: string) {
    if (expandedOrder?.order.id === orderId) {
      setExpandedOrder(null);
      return;
    }
    const res = await api<{ data: OrderDetail }>(
      `/orders/${orderId}?offset=0&limit=50`,
    );
    setExpandedOrder(res.data);
  }

  if (loading) return <LoadingState />;

  const linkedIds = new Set(clubOrders.map((o) => o.id));
  const linkable = accessibleOrders.filter((o) => !linkedIds.has(o.id));

  return (
    <section className={styles.section} aria-labelledby="club-orders-title">
      <h2 id="club-orders-title" className={styles.sectionTitle}>
        {t("ordersTitle", { defaultValue: "Shared Orders" })}
      </h2>
      <p className={styles.sectionDescription}>
        {t("ordersHelp", {
          defaultValue:
            "Orders track canonical reading/watch sequences with pinned schedule revisions. Personal Order completion stays separate from Club check-ins.",
        })}
      </p>

      {error && <Notice tone="danger">{error}</Notice>}

      {clubOrders.length === 0 ? (
        <EmptyState
          title={t("ordersEmpty", { defaultValue: "No orders linked yet" })}
          detail={t("ordersEmptyHelp", {
            defaultValue:
              "Link an existing Order to track series progression or pin schedules to a specific revision.",
          })}
        />
      ) : (
        <ul className={styles.list}>
          {clubOrders.map((order) => {
            const summary = progressMap[order.id];
            const isExpanded = expandedOrder?.order.id === order.id;
            return (
              <li key={order.id} className={styles.listItem}>
                <div className={styles.listRow}>
                  <div className={styles.listRowBody}>
                    <div
                      style={{
                        display: "flex",
                        gap: "var(--space-2)",
                        flexWrap: "wrap",
                        alignItems: "center",
                      }}
                    >
                      <strong>{order.name}</strong>
                      <Tag>{order.type}</Tag>
                      <Badge>Rev #{order.currentRevision}</Badge>
                    </div>
                    {order.description && (
                      <p style={{ margin: 0 }}>{order.description}</p>
                    )}
                    {summary && (
                      <div style={{ display: "grid", gap: "var(--space-1)" }}>
                        <ProgressBar
                          value={summary.percentComplete}
                          label={order.name}
                        />
                        <span className={styles.workMeta}>
                          {t("ordersProgressSummary", {
                            defaultValue:
                              "{{completed}} of {{total}} required completed ({{percent}}%)",
                            completed: summary.completedRequiredEntries,
                            total: summary.requiredEntries,
                            percent: summary.percentComplete,
                          })}
                        </span>
                        {summary.nextEntry && (
                          <span>
                            {t("ordersNextUp", {
                              defaultValue: "Your next entry:",
                            })}{" "}
                            {summary.nextEntry.href ? (
                              <Link to={summary.nextEntry.href}>
                                {summary.nextEntry.title}
                              </Link>
                            ) : (
                              summary.nextEntry.title
                            )}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div
                    style={{
                      display: "flex",
                      gap: "var(--space-2)",
                      flexWrap: "wrap",
                    }}
                  >
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void toggleDetail(order.id)}
                    >
                      {isExpanded
                        ? t("hideEntries", { defaultValue: "Hide entries" })
                        : t("viewEntries", { defaultValue: "View entries" })}
                    </Button>
                    {canManage && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={busy}
                        onClick={() => setUnlinkTarget(order)}
                      >
                        {t("unlink", { defaultValue: "Unlink" })}
                      </Button>
                    )}
                  </div>
                </div>
                {isExpanded && expandedOrder && (
                  <ol
                    style={{
                      marginTop: "var(--space-3)",
                      paddingLeft: "var(--space-5)",
                      display: "grid",
                      gap: "var(--space-1)",
                    }}
                  >
                    {expandedOrder.entries.map((entry) => (
                      <li key={entry.id}>
                        <span>{entry.title}</span>{" "}
                        {entry.optional && (
                          <Tag>
                            {t("optional", { defaultValue: "Optional" })}
                          </Tag>
                        )}{" "}
                        {entry.completion?.status === "completed" && (
                          <Badge>
                            {t("completed", { defaultValue: "Completed" })}
                          </Badge>
                        )}
                      </li>
                    ))}
                  </ol>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canManage && linkable.length > 0 && (
        <form
          className={styles.shelfActionForm}
          onSubmit={(e) => void handleLink(e)}
        >
          <FormField
            label={t("ordersLinkExisting", {
              defaultValue: "Link an existing Order",
            })}
            htmlFor="club-order-link"
          >
            <Select
              id="club-order-link"
              value={selectedOrderId}
              onChange={(e) => setSelectedOrderId(e.target.value)}
            >
              <option value="">
                {t("ordersChoose", { defaultValue: "Select an Order..." })}
              </option>
              {linkable.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} (Rev #{o.currentRevision})
                </option>
              ))}
            </Select>
          </FormField>
          <Button type="submit" disabled={busy || !selectedOrderId}>
            {t("ordersLinkAction", { defaultValue: "Link Order" })}
          </Button>
        </form>
      )}

      <ConfirmDialog
        open={unlinkTarget !== null}
        onOpenChange={(open) => {
          if (!open) setUnlinkTarget(null);
        }}
        title={t("unlinkOrderTitle", { defaultValue: "Unlink Order" })}
        description={t("unlinkOrderConfirm", {
          defaultValue:
            "Remove this Order link from the club? Existing pinned schedules and the Order itself remain intact.",
        })}
        confirmLabel={t("unlink", { defaultValue: "Unlink" })}
        onConfirm={() => {
          if (unlinkTarget) void handleUnlink(unlinkTarget.id);
          setUnlinkTarget(null);
        }}
      />
    </section>
  );
}
