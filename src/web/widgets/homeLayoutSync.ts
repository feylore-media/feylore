import { api } from "../app/api";
import {
  clearLocalHomeLayout,
  cloneDefaultHomeLayout,
  hasMigratedLocalHomeLayout,
  loadLocalHomeLayout,
  markLocalHomeLayoutMigrated,
  saveHomeLayout,
  type FeyloreSurfaceLayout,
} from "./layout";

export type HomeLayoutSource = "server" | "default" | "local-migrated";

export interface ResolvedHomeLayout {
  layout: FeyloreSurfaceLayout;
  source: HomeLayoutSource;
  diagnostics: string[];
}

/**
 * Resolves the authenticated user's Home layout:
 * 1. Prefer a server-stored layout.
 * 2. If the server has none, migrate a valid local layout once.
 * 3. Otherwise use the application default.
 */
export async function resolveHomeLayout(): Promise<ResolvedHomeLayout> {
  const diagnostics: string[] = [];
  const local = loadLocalHomeLayout();
  diagnostics.push(...local.diagnostics);

  try {
    const remote = await api<{
      data: { layout: FeyloreSurfaceLayout; source: "server" | "default" };
    }>("/home/layout");

    if (remote.data.source === "server") {
      saveHomeLayout(remote.data.layout);
      markLocalHomeLayoutMigrated();
      return {
        layout: remote.data.layout,
        source: "server",
        diagnostics,
      };
    }

    if (local.layout && !hasMigratedLocalHomeLayout()) {
      const migrated = await api<{
        data: { layout: FeyloreSurfaceLayout; source: "server" };
      }>("/home/layout", {
        method: "PUT",
        body: JSON.stringify({ layout: local.layout }),
      });
      saveHomeLayout(migrated.data.layout);
      markLocalHomeLayoutMigrated();
      diagnostics.push("Migrated local Home layout to the server.");
      return {
        layout: migrated.data.layout,
        source: "local-migrated",
        diagnostics,
      };
    }

    saveHomeLayout(remote.data.layout);
    return {
      layout: remote.data.layout,
      source: "default",
      diagnostics,
    };
  } catch (error) {
    diagnostics.push(
      error instanceof Error
        ? `Using local Home layout after sync failure: ${error.message}`
        : "Using local Home layout after sync failure.",
    );
    return {
      layout: local.layout ?? cloneDefaultHomeLayout(),
      source: local.layout ? "local-migrated" : "default",
      diagnostics,
    };
  }
}

export async function persistHomeLayout(
  layout: FeyloreSurfaceLayout,
): Promise<FeyloreSurfaceLayout> {
  const result = await api<{
    data: { layout: FeyloreSurfaceLayout; source: "server" };
  }>("/home/layout", {
    method: "PUT",
    body: JSON.stringify({ layout }),
  });
  saveHomeLayout(result.data.layout);
  markLocalHomeLayoutMigrated();
  return result.data.layout;
}

export async function resetHomeLayoutRemote(): Promise<FeyloreSurfaceLayout> {
  const result = await api<{
    data: { layout: FeyloreSurfaceLayout; source: "default" };
  }>("/home/layout", { method: "DELETE" });
  clearLocalHomeLayout();
  saveHomeLayout(result.data.layout);
  markLocalHomeLayoutMigrated();
  return result.data.layout;
}
