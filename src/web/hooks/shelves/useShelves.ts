import { useCallback, useEffect, useState } from "react";
import type { ShelfPublic } from "@shared/shelves";
import type { ShelfKind } from "@shared/shelves";
import type { ShelfScopeId } from "@shared/shelf-scopes";
import { api } from "../../app/api";

export function useShelves(scope?: ShelfScopeId, kind?: ShelfKind) {
  const [shelves, setShelves] = useState<ShelfPublic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError(false);
    const params = new URLSearchParams();
    if (scope) params.set("scope", scope);
    if (kind) params.set("kind", kind);
    const query = params.size > 0 ? `?${params.toString()}` : "";
    void api<{ data: ShelfPublic[] }>(`/shelves${query}`)
      .then((r) => setShelves(r.data))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [scope, kind]);

  useEffect(() => {
    load();
  }, [load]);

  return { shelves, loading, error, reload: load };
}
