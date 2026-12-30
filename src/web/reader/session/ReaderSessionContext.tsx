import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  type ReactNode,
} from "react";
import type { BookDetail, ReadingLocator } from "@shared/books";
import type { ReaderSettings } from "@shared/settings";
import { api } from "../../app/api";
import { useAuth } from "../../app/auth-context";
import { createEpubReader } from "../adapter/EpubReadiumAdapter";
import { useReaderPresence } from "../../presence/useReaderPresence";
import {
  isManifestCached,
  OfflineUnavailableError,
} from "../../downloads/cachedFetch";
import type { ReaderAdapter, TypographyPreferences } from "../adapter/types";
import type { WorkReaderPreferencesV1 } from "@shared/fonts";
import {
  loadTypographyPreferences,
  saveTypographyPreferences,
  syncTypographyFromServer,
  persistTypographyToServer,
} from "../preferences/readerPreferences";
import {
  createInitialReaderState,
  readerSessionReducer,
  type AnnotationItem,
  type BookmarkItem,
  type ReaderPanel,
  type ReaderSessionState,
} from "./types";

interface ReaderSessionContextValue {
  state: ReaderSessionState;
  goTo: (locator: ReadingLocator) => Promise<void>;
  goNext: () => Promise<void>;
  goPrevious: () => Promise<void>;
  setPanel: (panel: ReaderPanel) => void;
  toggleControls: () => void;
  setTypography: (
    update: Partial<ReaderSessionState["typography"]>,
    scope?: ReaderPreferenceScope,
  ) => void;
  loadPreferenceScope: (scope: ReaderPreferenceScope) => void;
  addBookmark: (label?: string) => Promise<void>;
  completeReading: () => Promise<void>;
  removeBookmark: (bookmarkId: string) => Promise<void>;
  refreshBookmarks: () => Promise<void>;
  createAnnotation: (input: {
    note?: string;
    color?: string;
    highlightOnly?: boolean;
  }) => Promise<void>;
  deleteAnnotation: (annotationId: string) => Promise<void>;
  refreshAnnotations: () => Promise<void>;
  playOverlay: () => Promise<void>;
  pauseOverlay: () => void;
  stopOverlay: () => void;
  overlayNextSegment: () => Promise<void>;
  overlayPreviousSegment: () => Promise<void>;
  toggleTts: () => void;
  clearSelection: () => void;
  selectRepresentation: (representationId: string) => void;
}

export type ReaderPreferenceScope =
  "global" | "comics" | "series" | "work" | "representation" | "session";

const ReaderSessionContext = createContext<ReaderSessionContextValue | null>(
  null,
);

const comicPreferenceFields = [
  "comicLayout",
  "comicBackground",
  "comicDirection",
  "comicFit",
  "comicZoom",
  "comicSplitWidePages",
  "comicCrop",
  "comicCropPercent",
  "comicBrightness",
  "comicContrast",
  "comicGrayscale",
  "comicPageGap",
  "comicTapZones",
  "comicGestureNavigation",
  "comicScrollSensitivity",
  "comicShowPageNumbers",
  "comicControlsAutoHideSeconds",
  "comicPrefetchPages",
  "comicDataSaver",
  "comicCompletionThreshold",
  "comicContinueBehavior",
] as const;

function comicOverrides(value: object) {
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key.startsWith("comic")),
  );
}

export function useReaderSession(): ReaderSessionContextValue {
  const ctx = useContext(ReaderSessionContext);
  if (!ctx) throw new Error("useReaderSession requires ReaderSessionProvider");
  return ctx;
}

interface ReaderSessionProviderProps {
  bookSlug: string;
  book: BookDetail | null;
  initialRepresentationId: string | null;
  containerRef: React.RefObject<HTMLDivElement | null>;
  children: ReactNode;
  workType?: "book" | "comic";
  workId?: string;
  workTitle?: string;
  representations?: Array<{ id: string; format: string }>;
  progressReadUrl?: string;
  progressWriteUrl?: string;
  bookmarkUrl?: string;
  annotationUrl?: string;
  publicationUrl?: string;
  adapterFactory?: (container: HTMLElement, format: string) => ReaderAdapter;
  seriesPreferencesUrl?: string;
  workPreferencesUrl?: string;
  representationPreferencesUrl?: string;
}

export function ReaderSessionProvider({
  bookSlug,
  book,
  initialRepresentationId,
  containerRef,
  children,
  workType = "book",
  workId,
  workTitle,
  representations,
  progressReadUrl,
  progressWriteUrl,
  bookmarkUrl,
  annotationUrl,
  publicationUrl,
  adapterFactory,
  seriesPreferencesUrl,
  workPreferencesUrl,
  representationPreferencesUrl,
}: ReaderSessionProviderProps) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const adapterRef = useRef<ReaderAdapter | null>(null);
  const progressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activityTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const openedRepRef = useRef<string | null>(null);
  const clientIdRef = useRef(`feylore-web-${crypto.randomUUID()}`);
  const sessionIdRef = useRef<string | null>(null);
  const lastActivityAtRef = useRef<number>(Date.now());
  const relayoutActiveRef = useRef(false);
  const relayoutGenerationRef = useRef(0);
  const relayoutLocatorRef = useRef<ReadingLocator | null>(null);
  const relayoutRestoredGenerationRef = useRef(0);
  const preferenceRevisionsRef = useRef(new Map<string, number | null>());
  const preferenceValuesRef = useRef(
    new Map<string, WorkReaderPreferencesV1>(),
  );
  const globalTypographyRef = useRef<TypographyPreferences | null>(null);
  const preferenceWriteQueueRef = useRef(Promise.resolve());

  const [state, dispatch] = useReducer(
    readerSessionReducer,
    createInitialReaderState(
      workId ?? book?.id ?? bookSlug,
      workTitle ?? book?.title ?? "",
      loadTypographyPreferences(userId),
      true,
    ),
  );

  const representationId = state.representationId ?? initialRepresentationId;

  const presenceProgressPercent = (() => {
    const loc = state.currentLocator as unknown as {
      totalProgression?: unknown;
      progression?: unknown;
    } | null;
    const raw = loc?.totalProgression ?? loc?.progression;
    if (
      typeof raw !== "number" ||
      !Number.isFinite(raw) ||
      raw < 0 ||
      raw > 1
    ) {
      return null;
    }
    return Math.round(raw * 100);
  })();

  const { touch: touchPresence } = useReaderPresence({
    workType,
    workId: workId ?? book?.id ?? bookSlug,
    representationId,
    progressPercent: presenceProgressPercent,
  });

  const resolveRepresentationId = useCallback((): string | null => {
    if (initialRepresentationId) return initialRepresentationId;
    if (book?.userState.progressRepresentationId) {
      const saved = book.userState.progressRepresentationId;
      if (
        book.representations.some((r) => r.id === saved && r.format === "epub")
      ) {
        return saved;
      }
    }
    const epub = book?.representations.find((r) => r.format === "epub");
    return epub?.id ?? null;
  }, [book, initialRepresentationId]);

  useEffect(() => {
    if (!book) return;
    const repId = resolveRepresentationId();
    if (repId && !state.representationId) {
      dispatch({ type: "SET_REPRESENTATION", representationId: repId });
    }
  }, [book, resolveRepresentationId, state.representationId]);

  useEffect(() => {
    void api<{ data: ReaderSettings }>("/settings/reader")
      .then((r) =>
        dispatch({
          type: "SET_PROGRESS_SYNC",
          enabled: r.data.progressSyncEnabled,
        }),
      )
      .catch(() =>
        dispatch({ type: "SET_ERROR", error: "preferences_failure" }),
      );
  }, []);

  const refreshBookmarks = useCallback(async () => {
    try {
      const r = await api<{ data: BookmarkItem[] }>(
        bookmarkUrl ?? `/books/${bookSlug}/bookmarks`,
      );
      dispatch({ type: "SET_BOOKMARKS", bookmarks: r.data });
    } catch {
      dispatch({ type: "SET_ERROR", error: "bookmarks_failure" });
    }
  }, [bookSlug, bookmarkUrl]);

  const refreshAnnotations = useCallback(async () => {
    try {
      const r = await api<{ data: AnnotationItem[] }>(
        annotationUrl ?? `/books/${bookSlug}/annotations`,
      );
      dispatch({ type: "SET_ANNOTATIONS", annotations: r.data });
    } catch {
      dispatch({ type: "SET_ERROR", error: "annotations_failure" });
    }
  }, [bookSlug, annotationUrl]);

  useEffect(() => {
    if (!bookSlug) return;
    void refreshBookmarks();
    void refreshAnnotations();
  }, [bookSlug, refreshBookmarks, refreshAnnotations]);

  const saveProgress = useCallback(
    (locator: ReadingLocator) => {
      if (relayoutActiveRef.current) return;
      const raw =
        (locator as unknown as Record<string, unknown>).totalProgression ??
        (locator as unknown as Record<string, unknown>).progression;
      const progressPercent =
        typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw <= 1
          ? Math.round(raw * 100)
          : null;
      void touchPresence({ progressPercent });
      if (!state.progressSyncEnabled) return;
      if (progressTimer.current) clearTimeout(progressTimer.current);
      progressTimer.current = setTimeout(() => {
        if (relayoutActiveRef.current) return;
        void api(progressWriteUrl ?? `/books/${bookSlug}/progress`, {
          method: "PUT",
          body: JSON.stringify({
            locator,
            representationId: representationId ?? undefined,
          }),
        });
      }, 1500);
    },
    [
      bookSlug,
      progressWriteUrl,
      representationId,
      state.progressSyncEnabled,
      touchPresence,
    ],
  );

  const recordActivity = useCallback(
    async (
      locator: ReadingLocator,
      duration: number,
      visibility: "active" | "hidden" | "background",
    ) => {
      if (!state.progressSyncEnabled || !representationId) return;
      try {
        const r = await api<{
          data: { sessionId: string };
        }>(`/representations/${representationId}/reading-activity`, {
          method: "POST",
          body: JSON.stringify({
            locator,
            duration,
            visibility,
            clientId: clientIdRef.current,
            idempotencyKey: `${clientIdRef.current}-${Date.now()}`,
          }),
        });
        sessionIdRef.current = r.data.sessionId;
      } catch {
        // Activity reporting is best-effort
      }
    },
    [representationId, state.progressSyncEnabled],
  );

  const flushActivity = useCallback(
    (locator: ReadingLocator | null, finalize = false) => {
      if (relayoutActiveRef.current && !finalize) return;
      if (!locator || !state.progressSyncEnabled) return;
      const now = Date.now();
      const elapsed = Math.max(
        0,
        Math.floor((now - lastActivityAtRef.current) / 1000),
      );
      lastActivityAtRef.current = now;
      const visibility =
        document.visibilityState === "visible" ? "active" : "hidden";
      void recordActivity(locator, elapsed, visibility);
      if (finalize && sessionIdRef.current) {
        void api(`/reading-sessions/${sessionIdRef.current}`, {
          method: "PATCH",
          body: JSON.stringify({ ended: true, endingLocator: locator }),
        });
        sessionIdRef.current = null;
      }
    },
    [recordActivity, state.progressSyncEnabled],
  );

  useEffect(() => {
    const container = containerRef.current;
    const availableRepresentations =
      representations ?? book?.representations ?? [];
    if (!representationId || !container || (!book && !representations)) return;
    if (openedRepRef.current === representationId && adapterRef.current) return;

    const rep = availableRepresentations.find((r) => r.id === representationId);
    if (!rep || (!adapterFactory && rep.format !== "epub")) {
      dispatch({
        type: "SET_ERROR",
        error: rep ? "unsupported_format" : "publication_unavailable",
      });
      return;
    }

    if (adapterRef.current) {
      adapterRef.current.destroy();
      adapterRef.current = null;
    }

    dispatch({ type: "SET_LOADING", loading: true });
    dispatch({ type: "SET_REPRESENTATION", representationId });

    const adapter = adapterFactory
      ? adapterFactory(container, rep.format)
      : createEpubReader(container);
    adapterRef.current = adapter;
    openedRepRef.current = representationId;

    void (async () => {
      let prefs = await syncTypographyFromServer(userId);
      globalTypographyRef.current = prefs;
      const overlay = async (
        scope: "series" | "work" | "representation",
        url?: string,
      ) => {
        if (!url) return;
        const response = await api<{
          data: {
            preferences: WorkReaderPreferencesV1 | null;
            revision: number | null;
          };
        }>(url);
        const key = `${scope}:${url}`;
        preferenceRevisionsRef.current.set(key, response.data.revision);
        if (response.data.preferences) {
          const value = response.data.preferences;
          preferenceValuesRef.current.set(key, value);
          prefs = {
            ...prefs,
            ...(value.fontMode ? { fontMode: value.fontMode } : {}),
            ...(value.fontFamilyId !== undefined
              ? { fontFamilyId: value.fontFamilyId }
              : {}),
            ...comicOverrides(value),
          };
        }
      };
      try {
        await overlay("series", seriesPreferencesUrl);
        await overlay("work", workPreferencesUrl);
        await overlay("representation", representationPreferencesUrl);
      } catch {
        dispatch({ type: "SET_ERROR", error: "preferences_failure" });
      }
      dispatch({ type: "SET_TYPOGRAPHY", typography: prefs });
      adapter.setTypography(prefs);
    })();
    adapter.onLocatorChange((loc) => {
      if (relayoutActiveRef.current) {
        const generation = relayoutGenerationRef.current;
        const target = relayoutLocatorRef.current;
        dispatch({ type: "SET_LOCATOR", locator: loc });
        if (target && relayoutRestoredGenerationRef.current !== generation) {
          const targetProg =
            typeof (target as { progression?: number }).progression === "number"
              ? (target as { progression?: number }).progression!
              : null;
          const currentProg =
            typeof (loc as { progression?: number }).progression === "number"
              ? (loc as { progression?: number }).progression!
              : null;
          const hrefChanged = target.href !== loc.href;
          const drifted =
            targetProg != null &&
            currentProg != null &&
            Math.abs(targetProg - currentProg) > 0.02;
          if (hrefChanged || drifted) {
            relayoutRestoredGenerationRef.current = generation;
            void adapter.goTo(target).finally(() => {
              if (relayoutGenerationRef.current === generation) {
                relayoutActiveRef.current = false;
                relayoutLocatorRef.current = null;
              }
            });
            return;
          }
        }
        if (relayoutGenerationRef.current === generation) {
          relayoutActiveRef.current = false;
          relayoutLocatorRef.current = null;
        }
        return;
      }
      dispatch({ type: "SET_LOCATOR", locator: loc });
      saveProgress(loc);
    });
    adapter.onTextSelected(({ locator, text }) => {
      dispatch({
        type: "SET_SELECTION",
        selection: { locator: { ...locator, locatorText: text }, text },
      });
    });
    adapter.onOverlayStateChange((overlayState) => {
      dispatch({ type: "SET_OVERLAY_STATE", state: overlayState });
    });

    const manifestUrl =
      publicationUrl ??
      `/api/v1/representations/${representationId}/publication/manifest`;
    const onPolicyViolation = (event: SecurityPolicyViolationEvent) => {
      if (
        event.blockedURI.startsWith("blob") &&
        ["frame-src", "child-src"].includes(event.effectiveDirective)
      ) {
        console.error(
          "[reader] Publication frame blocked by Content Security Policy",
          {
            directive: event.effectiveDirective,
          },
        );
        dispatch({ type: "SET_ERROR", error: "resource_failure" });
      }
    };
    document.addEventListener("securitypolicyviolation", onPolicyViolation);
    const initial =
      book?.userState.progressRepresentationId === representationId
        ? (book.userState.progress ?? undefined)
        : undefined;

    void (async () => {
      if (!navigator.onLine) {
        const cached = await isManifestCached(manifestUrl);
        if (!cached) {
          dispatch({ type: "SET_LOADING", loading: false });
          dispatch({ type: "SET_ERROR", error: "offline_unavailable" });
          return;
        }
      }

      try {
        const saved = progressReadUrl
          ? await api<{ data: { locator: ReadingLocator } | null }>(
              progressReadUrl,
            )
              .then((response) => response.data?.locator ?? undefined)
              .catch(() => undefined)
          : initial;
        await adapter.open(manifestUrl, saved);
        dispatch({
          type: "SET_CAPABILITIES",
          capabilities: adapter.getCapabilities(),
          toc: adapter.getToc(),
        });
      } catch (err) {
        console.error("[reader] Publication initialization failed", err);
        if (err instanceof OfflineUnavailableError) {
          dispatch({ type: "SET_ERROR", error: "offline_unavailable" });
        } else {
          dispatch({ type: "SET_ERROR", error: "malformed_epub" });
        }
      }
    })();

    lastActivityAtRef.current = Date.now();

    activityTimer.current = setInterval(() => {
      const locator = adapterRef.current?.getLocator();
      if (locator) flushActivity(locator);
    }, 30_000);

    const onVisibility = () => {
      const locator = adapterRef.current?.getLocator();
      if (locator) flushActivity(locator);
    };
    const onPageHide = () => {
      const locator = adapterRef.current?.getLocator() ?? null;
      flushActivity(locator, true);
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      document.removeEventListener(
        "securitypolicyviolation",
        onPolicyViolation,
      );
      const locator = adapter.getLocator() ?? null;
      flushActivity(locator, true);
      if (activityTimer.current) clearInterval(activityTimer.current);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      adapter.destroy();
      adapterRef.current = null;
      openedRepRef.current = null;
    };
  }, [
    representationId,
    book,
    representations,
    bookSlug,
    containerRef,
    saveProgress,
    flushActivity,
    userId,
    adapterFactory,
    publicationUrl,
    progressReadUrl,
    seriesPreferencesUrl,
    workPreferencesUrl,
    representationPreferencesUrl,
  ]);

  const goTo = useCallback(
    async (locator: ReadingLocator) => {
      relayoutActiveRef.current = false;
      relayoutLocatorRef.current = null;
      adapterRef.current?.stopOverlay();
      await adapterRef.current?.goTo(locator);
      void touchPresence();
    },
    [touchPresence],
  );

  const goNext = useCallback(async () => {
    relayoutActiveRef.current = false;
    relayoutLocatorRef.current = null;
    adapterRef.current?.stopOverlay();
    await adapterRef.current?.goNext();
    void touchPresence();
  }, [touchPresence]);

  const goPrevious = useCallback(async () => {
    relayoutActiveRef.current = false;
    relayoutLocatorRef.current = null;
    adapterRef.current?.stopOverlay();
    await adapterRef.current?.goPrevious();
    void touchPresence();
  }, [touchPresence]);

  const setPanel = useCallback((panel: ReaderPanel) => {
    dispatch({ type: "SET_PANEL", panel });
  }, []);

  const toggleControls = useCallback(() => {
    dispatch({ type: "SET_SHOW_CONTROLS", show: !state.showControls });
  }, [state.showControls]);

  const setTypography = useCallback(
    (
      update: Partial<ReaderSessionState["typography"]>,
      scope: ReaderPreferenceScope = workType === "comic" ? "work" : "global",
    ) => {
      const currentLocator = adapterRef.current?.getLocator() ?? null;
      if (currentLocator) {
        relayoutLocatorRef.current = currentLocator;
        relayoutGenerationRef.current += 1;
        relayoutActiveRef.current = true;
      }
      const next = { ...state.typography, ...update };
      dispatch({ type: "SET_TYPOGRAPHY", typography: next });
      if (workType !== "comic" || scope === "global" || scope === "comics") {
        saveTypographyPreferences(next, userId);
        persistTypographyToServer(next, userId);
      } else if (scope !== "session") {
        const url =
          scope === "series"
            ? seriesPreferencesUrl
            : scope === "representation"
              ? representationPreferencesUrl
              : workPreferencesUrl;
        if (url) {
          preferenceWriteQueueRef.current = preferenceWriteQueueRef.current
            .catch(() => undefined)
            .then(async () => {
              const key = `${scope}:${url}`;
              const preferences: WorkReaderPreferencesV1 = {
                v: 1,
                fontMode:
                  preferenceValuesRef.current.get(key)?.fontMode ??
                  next.fontMode ??
                  "default",
                fontFamilyId:
                  preferenceValuesRef.current.get(key)?.fontFamilyId ??
                  next.fontFamilyId ??
                  null,
                ...(preferenceValuesRef.current.get(key) ?? {}),
              };
              for (const field of [
                "fontMode",
                "fontFamilyId",
                ...comicPreferenceFields,
              ] as const) {
                if (field in update)
                  Object.assign(preferences, { [field]: update[field] });
              }
              const response = await api<{ data: { revision: number | null } }>(
                url,
                {
                  method: "PUT",
                  body: JSON.stringify({
                    preferences,
                    expectedRevision:
                      preferenceRevisionsRef.current.get(key) ?? undefined,
                  }),
                },
              );
              preferenceRevisionsRef.current.set(key, response.data.revision);
              preferenceValuesRef.current.set(key, preferences);
            });
        }
      }
      // Do not stop media overlays during typography relayout.
      adapterRef.current?.setTypography(next);
      const generation = relayoutGenerationRef.current;
      window.setTimeout(() => {
        if (
          relayoutActiveRef.current &&
          relayoutGenerationRef.current === generation
        ) {
          relayoutActiveRef.current = false;
          relayoutLocatorRef.current = null;
        }
      }, 800);
    },
    [
      state.typography,
      userId,
      workType,
      seriesPreferencesUrl,
      workPreferencesUrl,
      representationPreferencesUrl,
    ],
  );

  const loadPreferenceScope = useCallback(
    (scope: ReaderPreferenceScope) => {
      if (scope === "session") return;
      const base = globalTypographyRef.current;
      if (!base) return;
      let preferences = { ...base };
      const merge = (value: WorkReaderPreferencesV1 | undefined) => {
        if (!value) return;
        preferences = {
          ...preferences,
          ...(value.fontMode ? { fontMode: value.fontMode } : {}),
          ...(value.fontFamilyId !== undefined
            ? { fontFamilyId: value.fontFamilyId }
            : {}),
          ...comicOverrides(value),
        };
      };
      if (["series", "work"].includes(scope) && seriesPreferencesUrl)
        merge(
          preferenceValuesRef.current.get(`series:${seriesPreferencesUrl}`),
        );
      if (scope === "work" && workPreferencesUrl)
        merge(preferenceValuesRef.current.get(`work:${workPreferencesUrl}`));
      if (scope === "representation") {
        if (seriesPreferencesUrl)
          merge(
            preferenceValuesRef.current.get(`series:${seriesPreferencesUrl}`),
          );
        if (workPreferencesUrl)
          merge(preferenceValuesRef.current.get(`work:${workPreferencesUrl}`));
        if (representationPreferencesUrl)
          merge(
            preferenceValuesRef.current.get(
              `representation:${representationPreferencesUrl}`,
            ),
          );
      }
      dispatch({ type: "SET_TYPOGRAPHY", typography: preferences });
      adapterRef.current?.setTypography(preferences);
    },
    [seriesPreferencesUrl, workPreferencesUrl, representationPreferencesUrl],
  );

  const addBookmark = useCallback(async () => {
    const locator = adapterRef.current?.getLocator();
    if (!locator || !representationId) return;
    await api(bookmarkUrl ?? `/books/${bookSlug}/bookmarks`, {
      method: "POST",
      body: JSON.stringify({ locator, representationId }),
    });
    void touchPresence();
    await refreshBookmarks();
  }, [
    bookSlug,
    bookmarkUrl,
    representationId,
    refreshBookmarks,
    touchPresence,
  ]);

  const completeReading = useCallback(async () => {
    const locator = adapterRef.current?.getLocator();
    if (!locator || !representationId) return;
    await api(progressWriteUrl ?? `/books/${bookSlug}/progress`, {
      method: "PUT",
      body: JSON.stringify({
        locator,
        representationId,
        completed: true,
        clientId: clientIdRef.current,
      }),
    });
  }, [bookSlug, progressWriteUrl, representationId]);

  const removeBookmark = useCallback(
    async (bookmarkId: string) => {
      await api(
        `${bookmarkUrl ?? `/books/${bookSlug}/bookmarks`}/${bookmarkId}`,
        {
          method: "DELETE",
        },
      );
      await refreshBookmarks();
    },
    [bookSlug, bookmarkUrl, refreshBookmarks],
  );

  const createAnnotation = useCallback(
    async (input: {
      note?: string;
      color?: string;
      highlightOnly?: boolean;
    }) => {
      const sel = state.selection;
      const locator =
        sel?.locator ??
        (workType === "comic" ? adapterRef.current?.getLocator() : null);
      if (!locator || !representationId) return;
      await api(annotationUrl ?? `/books/${bookSlug}/annotations`, {
        method: "POST",
        body: JSON.stringify({
          locator,
          highlightText: sel?.text.highlight,
          note: input.highlightOnly ? undefined : input.note,
          color: input.color,
          representationId,
        }),
      });
      dispatch({ type: "SET_SELECTION", selection: null });
      void touchPresence();
      await refreshAnnotations();
    },
    [
      bookSlug,
      workType,
      annotationUrl,
      representationId,
      state.selection,
      refreshAnnotations,
      touchPresence,
    ],
  );

  const deleteAnnotation = useCallback(
    async (annotationId: string) => {
      await api(
        `${annotationUrl ?? `/books/${bookSlug}/annotations`}/${annotationId}`,
        {
          method: "DELETE",
        },
      );
      await refreshAnnotations();
    },
    [bookSlug, annotationUrl, refreshAnnotations],
  );

  const playOverlay = useCallback(async () => {
    try {
      await adapterRef.current?.playOverlay();
    } catch {
      dispatch({ type: "SET_ERROR", error: "overlay_failure" });
    }
  }, []);

  const pauseOverlay = useCallback(() => {
    adapterRef.current?.pauseOverlay();
  }, []);

  const stopOverlay = useCallback(() => {
    adapterRef.current?.stopOverlay();
  }, []);

  const overlayNextSegment = useCallback(async () => {
    await adapterRef.current?.overlayNextSegment();
  }, []);

  const overlayPreviousSegment = useCallback(async () => {
    await adapterRef.current?.overlayPreviousSegment();
  }, []);

  const toggleTts = useCallback(() => {
    if (state.capabilities?.hasMediaOverlays) return;
    const next = !state.ttsEnabled;
    dispatch({ type: "SET_TTS", enabled: next });
    adapterRef.current?.toggleTts(next);
  }, [state.ttsEnabled, state.capabilities?.hasMediaOverlays]);

  const clearSelection = useCallback(() => {
    dispatch({ type: "SET_SELECTION", selection: null });
  }, []);

  const selectRepresentation = useCallback((repId: string) => {
    openedRepRef.current = null;
    dispatch({ type: "SET_REPRESENTATION", representationId: repId });
  }, []);

  const value = useMemo(
    () => ({
      state: {
        ...state,
        bookTitle: workTitle ?? book?.title ?? state.bookTitle,
      },
      goTo,
      goNext,
      goPrevious,
      setPanel,
      toggleControls,
      setTypography,
      loadPreferenceScope,
      addBookmark,
      completeReading,
      removeBookmark,
      refreshBookmarks,
      createAnnotation,
      deleteAnnotation,
      refreshAnnotations,
      playOverlay,
      pauseOverlay,
      stopOverlay,
      overlayNextSegment,
      overlayPreviousSegment,
      toggleTts,
      clearSelection,
      selectRepresentation,
    }),
    [
      state,
      book?.title,
      workTitle,
      goTo,
      goNext,
      goPrevious,
      setPanel,
      toggleControls,
      setTypography,
      loadPreferenceScope,
      addBookmark,
      completeReading,
      removeBookmark,
      refreshBookmarks,
      createAnnotation,
      deleteAnnotation,
      refreshAnnotations,
      playOverlay,
      pauseOverlay,
      stopOverlay,
      overlayNextSegment,
      overlayPreviousSegment,
      toggleTts,
      clearSelection,
      selectRepresentation,
    ],
  );

  return (
    <ReaderSessionContext.Provider value={value}>
      {children}
    </ReaderSessionContext.Provider>
  );
}
