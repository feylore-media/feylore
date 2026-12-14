import { useState, useEffect } from "react";
import type { DownloadPublic } from "@shared/downloads";
import { incompleteDownloads } from "./playback";
export function useIncompleteDownloads(items?: DownloadPublic[]) {
  const [result, setResult] = useState<{
    items: DownloadPublic[];
    ids: Set<string>;
  }>();
  useEffect(() => {
    if (!items?.length) return;
    let current = 0;
    const check = () => {
      const request = ++current;
      void incompleteDownloads(items)
        .then((result) => {
          if (current === request) setResult({ items, ids: result });
        })
        .catch(() => {
          if (current === request)
            setResult({ items, ids: new Set(items.map((row) => row.id)) });
        });
    };
    check();
    window.addEventListener("focus", check);
    return () => {
      current++;
      window.removeEventListener("focus", check);
    };
  }, [items]);
  return result?.items === items && result
    ? result.ids
    : new Set(
        items
          ?.filter((item) => item.status === "available")
          .map((item) => item.id),
      );
}
