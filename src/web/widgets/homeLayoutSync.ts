import { api } from "../app/api";
import {
  expectedAccountHeaders,
  sessionMatchesExpectedAccount,
} from "../app/session-account";
import type {
  HomeLayoutSource,
  HomeLayoutStorageState,
} from "@shared/home-layout";
import {
  clearLocalHomeLayout,
  cloneDefaultHomeLayout,
  isAccountOwnedMigrationCandidate,
  loadLocalHomeLayout,
  markLocalHomeLayoutMigrated,
  saveHomeLayoutCache,
  type BrowserCacheResult,
  type FeyloreSurfaceLayout,
} from "./layout";

export type HomeLayoutClientSource =
  HomeLayoutSource | "local-migrated" | "local-cache";

export interface ResolvedHomeLayout {
  layout: FeyloreSurfaceLayout;
  source: HomeLayoutClientSource;
  storage?: HomeLayoutStorageState;
  diagnostics: string[];
  /** Present when the server succeeded but browser cache persistence failed. */
  cacheFailure?: string;
}

export interface PersistHomeLayoutResult {
  layout: FeyloreSurfaceLayout;
  diagnostics: string[];
  cacheFailure?: string;
}

type HomeLayoutApiPayload = {
  layout: FeyloreSurfaceLayout;
  source: HomeLayoutSource;
  storage?: HomeLayoutStorageState;
  created?: boolean;
};

let activeUserId: string | null = null;
let resolveGeneration = 0;

/** Bind subsequent sync operations to this account; bumps in-flight generation. */
export function bindHomeLayoutAccount(userId: string | null): void {
  if (activeUserId === userId) return;
  activeUserId = userId;
  resolveGeneration += 1;
}

export function getHomeLayoutAccount(): string | null {
  return activeUserId;
}

function appendCacheDiagnostic(
  diagnostics: string[],
  result: BrowserCacheResult,
): string | undefined {
  if (result.ok) return undefined;
  diagnostics.push(result.reason);
  return result.reason;
}

function assertAccount(userId: string): void {
  if (!userId) {
    throw new Error("Home layout sync requires an authenticated account id.");
  }
}

function stillBound(userId: string, generation: number): boolean {
  return generation === resolveGeneration && activeUserId === userId;
}

function ignoredAccountChange(
  diagnostics: string[],
  detail: string,
): ResolvedHomeLayout {
  return {
    layout: cloneDefaultHomeLayout(),
    source: "default",
    diagnostics: [...diagnostics, detail],
  };
}

/**
 * Confirms the cookie session still matches the tab's expected account before
 * mutating or caching. Does not use the expected id to select a server row.
 */
async function ensureSessionAccount(
  userId: string,
  generation: number,
): Promise<"ok" | "switched" | "mismatch"> {
  if (!stillBound(userId, generation)) return "switched";
  const matches = await sessionMatchesExpectedAccount(userId);
  if (!stillBound(userId, generation)) return "switched";
  return matches ? "ok" : "mismatch";
}

function sessionGuardFailure(
  diagnostics: string[],
  status: "switched" | "mismatch",
  switchedMessage: string,
): ResolvedHomeLayout {
  return ignoredAccountChange(
    diagnostics,
    status === "mismatch"
      ? "Ignored Home layout action because the signed-in account no longer matches this tab."
      : switchedMessage,
  );
}

function layoutHeaders(userId: string): Record<string, string> {
  return expectedAccountHeaders(userId);
}

/**
 * Resolves the authenticated user's Home layout:
 * 1. Prefer a valid server-stored layout.
 * 2. If storage is absent, migrate a genuine account-owned local layout once
 *    via create-only PUT.
 * 3. Otherwise use the application default (without treating it as migratable).
 *
 * Stale responses for a previous account or a mismatched cookie session are ignored.
 */
export async function resolveHomeLayout(
  userId: string,
): Promise<ResolvedHomeLayout> {
  assertAccount(userId);
  bindHomeLayoutAccount(userId);
  const generation = resolveGeneration;
  const diagnostics: string[] = [];
  const local = loadLocalHomeLayout(userId);
  diagnostics.push(...local.diagnostics);

  try {
    {
      const guard = await ensureSessionAccount(userId, generation);
      if (guard !== "ok") {
        return sessionGuardFailure(
          diagnostics,
          guard,
          "Ignored Home layout sync after signed-in account change.",
        );
      }
    }

    const remote = await api<{ data: HomeLayoutApiPayload }>("/home/layout", {
      headers: layoutHeaders(userId),
    });
    {
      const guard = await ensureSessionAccount(userId, generation);
      if (guard !== "ok") {
        return sessionGuardFailure(
          diagnostics,
          guard,
          "Ignored Home layout response after account change.",
        );
      }
    }

    if (remote.data.storage === "valid" || remote.data.source === "server") {
      const cache = saveHomeLayoutCache(userId, remote.data.layout);
      const migrated = markLocalHomeLayoutMigrated(userId);
      const cacheFailure =
        appendCacheDiagnostic(diagnostics, cache) ??
        appendCacheDiagnostic(diagnostics, migrated);
      return {
        layout: remote.data.layout,
        source: "server",
        storage: "valid",
        diagnostics,
        cacheFailure,
      };
    }

    if (
      remote.data.storage === "incompatible" ||
      remote.data.source === "incompatible"
    ) {
      // Preserve incompatible server value; do not migrate over it.
      const cache = saveHomeLayoutCache(userId, remote.data.layout, {
        asDefaultCache: true,
      });
      const cacheFailure = appendCacheDiagnostic(diagnostics, cache);
      diagnostics.push(
        "Server Home layout is incompatible and was preserved; using the application default until reset or explicit save.",
      );
      return {
        layout: remote.data.layout,
        source: "incompatible",
        storage: "incompatible",
        diagnostics,
        cacheFailure,
      };
    }

    // Absent server layout — migrate only a genuine account-owned candidate.
    if (isAccountOwnedMigrationCandidate(userId) && local.layout) {
      {
        const guard = await ensureSessionAccount(userId, generation);
        if (guard !== "ok") {
          return sessionGuardFailure(
            diagnostics,
            guard,
            "Ignored Home layout migration after account change.",
          );
        }
      }
      const migrated = await api<{ data: HomeLayoutApiPayload }>(
        "/home/layout",
        {
          method: "PUT",
          headers: layoutHeaders(userId),
          body: JSON.stringify({ layout: local.layout, mode: "create-only" }),
        },
      );
      {
        const guard = await ensureSessionAccount(userId, generation);
        if (guard !== "ok") {
          return sessionGuardFailure(
            diagnostics,
            guard,
            "Ignored Home layout migration response after account change.",
          );
        }
      }

      if (migrated.data.created) {
        const cache = saveHomeLayoutCache(userId, migrated.data.layout);
        const marker = markLocalHomeLayoutMigrated(userId);
        const cacheFailure =
          appendCacheDiagnostic(diagnostics, cache) ??
          appendCacheDiagnostic(diagnostics, marker);
        diagnostics.push("Migrated local Home layout to the server.");
        return {
          layout: migrated.data.layout,
          source: "local-migrated",
          storage: "valid",
          diagnostics,
          cacheFailure,
        };
      }

      // Conflict: another session/layout won — use the existing server layout.
      const cache = saveHomeLayoutCache(userId, migrated.data.layout, {
        asDefaultCache: migrated.data.storage !== "valid",
      });
      const marker = markLocalHomeLayoutMigrated(userId);
      const cacheFailure =
        appendCacheDiagnostic(diagnostics, cache) ??
        appendCacheDiagnostic(diagnostics, marker);
      diagnostics.push(
        "Local Home layout migration skipped because the server already had a layout.",
      );
      return {
        layout: migrated.data.layout,
        source:
          migrated.data.storage === "valid" ? "server" : migrated.data.source,
        storage: migrated.data.storage,
        diagnostics,
        cacheFailure,
      };
    }

    // Default: cache as default-copy so it cannot become a migration candidate.
    const cache = saveHomeLayoutCache(userId, remote.data.layout, {
      asDefaultCache: true,
    });
    const cacheFailure = appendCacheDiagnostic(diagnostics, cache);
    return {
      layout: remote.data.layout,
      source: "default",
      storage: "absent",
      diagnostics,
      cacheFailure,
    };
  } catch (error) {
    if (!stillBound(userId, generation)) {
      return ignoredAccountChange(
        diagnostics,
        "Ignored Home layout sync failure after account change.",
      );
    }
    diagnostics.push(
      error instanceof Error
        ? `Using local Home layout after sync failure: ${error.message}`
        : "Using local Home layout after sync failure.",
    );
    // Only account-scoped cache may be used; never unowned legacy layouts.
    if (local.layout && !local.isDefaultCache) {
      return {
        layout: local.layout,
        source: "local-cache",
        diagnostics,
      };
    }
    return {
      layout: cloneDefaultHomeLayout(),
      source: "default",
      diagnostics,
    };
  }
}

export async function persistHomeLayout(
  userId: string,
  layout: FeyloreSurfaceLayout,
): Promise<PersistHomeLayoutResult> {
  assertAccount(userId);
  bindHomeLayoutAccount(userId);
  const generation = resolveGeneration;
  const diagnostics: string[] = [];
  if ((await ensureSessionAccount(userId, generation)) !== "ok") {
    throw new Error(
      "Home layout save aborted: signed-in account no longer matches this tab.",
    );
  }
  const result = await api<{ data: HomeLayoutApiPayload }>("/home/layout", {
    method: "PUT",
    headers: layoutHeaders(userId),
    body: JSON.stringify({ layout, mode: "replace" }),
  });
  if ((await ensureSessionAccount(userId, generation)) !== "ok") {
    throw new Error(
      "Home layout save completed for another session; local cache was not updated for this tab.",
    );
  }
  const cache = saveHomeLayoutCache(userId, result.data.layout);
  const marker = markLocalHomeLayoutMigrated(userId);
  const cacheFailure =
    appendCacheDiagnostic(diagnostics, cache) ??
    appendCacheDiagnostic(diagnostics, marker);
  return {
    layout: result.data.layout,
    diagnostics,
    cacheFailure,
  };
}

export async function resetHomeLayoutRemote(
  userId: string,
): Promise<PersistHomeLayoutResult> {
  assertAccount(userId);
  bindHomeLayoutAccount(userId);
  const generation = resolveGeneration;
  const diagnostics: string[] = [];
  if ((await ensureSessionAccount(userId, generation)) !== "ok") {
    throw new Error(
      "Home layout reset aborted: signed-in account no longer matches this tab.",
    );
  }
  const result = await api<{ data: HomeLayoutApiPayload }>("/home/layout", {
    method: "DELETE",
    headers: layoutHeaders(userId),
  });
  if ((await ensureSessionAccount(userId, generation)) !== "ok") {
    throw new Error(
      "Home layout reset completed for another session; local cache was not updated for this tab.",
    );
  }
  // Clear account migration/cache so stale local data cannot resurrect.
  const cleared = clearLocalHomeLayout(userId);
  const cache = saveHomeLayoutCache(userId, result.data.layout, {
    asDefaultCache: true,
  });
  // Mark migrated so a cleared account does not re-import after reset.
  const marker = markLocalHomeLayoutMigrated(userId);
  const cacheFailure =
    appendCacheDiagnostic(diagnostics, cleared) ??
    appendCacheDiagnostic(diagnostics, cache) ??
    appendCacheDiagnostic(diagnostics, marker);
  return {
    layout: result.data.layout,
    diagnostics,
    cacheFailure,
  };
}

/** Clear in-memory account binding (logout). Account-scoped storage keys remain. */
export function clearHomeLayoutSession(): void {
  bindHomeLayoutAccount(null);
}
