import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import { Tab, TabList, TabPanel, Tabs } from "../../components/ui/Tabs";
import type {
  ShelfDetail,
  ShelfMembershipFilter,
  ShelfPublic,
  ShelfWorkSummary,
} from "@shared/shelves";
import { api } from "../api";
import { EmptyState, LoadingState } from "../../components/states";
import { SortableShelfGrid } from "../../components/shelves/SortableShelfGrid";
import { ShelfDropZone } from "../../components/shelves/ShelfDropPanel";
import { ShelfVisibilityIndicator } from "../../components/shelves/ShelfVisibilityIndicator";
import { ShelfOrdersPanel } from "../components/shelves/ShelfOrdersPanel";
import { ShelfArtworkView } from "../../components/shelves/ShelfArtworkView";
import { ShelfArtworkEditor } from "../../components/shelves/ShelfArtworkEditor";
import shelfStyles from "../../components/shelves/shelves.module.css";
import { Button, Select } from "../../components/primitives";
import { Tag } from "../../components/ui";
import { ShelfCloneDialog } from "../../components/shelves/ShelfCloneDialog";
import {
  LibraryLayoutControl,
  LibraryToolbar,
} from "../../components/ui/LibraryToolbar";
import pageStyles from "./pages.module.css";

export function ShelfDetailPage({
  universe = false,
  embedded = false,
}: {
  universe?: boolean;
  embedded?: boolean;
}) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { t } = useTranslation(["shelves", "books"]);
  const [detail, setDetail] = useState<ShelfDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [tab, setTab] = useState<"items" | "orders">(
    searchParams.get("tab") === "orders" ? "orders" : "items",
  );
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [membershipView, setMembershipView] =
    useState<ShelfMembershipFilter>("all");
  const [mirrorBusy, setMirrorBusy] = useState(false);
  const [shelfOptions, setShelfOptions] = useState<ShelfPublic[]>([]);
  const [childToAttach, setChildToAttach] = useState("");
  const [moveTargets, setMoveTargets] = useState<Record<string, string>>({});
  const [hierarchyError, setHierarchyError] = useState(false);
  const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
  const [bulkError, setBulkError] = useState(false);
  const requestContext = useRef("");
  const pageGeneration = useRef(0);
  const pendingPages = useRef(new Set<string>());
  requestContext.current = `${id ?? ""}:${membershipView}`;

  const load = useCallback(
    (cursor?: string) => {
      if (!id) return;
      const context = `${id}:${membershipView}`;
      const generation = cursor
        ? pageGeneration.current
        : ++pageGeneration.current;
      const pendingKey = `${context}:${generation}:${cursor ?? "first"}`;
      if (pendingPages.current.has(pendingKey)) return;
      pendingPages.current.add(pendingKey);
      if (!cursor) setLoading(true);
      setError(false);
      const query = new URLSearchParams({ limit: "50" });
      if (membershipView !== "all") query.set("source", membershipView);
      if (cursor) query.set("cursor", cursor);
      void api<{ data: ShelfDetail }>(`/shelves/${id}?${query}`)
        .then((r) => {
          if (
            requestContext.current !== context ||
            pageGeneration.current !== generation
          )
            return;
          setDetail((current) =>
            cursor && current
              ? { ...r.data, items: [...current.items, ...r.data.items] }
              : r.data,
          );
        })
        .catch(() => {
          if (
            requestContext.current === context &&
            pageGeneration.current === generation
          )
            setError(true);
        })
        .finally(() => {
          pendingPages.current.delete(pendingKey);
          if (
            requestContext.current === context &&
            pageGeneration.current === generation
          )
            setLoading(false);
        });
    },
    [id, membershipView],
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!id) return;
    if (!detail?.canEdit) {
      setShelfOptions([]);
      return;
    }
    void api<{ data: ShelfPublic[] }>(`/shelves/${id}/hierarchy/candidates`)
      .then((response) => setShelfOptions(response.data))
      .catch(() => setShelfOptions([]));
  }, [id, detail?.canEdit]);

  async function changeHierarchy(url: string, init: RequestInit) {
    setHierarchyError(false);
    try {
      await api(url, init);
      load();
    } catch {
      setHierarchyError(true);
    }
  }

  async function mutateSelected(action: "remove" | "exclude") {
    if (!id || !detail) return;
    const items = detail.items
      .filter((item) =>
        selectedItems.has(`${item.subjectType}:${item.subjectId}`),
      )
      .map(({ subjectType, subjectId }) => ({ subjectType, subjectId }));
    setBulkError(false);
    try {
      await api(`/shelves/${id}/items/bulk`, {
        method: "POST",
        body: JSON.stringify({ action, items }),
      });
      setSelectedItems(new Set());
      load();
    } catch {
      setBulkError(true);
    }
  }

  if (loading) return <LoadingState />;
  if (
    error ||
    !detail ||
    !id ||
    (universe && detail.shelf.kind !== "universe")
  ) {
    return (
      <EmptyState titleKey="notFound" ns="shelves" detailKey="backToShelves" />
    );
  }

  const hasResolvableItems = detail.items.some(
    (item) =>
      item.book ??
      (item.subjectType === "movie" &&
      item.work != null &&
      "directors" in item.work
        ? item.work
        : null) ??
      (isShelfCardSummary(item.subjectType, item.work) ? item.work : null),
  );
  const unresolvedItemCount = detail.items.filter(
    (item) =>
      !item.book &&
      !(
        item.subjectType === "movie" &&
        item.work != null &&
        "directors" in item.work
      ) &&
      !isShelfCardSummary(item.subjectType, item.work),
  ).length;

  const isMirror = Boolean(detail.shelf.mirror);
  const canEditSource = detail.canEdit && !isMirror;

  async function createMirror() {
    if (!id) return;
    setMirrorBusy(true);
    try {
      const res = await api<{ data: { id: string } }>(`/shelves/${id}/mirror`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      navigate(`/shelves/${res.data.id}`);
    } finally {
      setMirrorBusy(false);
    }
  }

  async function convertMirrorToClone() {
    if (!id) return;
    setMirrorBusy(true);
    try {
      const res = await api<{ data: { id: string; kind?: string } }>(
        `/shelves/${id}/mirror/convert-to-clone`,
        { method: "POST", body: JSON.stringify({}) },
      );
      navigate(
        res.data.kind === "universe"
          ? `/universes/${res.data.id}`
          : `/shelves/${res.data.id}`,
      );
    } finally {
      setMirrorBusy(false);
    }
  }

  async function unlinkMirror() {
    if (!id) return;
    setMirrorBusy(true);
    try {
      await api(`/shelves/${id}`, { method: "DELETE" });
      navigate("/shelves");
    } finally {
      setMirrorBusy(false);
    }
  }

  return (
    <ShelfDropZone shelfId={id} className={pageStyles.page}>
      {!embedded && (
        <>
          <p>
            <Link to={universe ? "/universes" : "/shelves"}>
              {t(
                universe ? "shelves:backToUniverses" : "shelves:backToShelves",
              )}
            </Link>
          </p>
          <h1>
            <ShelfArtworkView
              shelf={detail.shelf}
              className={shelfStyles.shelfDetailArtwork}
            />
            {detail.shelf.name}
            <ShelfVisibilityIndicator
              visibility={detail.shelf.visibility}
              canEdit={detail.canEdit}
              isOwner={detail.shelf.isOwner}
            />
            {detail.shelf.mirror && (
              <Tag
                role={
                  detail.shelf.mirror.sourceAvailable ? "accent" : "warning"
                }
                variant="soft"
              >
                {detail.shelf.mirror.sourceAvailable
                  ? t("shelves:liveMirrorBadge", {
                      defaultValue: "Live mirror",
                    })
                  : t("shelves:mirrorUnavailableBadge", {
                      defaultValue: "Unavailable mirror",
                    })}
              </Tag>
            )}
          </h1>
          {detail.shelf.mirror && (
            <p role="status" className={pageStyles.lead}>
              {detail.shelf.mirror.sourceAvailable &&
              detail.shelf.mirror.sourceShelfId ? (
                <>
                  {t("shelves:mirroringSource", {
                    defaultValue: "Live read-only mirror of",
                  })}{" "}
                  <Link to={`/shelves/${detail.shelf.mirror.sourceShelfId}`}>
                    {detail.shelf.mirror.sourceName}
                  </Link>
                  .
                </>
              ) : (
                t("shelves:mirrorSourceUnavailable", {
                  defaultValue:
                    "The source shelf is no longer available or your access was revoked.",
                })
              )}
            </p>
          )}
          {detail.shelf.description && (
            <p className={pageStyles.lead}>{detail.shelf.description}</p>
          )}
          <p className={pageStyles.lead}>
            {universe ? `${t("shelves:collection")} · ` : ""}
            {t("shelves:itemCount", {
              count: detail.page?.total ?? detail.items.length,
            })}{" "}
            · {t(`shelves:scopes.${detail.shelf.scope}`)}
          </p>
        </>
      )}
      <div className={pageStyles.shelfActions}>
        {canEditSource && (
          <Link to={`/shelves/${id}/edit`}>
            <Button>{t("shelves:editShelf")}</Button>
          </Link>
        )}
        {detail.canEdit && (
          <ShelfArtworkEditor shelf={detail.shelf} onSaved={load} />
        )}
        {!isMirror && (
          <>
            <ShelfCloneDialog shelfId={id} shelfName={detail.shelf.name} />
            <Button
              type="button"
              disabled={mirrorBusy}
              onClick={() => void createMirror()}
            >
              {t("shelves:createMirror", {
                defaultValue: "Create live mirror",
              })}
            </Button>
          </>
        )}
        {isMirror && detail.canEdit && (
          <>
            {detail.shelf.mirror?.sourceAvailable && (
              <Button
                type="button"
                variant="primary"
                disabled={mirrorBusy}
                onClick={() => void convertMirrorToClone()}
              >
                {t("shelves:convertToClone", {
                  defaultValue: "Convert to independent clone",
                })}
              </Button>
            )}
            <Button
              type="button"
              disabled={mirrorBusy}
              onClick={() => void unlinkMirror()}
            >
              {t("shelves:unlinkMirror", { defaultValue: "Unlink mirror" })}
            </Button>
          </>
        )}
      </div>

      <section aria-labelledby="shelf-hierarchy-title">
        <h2 id="shelf-hierarchy-title">
          {t("shelves:hierarchyTitle", { defaultValue: "Related shelves" })}
        </h2>
        {hierarchyError && (
          <p role="alert">
            {t("shelves:hierarchyUpdateFailed", {
              defaultValue: "Could not update Shelf relationships.",
            })}
          </p>
        )}
        {detail.hierarchy.parents.length > 0 && (
          <div>
            <h3>
              {t("shelves:parentShelves", { defaultValue: "Parent shelves" })}
            </h3>
            <ul>
              {detail.hierarchy.parents.map(({ shelf: parent }) => (
                <li key={parent.id}>
                  <Link to={shelfHref(parent)}>{parent.name}</Link>
                </li>
              ))}
            </ul>
          </div>
        )}
        {detail.hierarchy.children.length > 0 && (
          <div>
            <h3>
              {t("shelves:childShelves", { defaultValue: "Child shelves" })}
            </h3>
            <ol>
              {detail.hierarchy.children.map(({ shelf: child }, index) => (
                <li key={child.id}>
                  <Link to={shelfHref(child)}>{child.name}</Link>
                  {canEditSource && (
                    <>
                      <Button
                        aria-label={t("shelves:moveChildUp", {
                          defaultValue: `Move ${child.name} up`,
                        })}
                        disabled={index === 0}
                        onClick={() => {
                          const next = [...detail.hierarchy.children];
                          [next[index - 1], next[index]] = [
                            next[index]!,
                            next[index - 1]!,
                          ];
                          void changeHierarchy(
                            `/shelves/${id}/children/order`,
                            {
                              method: "PATCH",
                              body: JSON.stringify({
                                children: next.map((entry, sortOrder) => ({
                                  shelfId: entry.shelf.id,
                                  sortOrder,
                                })),
                              }),
                            },
                          );
                        }}
                      >
                        {t("shelves:moveUp", { defaultValue: "Up" })}
                      </Button>
                      <Button
                        aria-label={t("shelves:moveChildDown", {
                          defaultValue: `Move ${child.name} down`,
                        })}
                        disabled={
                          index === detail.hierarchy.children.length - 1
                        }
                        onClick={() => {
                          const next = [...detail.hierarchy.children];
                          [next[index], next[index + 1]] = [
                            next[index + 1]!,
                            next[index]!,
                          ];
                          void changeHierarchy(
                            `/shelves/${id}/children/order`,
                            {
                              method: "PATCH",
                              body: JSON.stringify({
                                children: next.map((entry, sortOrder) => ({
                                  shelfId: entry.shelf.id,
                                  sortOrder,
                                })),
                              }),
                            },
                          );
                        }}
                      >
                        {t("shelves:moveDown", { defaultValue: "Down" })}
                      </Button>
                      <Button
                        onClick={() =>
                          void changeHierarchy(
                            `/shelves/${id}/children/${child.id}`,
                            { method: "DELETE" },
                          )
                        }
                      >
                        {t("shelves:detachChild", { defaultValue: "Detach" })}
                      </Button>
                      <label>
                        {t("shelves:moveChildTo", {
                          defaultValue: "Move under",
                        })}
                        <Select
                          aria-label={t("shelves:moveChildToNamed", {
                            defaultValue: `Move ${child.name} under`,
                          })}
                          value={moveTargets[child.id] ?? ""}
                          onChange={(event) =>
                            setMoveTargets((current) => ({
                              ...current,
                              [child.id]: event.target.value,
                            }))
                          }
                        >
                          <option value="">
                            {t("shelves:chooseParent", {
                              defaultValue: "Choose a shelf",
                            })}
                          </option>
                          {shelfOptions
                            .filter(
                              (option) =>
                                option.id !== id && option.id !== child.id,
                            )
                            .map((option) => (
                              <option key={option.id} value={option.id}>
                                {option.name}
                              </option>
                            ))}
                        </Select>
                      </label>
                      <Button
                        disabled={!moveTargets[child.id]}
                        onClick={() =>
                          void changeHierarchy(
                            `/shelves/${id}/children/${child.id}/move`,
                            {
                              method: "POST",
                              body: JSON.stringify({
                                targetParentShelfId: moveTargets[child.id],
                              }),
                            },
                          )
                        }
                      >
                        {t("shelves:moveChild", { defaultValue: "Move" })}
                      </Button>
                    </>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
        {canEditSource && (
          <div>
            <label htmlFor="shelf-child-select">
              {t("shelves:attachChild", { defaultValue: "Attach child shelf" })}
            </label>
            <Select
              id="shelf-child-select"
              value={childToAttach}
              onChange={(event) => setChildToAttach(event.target.value)}
            >
              <option value="">
                {t("shelves:chooseChild", { defaultValue: "Choose a shelf" })}
              </option>
              {shelfOptions
                .filter(
                  (option) =>
                    option.id !== id &&
                    !detail.hierarchy.children.some(
                      ({ shelf }) => shelf.id === option.id,
                    ),
                )
                .map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
            </Select>
            <Button
              disabled={!childToAttach}
              onClick={() =>
                void changeHierarchy(`/shelves/${id}/children`, {
                  method: "POST",
                  body: JSON.stringify({ childShelfId: childToAttach }),
                }).then(() => {
                  setChildToAttach("");
                })
              }
            >
              {t("shelves:attach", { defaultValue: "Attach" })}
            </Button>
          </div>
        )}
      </section>

      <Tabs
        className={pageStyles.shelfTabs}
        selectedKey={tab}
        onSelectionChange={(key) => setTab(key as "items" | "orders")}
      >
        <TabList aria-label={t("shelves:shelfContentTabs")}>
          <Tab id="items">{t("shelves:shelfItemsTab")}</Tab>
          <Tab id="orders">{t("shelves:ordersTitle")}</Tab>
        </TabList>
        <TabPanel id="items">
          <Select
            aria-label={t("shelves:membershipSourceFilter", {
              defaultValue: "Membership source",
            })}
            value={membershipView}
            onChange={(event) =>
              setMembershipView(event.target.value as ShelfMembershipFilter)
            }
          >
            <option value="all">
              {t("shelves:filterSourceAll", {
                defaultValue: "All membership (effective)",
              })}
            </option>
            <option value="direct">
              {t("shelves:filterSourceDirect", {
                defaultValue: "Direct membership only",
              })}
            </option>
            <option value="manual">
              {t("shelves:membershipSource.manual", {
                defaultValue: "Added manually",
              })}
            </option>
            <option value="rule">
              {t("shelves:membershipSource.rule", {
                defaultValue: "Matched rule",
              })}
            </option>
            <option value="inherited">
              {t("shelves:membershipSource.inherited", {
                defaultValue: "Inherited membership",
              })}
            </option>
          </Select>
          {!hasResolvableItems ? (
            detail.items.length === 0 ? (
              <EmptyState
                titleKey="emptyShelf"
                detailKey="emptyShelfDetail"
                ns="shelves"
              />
            ) : (
              <p role="status">{t("shelves:unsupportedShelfItems")}</p>
            )
          ) : (
            <>
              <LibraryToolbar>
                <LibraryLayoutControl
                  value={layout}
                  onChange={setLayout}
                  gridLabel={t("shelves:gridView")}
                  listLabel={t("shelves:listView")}
                />
              </LibraryToolbar>
              {canEditSource && selectedItems.size > 0 && (
                <div
                  aria-label={t("shelves:selectionActions", {
                    defaultValue: "Selection actions",
                  })}
                >
                  <p role="status">
                    {t("shelves:selectedLoadedItems", {
                      count: selectedItems.size,
                      defaultValue: `${selectedItems.size} loaded items selected`,
                    })}
                  </p>
                  {bulkError && (
                    <p role="alert">
                      {t("shelves:bulkActionFailed", {
                        defaultValue:
                          "Some selected items could not be changed.",
                      })}
                    </p>
                  )}
                  <Button
                    type="button"
                    onClick={() => void mutateSelected("remove")}
                  >
                    {t("shelves:removeSelected", {
                      defaultValue: "Remove selected",
                    })}
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void mutateSelected("exclude")}
                  >
                    {t("shelves:excludeSelected", {
                      defaultValue: "Exclude selected",
                    })}
                  </Button>
                  <Button
                    type="button"
                    onClick={() => setSelectedItems(new Set())}
                  >
                    {t("books:cancel")}
                  </Button>
                </div>
              )}
              <SortableShelfGrid
                shelfId={id}
                items={detail.items}
                canEdit={canEditSource}
                onChanged={load}
                layout={layout}
                selectedIds={canEditSource ? selectedItems : undefined}
                onToggleSelection={
                  canEditSource
                    ? (item) => {
                        const key = `${item.subjectType}:${item.subjectId}`;
                        setSelectedItems((current) => {
                          const next = new Set(current);
                          if (next.has(key)) next.delete(key);
                          else if (next.size < 100) next.add(key);
                          return next;
                        });
                      }
                    : undefined
                }
              />
              {unresolvedItemCount > 0 && (
                <p role="status">
                  {t("shelves:unsupportedShelfItemsCount", {
                    count: unresolvedItemCount,
                  })}
                </p>
              )}
            </>
          )}
          {detail.page?.nextCursor && (
            <Button type="button" onClick={() => load(detail.page?.nextCursor)}>
              {t("shelves:loadMore", { defaultValue: "Load more" })}
            </Button>
          )}
        </TabPanel>
        <TabPanel id="orders">
          <ShelfOrdersPanel shelfId={id} canCreate={canEditSource} />
        </TabPanel>
      </Tabs>
    </ShelfDropZone>
  );
}

function shelfHref(shelf: ShelfPublic) {
  return shelf.kind === "universe"
    ? `/universes/${shelf.id}`
    : `/shelves/${shelf.id}`;
}

function isShelfCardSummary(
  subjectType: string,
  work: ShelfDetail["items"][number]["work"],
): work is ShelfWorkSummary {
  return (
    work != null &&
    "subjectType" in work &&
    work.subjectType === subjectType &&
    (typeof work.href === "string" ||
      (typeof work.slug === "string" &&
        (subjectType === "audiobook" || subjectType === "album")))
  );
}
