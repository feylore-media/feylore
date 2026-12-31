import { useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  relationshipTypeSchema,
  validateRelationshipEndpoints,
  type RelatedSemanticGroup,
  type RelatedSemanticItem,
  type RelatedWorkRef,
  type RelationshipEntityType,
  type RelationshipType,
} from "@shared/relationships";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope } from "../../query/query-keys";
import { BookCover } from "../books/BookCover";
import { WorkDetailSection } from "./WorkDetailSection";
import {
  Badge,
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  Tag,
} from "../ui";
import { Button, Input, Select } from "../primitives";
import { Icon } from "../icons/Icon";
import {
  UiAddIcon,
  UiBookIcon,
  UiHeadphonesIcon,
  UiPenIcon,
  UiTrashIcon,
} from "../icons/ui-icons";
import styles from "./work-detail.module.css";

const ENTITY_LABELS: Record<RelationshipEntityType, string> = {
  book: "Book",
  audiobook: "Audiobook",
  comic: "Comic",
  movie: "Movie",
  tv: "TV Show",
};

const RELATIONSHIP_LABELS: Record<RelationshipType, string> = {
  related_edition: "Related edition",
  audio_narration_of: "Audio narration of",
  has_audio_narration: "Audio narration",
  abridgment_of: "Abridgment of",
  abridged_as: "Abridged as",
  adapted_from: "Adapted from",
  adapted_as: "Adaptation",
  based_on: "Based on",
  basis_for: "Basis for",
  novelization_of: "Novelization of",
  novelized_as: "Novelization",
  contains: "Contains",
  contained_in: "Contained in",
  companion_to: "Companion",
  supplement_to: "Supplement to",
  supplemented_by: "Supplement",
  spin_off_of: "Spin-off of",
  has_spin_off: "Spin-off",
  sequel_to: "Sequel to",
  prequel_to: "Prequel to",
  related_to: "Related",
};

function apiPrefixForEntity(
  type: RelationshipEntityType,
  slug: string,
): string {
  const encoded = encodeURIComponent(slug);
  switch (type) {
    case "book":
      return `/books/${encoded}`;
    case "audiobook":
      return `/audiobooks/${encoded}`;
    case "comic":
      return `/comics/${encoded}`;
    case "movie":
      return `/movies/${encoded}`;
    case "tv":
      return `/tv/shows/${encoded}`;
  }
}

export interface RelatedMediaSectionProps {
  entityType: RelationshipEntityType;
  entityId: string;
  entitySlug: string;
  canManage?: boolean;
  onChanged?: () => void;
}

export function RelatedMediaSection({
  entityType,
  entityId,
  entitySlug,
  canManage = false,
  onChanged,
}: RelatedMediaSectionProps) {
  const api = useAccountApi();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const scope = user ? accountQueryScope(user) : null;
  const apiBase = apiPrefixForEntity(entityType, entitySlug);

  const [addOpen, setAddOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [targetTypeFilter, setTargetTypeFilter] = useState<
    RelationshipEntityType | "all"
  >("all");
  const [selectedTarget, setSelectedTarget] = useState<RelatedWorkRef | null>(
    null,
  );
  const [relationshipType, setRelationshipType] =
    useState<RelationshipType>("related_to");
  const [editingItem, setEditingItem] = useState<RelatedSemanticItem | null>(
    null,
  );
  const [editType, setEditType] = useState<RelationshipType>("related_to");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const relatedQueryKey = useMemo(
    () => ["related-media", scope, entityType, entityId],
    [scope, entityType, entityId],
  );

  const relatedQuery = useQuery({
    queryKey: relatedQueryKey,
    enabled: !!scope && !!entitySlug,
    queryFn: async ({ signal }) => {
      const res = await api<{
        data: { semantic?: RelatedSemanticGroup };
      }>(`${apiBase}/related?groups=semantic&limit=50`, { signal });
      return res.data.semantic ?? { count: 0, items: [], nextCursor: null };
    },
  });

  const searchQuery = useQuery({
    queryKey: [
      "relationship-target-search",
      scope,
      targetTypeFilter,
      searchTerm.trim(),
    ],
    enabled: addOpen && searchTerm.trim().length >= 1,
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({
        q: searchTerm.trim(),
        limit: "12",
      });
      if (targetTypeFilter !== "all") {
        params.set("types", targetTypeFilter);
      }
      const res = await api<{ data: RelatedWorkRef[] }>(
        `/relationships/search?${params.toString()}`,
        { signal },
      );
      return res.data.filter(
        (item) => !(item.type === entityType && item.id === entityId),
      );
    },
  });

  const items = relatedQuery.data?.items ?? [];
  const directItems = items.filter((item) => item.connectionKind === "direct");
  const derivedItems = items.filter(
    (item) => item.connectionKind === "derived_via_source",
  );

  const availableTypesForTarget = useMemo(() => {
    const allTypes = relationshipTypeSchema.options;
    if (!selectedTarget) return allTypes;
    return allTypes.filter(
      (type) =>
        validateRelationshipEndpoints(entityType, selectedTarget.type, type).ok,
    );
  }, [entityType, selectedTarget]);

  const availableEditTypes = useMemo(() => {
    if (!editingItem) return relationshipTypeSchema.options;
    return relationshipTypeSchema.options.filter(
      (type) =>
        validateRelationshipEndpoints(entityType, editingItem.type, type).ok,
    );
  }, [entityType, editingItem]);

  if (!relatedQuery.isPending && items.length === 0 && !canManage) {
    return null;
  }

  async function refreshRelated() {
    await queryClient.invalidateQueries({ queryKey: relatedQueryKey });
    onChanged?.();
  }

  async function handleCreate() {
    if (!selectedTarget) return;
    setFormError(null);
    setSaving(true);
    try {
      await api(`${apiBase}/relationships`, {
        method: "POST",
        body: JSON.stringify({
          targetType: selectedTarget.type,
          targetId: selectedTarget.id,
          relationshipType,
        }),
      });
      setAddOpen(false);
      setSearchTerm("");
      setSelectedTarget(null);
      await refreshRelated();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Could not link related media",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdate() {
    if (!editingItem) return;
    setFormError(null);
    setSaving(true);
    try {
      await api(`${apiBase}/relationships/${editingItem.relationshipId}`, {
        method: "PATCH",
        body: JSON.stringify({ relationshipType: editType }),
      });
      setEditingItem(null);
      await refreshRelated();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Could not update relationship",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(item: RelatedSemanticItem) {
    setSaving(true);
    try {
      await api(`${apiBase}/relationships/${item.relationshipId}`, {
        method: "DELETE",
      });
      await refreshRelated();
    } finally {
      setSaving(false);
    }
  }

  function renderCard(item: RelatedSemanticItem) {
    const isAudio = item.type === "audiobook";
    const isDerived = item.connectionKind === "derived_via_source";
    return (
      <div
        key={`${item.connectionKind}:${item.type}:${item.id}:${item.relationshipId}`}
        className={styles.relatedCard}
      >
        <Link to={item.href} className={styles.relatedCardLink}>
          <div className={styles.relatedCardCover}>
            <BookCover
              coverFileId={item.coverFileId}
              title={item.title}
              size="small"
            />
          </div>
          <div className={styles.relatedCardBody}>
            <div className={styles.heroBadgesRow}>
              <Badge role={isAudio ? "accent" : "neutral"} variant="soft">
                <Icon
                  icon={isAudio ? UiHeadphonesIcon : UiBookIcon}
                  size="sm"
                />{" "}
                {ENTITY_LABELS[item.type]}
              </Badge>
              <Tag role={isDerived ? "neutral" : "accent"} variant="outline">
                {RELATIONSHIP_LABELS[item.relationshipType]}
              </Tag>
            </div>
            <span className={styles.relatedCardTitle}>{item.title}</span>
            {isDerived && item.viaWork && (
              <span className={styles.relatedCardMeta}>
                Via {item.viaWork.title} ({ENTITY_LABELS[item.viaWork.type]})
              </span>
            )}
          </div>
        </Link>
        {canManage && !isDerived && (
          <div className={styles.relatedCardActions}>
            <Button
              type="button"
              size="sm"
              variant="subtle"
              aria-label={`Edit relationship to ${item.title}`}
              onClick={() => {
                setEditingItem(item);
                setEditType(item.relationshipType);
                setFormError(null);
              }}
            >
              <Icon icon={UiPenIcon} size="sm" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="subtle"
              aria-label={`Remove relationship to ${item.title}`}
              disabled={saving}
              onClick={() => void handleDelete(item)}
            >
              <Icon icon={UiTrashIcon} size="sm" />
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <WorkDetailSection title="Related Media" rule>
      {canManage && (
        <div className={styles.relatedHeaderActions}>
          <Button
            type="button"
            size="sm"
            variant="default"
            onClick={() => {
              setAddOpen(true);
              setFormError(null);
            }}
          >
            <Icon icon={UiAddIcon} size="sm" /> Link related media
          </Button>
        </div>
      )}

      {directItems.length > 0 && (
        <div className={styles.relatedCardGrid}>
          {directItems.map(renderCard)}
        </div>
      )}

      {derivedItems.length > 0 && (
        <div className={styles.relatedDerivedBlock}>
          <p className={styles.relatedDerivedHeading}>
            From shared source works
          </p>
          <div className={styles.relatedCardGrid}>
            {derivedItems.map(renderCard)}
          </div>
        </div>
      )}

      {!relatedQuery.isPending && items.length === 0 && (
        <p className={styles.relatedCardMeta}>No related media linked yet.</p>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent aria-label="Link related media">
          <DialogHeader>
            <DialogTitle>Link related media</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <div className={styles.relatedDialogBody}>
              <div className={styles.relatedDialogRow}>
                <label htmlFor="rel-type-filter">Media type</label>
                <Select
                  id="rel-type-filter"
                  value={targetTypeFilter}
                  onChange={(e) => {
                    setTargetTypeFilter(
                      e.target.value as RelationshipEntityType | "all",
                    );
                    setSelectedTarget(null);
                  }}
                >
                  <option value="all">All media types</option>
                  <option value="book">Books</option>
                  <option value="audiobook">Audiobooks</option>
                  <option value="comic">Comics</option>
                  <option value="movie">Movies</option>
                  <option value="tv">TV Shows</option>
                </Select>
              </div>

              <div className={styles.relatedDialogRow}>
                <label htmlFor="rel-target-search">Search your library</label>
                <Input
                  id="rel-target-search"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setSelectedTarget(null);
                  }}
                  placeholder="Search title..."
                />
              </div>

              {searchQuery.data && searchQuery.data.length > 0 && (
                <ul className={styles.relatedSearchList}>
                  {searchQuery.data.map((candidate) => {
                    const isSelected =
                      selectedTarget?.type === candidate.type &&
                      selectedTarget?.id === candidate.id;
                    return (
                      <li key={`${candidate.type}:${candidate.id}`}>
                        <button
                          type="button"
                          className={`${styles.relatedSearchItem} ${isSelected ? styles.relatedSearchItemActive : ""}`}
                          onClick={() => {
                            setSelectedTarget(candidate);
                            const compatible =
                              relationshipTypeSchema.options.filter(
                                (type) =>
                                  validateRelationshipEndpoints(
                                    entityType,
                                    candidate.type,
                                    type,
                                  ).ok,
                              );
                            if (
                              compatible.length > 0 &&
                              !compatible.includes(relationshipType)
                            ) {
                              setRelationshipType(compatible[0]!);
                            }
                          }}
                        >
                          <span>{candidate.title}</span>
                          <Badge role="neutral" variant="soft">
                            {ENTITY_LABELS[candidate.type]}
                          </Badge>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}

              {selectedTarget && (
                <div className={styles.relatedDialogRow}>
                  <label htmlFor="rel-kind-select">Relationship</label>
                  <Select
                    id="rel-kind-select"
                    value={relationshipType}
                    onChange={(e) =>
                      setRelationshipType(e.target.value as RelationshipType)
                    }
                  >
                    {availableTypesForTarget.map((type) => (
                      <option key={type} value={type}>
                        {RELATIONSHIP_LABELS[type]}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              {formError && (
                <p className={styles.relatedFormError} role="alert">
                  {formError}
                </p>
              )}

              <div className={styles.relatedDialogActions}>
                <Button
                  type="button"
                  variant="subtle"
                  onClick={() => setAddOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  disabled={!selectedTarget || saving}
                  onClick={() => void handleCreate()}
                >
                  {saving ? "Linking..." : "Link"}
                </Button>
              </div>
            </div>
          </DialogBody>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!editingItem}
        onOpenChange={(open) => {
          if (!open) setEditingItem(null);
        }}
      >
        <DialogContent aria-label="Edit relationship">
          <DialogHeader>
            <DialogTitle>Edit relationship</DialogTitle>
          </DialogHeader>
          <DialogBody>
            {editingItem && (
              <div className={styles.relatedDialogBody}>
                <p className={styles.relatedCardMeta}>
                  {editingItem.title} ({ENTITY_LABELS[editingItem.type]})
                </p>
                <div className={styles.relatedDialogRow}>
                  <label htmlFor="rel-edit-select">Relationship</label>
                  <Select
                    id="rel-edit-select"
                    value={editType}
                    onChange={(e) =>
                      setEditType(e.target.value as RelationshipType)
                    }
                  >
                    {availableEditTypes.map((type) => (
                      <option key={type} value={type}>
                        {RELATIONSHIP_LABELS[type]}
                      </option>
                    ))}
                  </Select>
                </div>
                {formError && (
                  <p className={styles.relatedFormError} role="alert">
                    {formError}
                  </p>
                )}
                <div className={styles.relatedDialogActions}>
                  <Button
                    type="button"
                    variant="subtle"
                    onClick={() => setEditingItem(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    disabled={saving}
                    onClick={() => void handleUpdate()}
                  >
                    {saving ? "Saving..." : "Save"}
                  </Button>
                </div>
              </div>
            )}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </WorkDetailSection>
  );
}
