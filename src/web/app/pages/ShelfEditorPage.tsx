import { useCallback, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type { ShelfScopeId } from "@shared/shelf-scopes";
import type { ShelfDetail } from "@shared/shelves";
import { api } from "../api";
import { LoadingState, EmptyState } from "../../components/states";
import { ShelfEditorModal } from "../../components/shelves/ShelfEditorModal";
import { DEFAULT_SHELF_ICON_ID } from "@shared/shelf-icons";
import type { ShelfEditorValues } from "../../components/shelves/ShelfEditorForm";
import { useAuth } from "../auth-context";
import { accountQueryScope } from "../../query/query-keys";

const defaultValues: ShelfEditorValues = {
  kind: "basic",
  name: "",
  description: "",
  icon: DEFAULT_SHELF_ICON_ID,
  scope: "global",
  visibility: "private",
  membershipExpression: null,
  sortLevels: [],
  editors: [],
  confirmEmptyEditors: false,
  scopeChangeConfirm: false,
};

export function ShelfEditorPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const isNew = !id || id === "new";
  const navigate = useNavigate();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [initial, setInitial] = useState<ShelfEditorValues | null>(
    isNew
      ? {
          ...defaultValues,
          kind: searchParams.get("kind") === "universe" ? "universe" : "basic",
        }
      : null,
  );
  const [loading, setLoading] = useState(!isNew);

  useEffect(() => {
    if (isNew) return;
    void api<{ data: ShelfDetail }>(`/shelves/${id}`)
      .then((r) => {
        const s = r.data.shelf;
        setInitial({
          kind: s.kind,
          name: s.name,
          description: s.description ?? "",
          icon: s.icon,
          scope: s.scope,
          visibility: s.visibility,
          membershipExpression: s.membershipExpression ?? null,
          sortLevels: s.sortLevels,
          editors: r.data.editors,
          confirmEmptyEditors: false,
          scopeChangeConfirm: false,
        });
      })
      .finally(() => setLoading(false));
  }, [id, isNew]);

  const onScopePreview = useCallback(
    async (scope: ShelfScopeId) => {
      if (!id || isNew) return 0;
      const r = await api<{
        data: { incompatibleItems: unknown[] };
      }>(`/shelves/${id}/scope-preview?scope=${encodeURIComponent(scope)}`);
      return r.data.incompatibleItems.length;
    },
    [id, isNew],
  );

  function handleCancel() {
    navigate(
      isNew
        ? initial?.kind === "universe"
          ? "/universes"
          : "/shelves"
        : `/shelves/${id}`,
    );
  }

  async function handleSubmit(values: ShelfEditorValues) {
    const body = {
      name: values.name,
      description: values.description.trim() || null,
      kind: values.kind,
      icon: values.icon,
      scope: values.scope,
      visibility: values.visibility,
      membershipExpression: values.membershipExpression,
      sortLevels: values.sortLevels,
      editors: values.editors.map((e) => e.userId),
      confirmEmptyEditors: values.confirmEmptyEditors,
      ...(values.scopeChangeConfirm
        ? {
            scopeChange: {
              confirm: true,
              removeIncompatibleManualItems: true,
              pruneIncompatibleExclusions: true,
            },
          }
        : {}),
    };

    if (isNew) {
      const r = await api<{ data: { id: string } }>("/shelves", {
        method: "POST",
        body: JSON.stringify(body),
      });
      if (user) {
        await queryClient.invalidateQueries({
          queryKey: [...accountQueryScope(user), "shelves"],
        });
      }
      navigate(
        values.kind === "universe"
          ? `/universes/${r.data.id}`
          : `/shelves/${r.data.id}`,
      );
    } else {
      await api(`/shelves/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      if (user) {
        await queryClient.invalidateQueries({
          queryKey: [...accountQueryScope(user), "shelves"],
        });
      }
      navigate(
        values.kind === "universe" ? `/universes/${id}` : `/shelves/${id}`,
      );
    }
  }

  if (loading) return <LoadingState />;
  if (!initial) {
    return (
      <EmptyState titleKey="notFound" ns="shelves" detailKey="backToShelves" />
    );
  }

  return (
    <ShelfEditorModal
      isNew={isNew}
      initial={initial}
      shelfId={isNew ? undefined : id}
      onSubmit={handleSubmit}
      onScopePreview={onScopePreview}
      onCancel={handleCancel}
    />
  );
}
