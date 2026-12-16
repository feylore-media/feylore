import { useEffect, useState } from "react";
import type { LibrarySettings } from "@shared/settings";
import { api } from "../app/api";
import { useAuth } from "../app/auth-context";

/**
 * Loads the user's personal default library layout from `/settings/library`
 * while letting any page temporarily toggle between grid and list views.
 */
export function useLibraryLayoutPreference(
  fallback: "grid" | "list" = "grid",
): ["grid" | "list", (next: "grid" | "list") => void] {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [layout, setLayout] = useState<"grid" | "list">(fallback);
  const [userOverridden, setUserOverridden] = useState(false);

  useEffect(() => {
    setUserOverridden(false);
    setLayout(fallback);
  }, [userId, fallback]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    void api<{ data: LibrarySettings }>("/settings/library")
      .then((res) => {
        if (active && !userOverridden) {
          setLayout(res.data.libraryLayout);
        }
      })
      .catch(() => {
        // Retain fallback layout when offline or unavailable.
      });
    return () => {
      active = false;
    };
  }, [userId, userOverridden]);

  function setPageLayout(next: "grid" | "list") {
    setUserOverridden(true);
    setLayout(next);
  }

  return [layout, setPageLayout];
}
