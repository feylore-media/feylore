import type { TypographyPreferences, ReaderFontMode } from "../adapter/types";
import type {
  ReaderTypographyPreferencesV1,
  ReaderTypographyResponse,
} from "@shared/fonts";
import { api } from "../../app/api";

const STORAGE_KEY_BASE = "feylore.reader.preferences";

function storageKeyFor(userId?: string | null): string {
  return userId ? `${STORAGE_KEY_BASE}.user.${userId}` : STORAGE_KEY_BASE;
}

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
    fontMode:
      fontMode === "family" && !prefs.fontFamilyId ? "default" : fontMode,
    fontFamilyId: fontMode === "family" ? (prefs.fontFamilyId ?? null) : null,
    fontSize: prefs.fontSize ?? DEFAULT_TYPOGRAPHY.fontSize,
    lineHeight: prefs.lineHeight ?? DEFAULT_TYPOGRAPHY.lineHeight,
    theme: prefs.theme ?? DEFAULT_TYPOGRAPHY.theme,
    margins: prefs.margins ?? DEFAULT_TYPOGRAPHY.margins,
    comicDefaults: Object.fromEntries(
      Object.entries(prefs).filter(([key]) => key.startsWith("comic")),
    ),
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
    ...typography.comicDefaults,
    revision,
    updatedAt,
  };
}

export function loadTypographyPreferences(
  userId?: string | null,
): TypographyPreferences {
  try {
    const raw = localStorage.getItem(storageKeyFor(userId));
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

export function saveTypographyPreferences(
  prefs: TypographyPreferences,
  userId?: string | null,
): void {
  const existing = loadLocalCache(userId);
  const next: LocalTypographyCache = {
    ...prefs,
    updatedAt: new Date().toISOString(),
    revision: existing?.revision,
  };
  try {
    localStorage.setItem(storageKeyFor(userId), JSON.stringify(next));
  } catch {
    // Storage unavailable
  }
}

function loadLocalCache(userId?: string | null): LocalTypographyCache | null {
  try {
    const raw = localStorage.getItem(storageKeyFor(userId));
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
const pendingSyncs = new Map<string, Promise<TypographyPreferences>>();

export function syncTypographyFromServer(
  userId?: string | null,
): Promise<TypographyPreferences> {
  const key = revisionKey(userId);
  const pending = pendingSyncs.get(key);
  if (pending) return pending;
  // Multiple reader mounts can otherwise import the same offline revision twice.
  const request = syncTypography(userId).finally(() => {
    if (pendingSyncs.get(key) === request) pendingSyncs.delete(key);
  });
  pendingSyncs.set(key, request);
  return request;
}

async function syncTypography(
  userId?: string | null,
): Promise<TypographyPreferences> {
  const local = loadLocalCache(userId);

  let server: ReaderTypographyResponse | null = null;
  try {
    const { data } = await api<{ data: ReaderTypographyResponse }>(
      "/settings/reader/typography",
    );
    server = data;
  } catch {
    return loadTypographyPreferences(userId);
  }

  const serverEmpty = server.revision === 0;

  const localIsNewer =
    Boolean(local?.updatedAt) &&
    !serverEmpty &&
    new Date(local!.updatedAt!).getTime() >
      new Date(server.updatedAt).getTime();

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
      revisionByAccount.set(revisionKey(userId), data.revision);
      const mapped = fromServerTypography(
        data.typography,
        data.revision,
        data.updatedAt,
      );
      try {
        localStorage.setItem(storageKeyFor(userId), JSON.stringify(mapped));
      } catch {
        // ignore
      }
      return { ...DEFAULT_TYPOGRAPHY, ...mapped };
    } catch {
      // Conflict or network — keep local cache
      return loadTypographyPreferences(userId);
    }
  }

  revisionByAccount.set(revisionKey(userId), server.revision);
  const mapped = fromServerTypography(
    server.typography,
    server.revision,
    server.updatedAt,
  );
  try {
    localStorage.setItem(storageKeyFor(userId), JSON.stringify(mapped));
  } catch {
    // ignore
  }
  return { ...DEFAULT_TYPOGRAPHY, ...mapped };
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
const revisionByAccount = new Map<string, number>();

function revisionKey(userId?: string | null): string {
  return userId ?? "__anonymous__";
}

/** Cancel pending debounced typography writes and reset in-memory revisions on logout/switch. */
export function clearReaderPreferenceSession(): void {
  pendingSyncs.clear();
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  revisionByAccount.clear();
}

export async function saveTypographyToServerNow(
  prefs: TypographyPreferences,
  userId?: string | null,
): Promise<TypographyPreferences> {
  const key = revisionKey(userId);
  const { data } = await api<{ data: ReaderTypographyResponse }>(
    "/settings/reader/typography",
    {
      method: "PUT",
      body: JSON.stringify({
        typography: toServerTypography(prefs),
        expectedRevision: revisionByAccount.get(key),
      }),
    },
  );
  revisionByAccount.set(key, data.revision);
  const mapped = fromServerTypography(
    data.typography,
    data.revision,
    data.updatedAt,
  );
  try {
    localStorage.setItem(storageKeyFor(userId), JSON.stringify(mapped));
  } catch {
    // ignore
  }
  return { ...DEFAULT_TYPOGRAPHY, ...mapped };
}

export function persistTypographyToServer(
  prefs: TypographyPreferences,
  userId?: string | null,
): void {
  if (persistTimer) clearTimeout(persistTimer);
  const targetUserId = userId;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void saveTypographyToServerNow(prefs, targetUserId).catch(() => {
      // Offline or conflict — local cache already updated
    });
  }, 600);
}
