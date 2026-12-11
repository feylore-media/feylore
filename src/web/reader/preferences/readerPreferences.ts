import type { TypographyPreferences, ReaderFontMode } from "../adapter/types";
import type {
  ReaderTypographyPreferencesV1,
  ReaderTypographyResponse,
} from "@shared/fonts";
import { api } from "../../app/api";

const STORAGE_KEY = "feylore.reader.preferences";

export const DEFAULT_TYPOGRAPHY: Required<
  Pick<
    TypographyPreferences,
    "fontFamily" | "fontSize" | "lineHeight" | "theme" | "fontMode" | "margins"
  >
> = {
  fontFamily: "Georgia, serif",
  fontSize: 100,
  lineHeight: 1.5,
  theme: "light",
  fontMode: "default",
  margins: 20,
};

interface LocalTypographyCache extends TypographyPreferences {
  updatedAt?: string;
  revision?: number;
}

function toServerTypography(
  prefs: TypographyPreferences,
): ReaderTypographyPreferencesV1 {
  const fontMode: ReaderFontMode = prefs.fontMode ?? "default";
  return {
    v: 1,
    fontMode: fontMode === "family" && !prefs.fontFamilyId ? "default" : fontMode,
    fontFamilyId:
      fontMode === "family" ? (prefs.fontFamilyId ?? null) : null,
    fontSize: prefs.fontSize ?? DEFAULT_TYPOGRAPHY.fontSize,
    lineHeight: prefs.lineHeight ?? DEFAULT_TYPOGRAPHY.lineHeight,
    theme: prefs.theme ?? DEFAULT_TYPOGRAPHY.theme,
    margins: prefs.margins ?? DEFAULT_TYPOGRAPHY.margins,
  };
}

function fromServerTypography(
  typography: ReaderTypographyPreferencesV1,
  revision: number,
  updatedAt: string,
): LocalTypographyCache {
  return {
    fontMode: typography.fontMode,
    fontFamilyId: typography.fontFamilyId,
    fontFamily:
      typography.fontMode === "publisher"
        ? undefined
        : typography.fontMode === "family"
          ? undefined
          : DEFAULT_TYPOGRAPHY.fontFamily,
    fontSize: typography.fontSize,
    lineHeight: typography.lineHeight,
    theme: typography.theme,
    margins: typography.margins,
    revision,
    updatedAt,
  };
}

export function loadTypographyPreferences(): TypographyPreferences {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TYPOGRAPHY };
    const parsed = JSON.parse(raw) as LocalTypographyCache;
    if (!parsed.fontMode) {
      parsed.fontMode = "default";
    }
    return { ...DEFAULT_TYPOGRAPHY, ...parsed };
  } catch {
    return { ...DEFAULT_TYPOGRAPHY };
  }
}

export function saveTypographyPreferences(prefs: TypographyPreferences): void {
  const existing = loadLocalCache();
  const next: LocalTypographyCache = {
    ...prefs,
    updatedAt: new Date().toISOString(),
    revision: existing?.revision,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
}

function loadLocalCache(): LocalTypographyCache | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as LocalTypographyCache;
  } catch {
    return null;
  }
}

/**
 * Sync reader typography with the server.
 *
 * Local preferences are imported only when the server has no record, or when
 * the local `updatedAt` is strictly newer than the server's. After sync,
 * the server value wins and localStorage becomes an offline cache.
 */
export async function syncTypographyFromServer(): Promise<TypographyPreferences> {
  const local = loadLocalCache();

  let server: ReaderTypographyResponse | null = null;
  try {
    const { data } = await api<{ data: ReaderTypographyResponse }>(
      "/settings/reader/typography",
    );
    server = data;
  } catch {
    return loadTypographyPreferences();
  }

  const serverEmpty = server.revision === 0;

  const localIsNewer =
    Boolean(local?.updatedAt) &&
    !serverEmpty &&
    new Date(local!.updatedAt!).getTime() > new Date(server.updatedAt).getTime();

  if (local && local.updatedAt && (serverEmpty || localIsNewer)) {
    try {
      const { data } = await api<{ data: ReaderTypographyResponse }>(
        "/settings/reader/typography",
        {
          method: "PUT",
          body: JSON.stringify({
            typography: toServerTypography(local),
            expectedRevision: serverEmpty ? undefined : server.revision,
          }),
        },
      );
      const mapped = fromServerTypography(
        data.typography,
        data.revision,
        data.updatedAt,
      );
      localStorage.setItem(STORAGE_KEY, JSON.stringify(mapped));
      return { ...DEFAULT_TYPOGRAPHY, ...mapped };
    } catch {
      // Conflict or network — keep local cache
      return loadTypographyPreferences();
    }
  }

  const mapped = fromServerTypography(
    server.typography,
    server.revision,
    server.updatedAt,
  );
  localStorage.setItem(STORAGE_KEY, JSON.stringify(mapped));
  return { ...DEFAULT_TYPOGRAPHY, ...mapped };
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let lastRevision: number | undefined;

export function persistTypographyToServer(
  prefs: TypographyPreferences,
): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    void (async () => {
      try {
        const { data } = await api<{ data: ReaderTypographyResponse }>(
          "/settings/reader/typography",
          {
            method: "PUT",
            body: JSON.stringify({
              typography: toServerTypography(prefs),
              expectedRevision: lastRevision,
            }),
          },
        );
        lastRevision = data.revision;
        const mapped = fromServerTypography(
          data.typography,
          data.revision,
          data.updatedAt,
        );
        localStorage.setItem(STORAGE_KEY, JSON.stringify(mapped));
      } catch {
        // Offline or conflict — local cache already updated
      }
    })();
  }, 600);
}
