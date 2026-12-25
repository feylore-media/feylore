import {
  decodeSong,
  canSchedule,
  ScheduledSong,
} from "../engine/ScheduledSong";
import { AudioEngine } from "../engine/AudioEngine";
import { afterTrack, shuffleUpcoming, type RepeatMode } from "../queue";
import {
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { PlaybackContext, type PlaybackContextValue } from "./PlaybackContext";
import type { PlaybackManifest } from "@shared/playback";
import type { PlaybackLocator } from "@shared/playback";
import { resumePoint } from "../timeline";
import {
  downloadCheckpoint,
  pendingPosition,
  readDownloadPosition,
} from "../../downloads/position";
import { AuthContext } from "../../app/auth-context";
import type { DownloadPublic } from "@shared/downloads";
import {
  currentDownloadMarker,
  downloadAccount,
  offlineMarker,
} from "../../downloads/offlineSession";
import { holdPlayback } from "../../downloads/playbackLocks";
import {
  downloadedManifest,
  cachedSourceResolver,
} from "../../downloads/playback";
import { toAbsoluteApiUrl } from "../../lib/urls";
import { useAccountApi } from "../../app/useAccountApi";
import { createAudioEngine } from "../engine/AudioEngine";
import { createVideoEngine, VideoEngine } from "../engine/VideoEngine";
import type { PlaybackEngine } from "../engine/PlaybackEngine";
import {
  createInitialPlaybackState,
  playbackReducer,
  type PlaybackState,
} from "./playbackReducer";
import {
  bindMediaSession,
  updateMediaPosition,
} from "../mediaSession/bindMediaSession";
import {
  flushPlaybackProgress,
  usePlaybackProgressSync,
} from "../persistence/usePlaybackProgress";
import { usePlayerPresence } from "../../presence/usePlayerPresence";
import {
  isSpoken,
  readSpokenSpeed,
  saveSpokenSpeed,
  spokenSpeeds,
} from "../speed";
import type { PlaybackSettings } from "@shared/settings";
import { readStoredVolume, writeStoredVolume } from "../volume";

const FINISHED_AUTO_DISMISS_MS = 8000;
const DEFAULT_PLAYBACK_PREFERENCES: PlaybackSettings = {
  progressSyncEnabled: true,
  defaultSpokenSpeed: 1,
  skipBackwardSeconds: 15,
  skipForwardSeconds: 30,
  silenceSkippingEnabled: false,
  defaultVolume: 1,
  gaplessPlayback: true,
  replayGainMode: "off",
  replayGainPreampDb: 0,
  crossfadeSeconds: 0,
  autoplayNextEpisode: true,
  captionsEnabledByDefault: false,
  preferredCaptionLanguage: null,
};

function createEngineForItem(
  item: PlaybackState["currentItem"],
  prepared?: HTMLAudioElement,
  userId?: string,
): PlaybackEngine | null {
  if (!item) return null;
  if (item.mediaKind === "audio") {
    const engine = createAudioEngine(prepared ? () => prepared : undefined);
    engine.setVolume(readStoredVolume(userId));
    return engine;
  }
  if (item.mediaKind === "video") {
    const engine = createVideoEngine();
    engine.setVolume(readStoredVolume(userId));
    return engine;
  }
  return null;
}

export function PlaybackProvider({
  children,
  offlineOnly = false,
}: {
  children: React.ReactNode;
  offlineOnly?: boolean;
}) {
  const api = useAccountApi();
  const [state, dispatch] = useReducer(
    playbackReducer,
    undefined,
    createInitialPlaybackState,
  );
  const engineRef = useRef<PlaybackEngine | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [videoEngine, setVideoEngine] = useState<VideoEngine | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  const userId = useContext(AuthContext)?.user?.id;
  const [offlineAccount] = useState(() =>
    offlineOnly ? currentDownloadMarker() : null,
  );
  const marker = offlineOnly ? offlineAccount : downloadAccount(userId);
  const downloadRequest = useRef(0);
  const startup = useRef<{ seek?: { seconds: number; index?: number } } | null>(
    null,
  );
  const sessionTokenRef = useRef(0);
  const engineSessionTokenRef = useRef(0);
  const pendingAutoplayRef = useRef(false);
  const finishedDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [volume, setVolumeState] = useStateVolume(userId);
  const [preferences, setPreferences] = useState<PlaybackSettings>(
    DEFAULT_PLAYBACK_PREFERENCES,
  );
  const [chapterSleep, setChapterSleep] = useState(false);
  const chapterRef = useRef(false);

  const [sleepUntil, setSleepUntil] = useState<number | null>(null);
  const [repeat, setRepeat] = useState<RepeatMode>("off");
  const repeatRef = useRef(repeat);
  repeatRef.current = repeat;
  const setSleepMinutes = useCallback(
    (
      minutes: number,
      chapters?: PlaybackManifest["sources"][number]["chapters"],
    ) => {
      setChapterSleep(minutes === -1);
      chapterRef.current = false;
      engineRef.current?.setChapterStop?.(
        minutes === -1
          ? (final) => {
              chapterRef.current = final;
              setChapterSleep(false);
            }
          : null,
        chapters,
      );
      setSleepUntil(minutes > 0 ? Date.now() + minutes * 60000 : null);
    },
    [],
  );
  const shuffle = useCallback(
    () =>
      dispatch({
        type: "ORDER_QUEUE",
        order: shuffleUpcoming(stateRef.current),
      }),
    [],
  );
  const [speed, setSpeed] = useState(() => readSpokenSpeed(userId));
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const playbackRate = isSpoken(state.currentItem) ? speed : 1;
  const setSpokenSpeed = useCallback(
    (rate: number) => {
      if (
        !spokenSpeeds.includes(rate) ||
        !isSpoken(stateRef.current.currentItem)
      )
        return;
      speedRef.current = rate;
      engineRef.current?.setPlaybackRate?.(rate);
      setSpeed(rate);
      saveSpokenSpeed(rate, userId);
    },
    [userId],
  );

  useEffect(() => {
    setSpeed(readSpokenSpeed(userId));
    setVolumeState(readStoredVolume(userId));
    if (!userId || offlineOnly) {
      setPreferences(DEFAULT_PLAYBACK_PREFERENCES);
      return;
    }
    let active = true;
    const loadPrefs = () => {
      void api<{ data: PlaybackSettings }>("/settings/playback")
        .then((res) => {
          if (!active) return;
          const next = { ...DEFAULT_PLAYBACK_PREFERENCES, ...res.data };
          setPreferences(next);
          if (spokenSpeeds.includes(next.defaultSpokenSpeed)) {
            speedRef.current = next.defaultSpokenSpeed;
            setSpeed(next.defaultSpokenSpeed);
            saveSpokenSpeed(next.defaultSpokenSpeed, userId);
            if (isSpoken(stateRef.current.currentItem)) {
              engineRef.current?.setPlaybackRate?.(next.defaultSpokenSpeed);
            }
          }
          const vol = Math.min(1, Math.max(0, next.defaultVolume));
          setVolumeState(vol);
          writeStoredVolume(vol, userId);
          engineRef.current?.setVolume(vol);
        })
        .catch(() => {
          // Retain cached/default playback preferences when offline.
        });
    };
    loadPrefs();
    window.addEventListener("feylore:playback-settings-changed", loadPrefs);
    return () => {
      active = false;
      window.removeEventListener(
        "feylore:playback-settings-changed",
        loadPrefs,
      );
    };
  }, [api, offlineOnly, setVolumeState, userId]);

  const beginSession = useCallback(() => {
    downloadRequest.current++;
    startup.current = null;
    sessionTokenRef.current += 1;
    return sessionTokenRef.current;
  }, []);

  const isCurrentSession = useCallback((token: number) => {
    return token === sessionTokenRef.current;
  }, []);

  const clearFinishedDismissTimer = useCallback(() => {
    if (finishedDismissTimerRef.current) {
      clearTimeout(finishedDismissTimerRef.current);
      finishedDismissTimerRef.current = null;
    }
  }, []);

  const destroyEngine = useCallback(() => {
    engineSessionTokenRef.current += 1;
    engineRef.current?.destroy();
    engineRef.current = null;
    setVideoEngine(null);
  }, []);

  const stopPlayback = useCallback(() => {
    setSleepMinutes(0);
    setRepeat("off");
    pendingAutoplayRef.current = false;
    clearFinishedDismissTimer();
    const snapshot = stateRef.current;
    if (snapshot.status !== "ended") void flushPlaybackProgress(snapshot);
    beginSession();
    destroyEngine();
    dispatch({ type: "STOP_PLAYBACK" });
  }, [beginSession, clearFinishedDismissTimer, destroyEngine, setSleepMinutes]);

  useEffect(() => {
    const invalidate = () => {
      downloadRequest.current++;
    };
    const check = (event: StorageEvent) => {
      if (event.key && event.key !== offlineMarker) return;
      invalidate();
      if (stateRef.current.queue.some((item) => item.downloadId))
        stopPlayback();
    };
    window.addEventListener("storage", check);
    return () => {
      invalidate();
      window.removeEventListener("storage", check);
    };
  }, [stopPlayback]);

  const scheduleFinishedDismiss = useCallback(() => {
    clearFinishedDismissTimer();
    const token = sessionTokenRef.current;
    finishedDismissTimerRef.current = setTimeout(() => {
      if (!isCurrentSession(token)) return;
      stopPlayback();
    }, FINISHED_AUTO_DISMISS_MS);
  }, [clearFinishedDismissTimer, isCurrentSession, stopPlayback]);

  const [scheduled, setScheduled] = useState<ScheduledSong | null>(null);
  const [gapless, setGapless] = useState(false);
  const gaplessPrefRef = useRef(preferences.gaplessPlayback);
  gaplessPrefRef.current = preferences.gaplessPlayback;
  const context = useRef<AudioContext | null>(null);
  const handoff = useRef<ScheduledSong | undefined>(undefined);
  const restart = useRef<{
    item: PlaybackState["currentItem"];
    seconds: number;
    play: boolean;
  } | null>(null);
  const endGapless = useCallback(() => {
    handoff.current?.destroy();
    handoff.current = undefined;
    void context.current?.close().catch(() => {});
    context.current = null;
  }, []);
  useEffect(() => endGapless, [endGapless]);
  useEffect(() => {
    if (state.currentItem?.subject.type !== "track") {
      if (gapless) {
        endGapless();
        setGapless(false);
      }
      return;
    }
    if (preferences.gaplessPlayback && !gapless && !context.current) {
      try {
        context.current = new AudioContext();
        void context.current.resume().catch(() => {});
        setGapless(true);
      } catch {
        // AudioContext unavailable in restricted environments.
      }
    }
  }, [state.currentItem, gapless, endGapless, preferences.gaplessPlayback]);
  const toggleGapless = useCallback(() => {
    const current = stateRef.current;
    if (!current.currentItem || !engineRef.current) return;
    if (context.current) endGapless();
    else {
      try {
        context.current = new AudioContext();
        void context.current.resume().catch(() => {});
      } catch {
        return;
      }
    }
    restart.current = {
      item: current.currentItem,
      seconds: engineRef.current.getPosition(),
      play: current.status === "playing",
    };
    setGapless(!!context.current);
    setRetryCount((n) => n + 1);
  }, [endGapless]);

  const syncEngineState = useCallback(
    (
      token: number,
      engineState: {
        trackIndex: number;
        status: PlaybackState["status"];
        positionSeconds: number;
        durationSeconds: number | null;
        error: string | null;
      },
    ) => {
      if (!isCurrentSession(token)) return;

      dispatch({
        type: "ENGINE_STATE",
        trackIndex: engineState.trackIndex,
        status: engineState.status,
        positionSeconds: engineState.positionSeconds,
        durationSeconds: engineState.durationSeconds,
        error: engineState.error,
      });

      if (engineState.status === "ended") {
        const current = stateRef.current;
        void flushPlaybackProgress({
          ...current,
          trackIndex: engineState.trackIndex,
          status: "ended",
          positionSeconds: engineState.positionSeconds,
          durationSeconds: engineState.durationSeconds,
        });
        const target = chapterRef.current
          ? -1
          : afterTrack(current, repeatRef.current);
        chapterRef.current = false;
        if (target >= 0 && target === current.queueIndex) {
          engineRef.current?.seek(0, 0);
          void engineRef.current?.play();
          return;
        }
        if (target >= 0) {
          if (engineRef.current instanceof ScheduledSong)
            handoff.current = engineRef.current.takeNext(current.queue[target]);
          dispatch({ type: "PLAY_QUEUE_INDEX", index: target });
          return;
        }
        dispatch({ type: "SESSION_ENDED" });
        if (current.sessionMode !== "persistent") {
          scheduleFinishedDismiss();
        }
      }
    },
    [isCurrentSession, scheduleFinishedDismiss],
  );

  const reconnects = useRef(0);
  useEffect(() => {
    reconnects.current = 0;
  }, [state.currentItem]);
  useEffect(() => {
    if (state.currentItem?.subject.type !== "live_tv_channel") return;
    if (state.status === "playing") {
      const stable = setTimeout(() => {
        reconnects.current = 0;
      }, 30000);
      return () => clearTimeout(stable);
    }
    if (
      (state.status !== "error" && state.status !== "ended") ||
      reconnects.current >= 3
    )
      return;
    const timer = setTimeout(
      () => {
        reconnects.current++;
        setRetryCount((n) => n + 1);
      },
      1000 * 2 ** reconnects.current,
    );
    return () => clearTimeout(timer);
  }, [state.currentItem, state.status, retryCount]);

  const warm = useRef<{
    item: PlaybackState["currentItem"];
    audio: HTMLAudioElement;
  } | null>(null);
  const releaseWarm = useCallback(() => {
    const entry = warm.current;
    warm.current = null;
    if (entry) {
      entry.audio.removeAttribute("src");
      entry.audio.load();
    }
  }, []);
  useEffect(() => releaseWarm, [releaseWarm]);
  // Warm just one upcoming song. The active engine takes ownership on handoff.
  const upcoming = state.queue[afterTrack(state, repeatRef.current)];
  useEffect(() => {
    if (gapless) {
      releaseWarm();
      const engine = scheduled;
      const audio = context.current;
      if (
        !(engine instanceof ScheduledSong) ||
        engine.item !== state.currentItem ||
        !audio
      )
        return;
      engine.replaceNext();
      if (
        !upcoming ||
        upcoming === state.currentItem ||
        !canSchedule(upcoming) ||
        state.status !== "playing"
      )
        return;
      const controller = new AbortController();
      void decodeSong(
        audio,
        upcoming,
        controller.signal,
        preferences.replayGainMode,
        preferences.replayGainPreampDb,
      )
        .then((song) => {
          if (controller.signal.aborted || engine !== engineRef.current)
            song?.destroy();
          else engine.replaceNext(song);
        })
        .catch(() => {
          /* Fall back at the next boundary. */
        });
      return () => controller.abort();
    }
    if (warm.current?.item === state.currentItem) return;
    if (warm.current && warm.current.item !== upcoming) releaseWarm();
    if (
      warm.current ||
      state.status !== "playing" ||
      state.currentItem?.subject.type !== "track" ||
      !upcoming ||
      upcoming === state.currentItem ||
      upcoming.subject.type !== "track" ||
      upcoming.downloadId ||
      upcoming.offlineOnly ||
      !upcoming.sources[0] ||
      !navigator.onLine ||
      (navigator as Navigator & { connection?: { saveData?: boolean } })
        .connection?.saveData
    )
      return;
    const audio = new Audio();
    audio.preload = "auto";
    audio.src = toAbsoluteApiUrl(upcoming.sources[0].url);
    warm.current = { item: upcoming, audio };
  }, [
    state.status,
    state.currentItem,
    upcoming,
    releaseWarm,
    gapless,
    scheduled,
  ]);

  // A track change also emits "loading". Only a new queue item should
  // fetch saved progress and replace the engine.
  useEffect(() => {
    const item = state.currentItem;
    chapterRef.current = false;
    setChapterSleep(false);
    if (handoff.current && handoff.current.item !== item) {
      handoff.current.destroy();
      handoff.current = undefined;
    }
    if (!item) return;
    const inherited = handoff.current;
    handoff.current = undefined;
    const resumeAt = restart.current?.item === item ? restart.current : null;
    restart.current = null;
    const token = sessionTokenRef.current;
    const controller = new AbortController();
    let cancelled = false;
    const intent: { seek?: { index?: number; seconds: number } } = {};
    startup.current = intent;
    pendingAutoplayRef.current = resumeAt?.play ?? true;

    void (async () => {
      if (item.downloadId) {
        try {
          await holdPlayback(item.downloadId, controller.signal);
          if (cancelled || !isCurrentSession(token)) return;
          if (!marker || currentDownloadMarker() !== marker) {
            stopPlayback();
            return;
          }
        } catch {
          if (!cancelled && isCurrentSession(token)) stopPlayback();
          return;
        }
      }
      let locator: PlaybackLocator | undefined = item.downloadId
        ? readDownloadPosition(item.downloadId)
        : undefined;
      if (
        !resumeAt &&
        !inherited &&
        item.subject.type !== "live_tv_channel" &&
        !item.offlineOnly &&
        !(
          item.downloadId &&
          (!navigator.onLine ||
            pendingPosition(downloadCheckpoint(item.downloadId)))
        )
      ) {
        try {
          const { data } = await api<{
            data: {
              locator: PlaybackLocator;
              representationId?: string | null;
            } | null;
          }>(
            `/playback/progress?subjectType=${encodeURIComponent(item.subject.type)}&subjectId=${encodeURIComponent(item.subject.id)}`,
            { signal: controller.signal },
          );
          if (
            !data?.representationId ||
            data.representationId === item.representationId
          )
            locator = data?.locator ?? locator;
        } catch {
          // Keep the device checkpoint when the server cannot be reached.
        }
      }
      if (cancelled || !isCurrentSession(token)) return;
      const sources = item.sources;
      const cached = item.downloadId
        ? cachedSourceResolver(controller.signal)
        : undefined;
      const resolve = cached
        ? async (source: (typeof sources)[number]) => {
            const url = await cached(source);
            if (!marker || currentDownloadMarker() !== marker) {
              if (!cancelled && isCurrentSession(token)) stopPlayback();
              throw new Error("Download account changed");
            }
            return url;
          }
        : undefined;
      const point = resumeAt
        ? { index: 0, seconds: resumeAt.seconds }
        : resumePoint(sources, locator);
      const song =
        inherited ??
        (context.current
          ? await decodeSong(
              context.current,
              item,
              controller.signal,
              preferences.replayGainMode,
              preferences.replayGainPreampDb,
            ).catch(
              () => undefined,
            )
          : undefined);
      if (cancelled || !isCurrentSession(token)) {
        song?.destroy();
        return;
      }
      const prepared =
        warm.current?.item === item ? warm.current.audio : undefined;
      if (prepared) warm.current = null;
      setScheduled(song ?? null);
      const engine: PlaybackEngine | null =
        song ?? createEngineForItem(item, prepared, userId);
      if (song) song.setVolume(readStoredVolume(userId));
      if (!engine) {
        dispatch({ type: "SET_ERROR", error: "Unsupported media kind" });
        return;
      }
      if (engine instanceof AudioEngine) {
        engine.setSilenceSkipping(
          preferences.silenceSkippingEnabled && isSpoken(item),
        );
      }
      engineRef.current = engine;
      if (isSpoken(item)) engine.setPlaybackRate?.(speedRef.current);
      if (engine instanceof VideoEngine) setVideoEngine(engine);
      const engineToken = ++engineSessionTokenRef.current;
      let failed = false;
      engine.onStateChange((event) => {
        if (
          cancelled ||
          engineSessionTokenRef.current !== engineToken ||
          event.status === "idle"
        )
          return;
        failed = event.status === "error";
        syncEngineState(token, event);
      });
      await engine.load(sources, point.index, resolve);
      if (cancelled || !isCurrentSession(token) || failed) return;
      startup.current = null;
      if (intent.seek)
        engine.seek(intent.seek.seconds, intent.seek.index ?? point.index);
      else if (point.seconds > 0) engine.seek(point.seconds);
      if (pendingAutoplayRef.current) {
        pendingAutoplayRef.current = false;
        await engine.play();
      } else engine.pause();
    })();

    return () => {
      cancelled = true;
      if (startup.current === intent) startup.current = null;
      destroyEngine();
      setScheduled(null);
      controller.abort();
    };
  }, [
    state.currentItem,
    destroyEngine,
    isCurrentSession,
    syncEngineState,
    retryCount,
    api,
    marker,
    stopPlayback,
    userId,
  ]);

  useEffect(() => {
    return () => {
      clearFinishedDismissTimer();
    };
  }, [clearFinishedDismissTimer]);

  usePlaybackProgressSync(state);
  usePlayerPresence(state);

  const changeItem = useCallback(() => {
    clearFinishedDismissTimer();
    if (stateRef.current.status !== "ended")
      void flushPlaybackProgress(stateRef.current);
    beginSession();
    destroyEngine();
  }, [beginSession, clearFinishedDismissTimer, destroyEngine]);

  const restoreMusic = useCallback(
    (
      tracks: PlaybackManifest[],
      index: number,
      expected: PlaybackState["queue"],
    ) => {
      if (stateRef.current.queue !== expected || !tracks[index])
        throw Error("Queue changed");
      changeItem();
      dispatch({ type: "RESTORE_MUSIC", tracks, index });
    },
    [changeItem],
  );

  const playQueueIndex = useCallback(
    (index: number) => {
      const current = stateRef.current;
      if (!current.queue[index] || index === current.queueIndex) return;
      changeItem();
      dispatch({ type: "PLAY_QUEUE_INDEX", index });
    },
    [changeItem],
  );

  const previous = useCallback(() => {
    const index = stateRef.current.queueIndex;
    if (index === 0) engineRef.current?.seek(0, 0);
    else playQueueIndex(index - 1);
  }, [playQueueIndex]);

  const next = useCallback(
    () => playQueueIndex(stateRef.current.queueIndex + 1),
    [playQueueIndex],
  );
  const removeFromQueue = useCallback(
    (index: number) => {
      if (stateRef.current.queueIndex === index && index >= 0) changeItem();
      dispatch({ type: "REMOVE_FROM_QUEUE", index });
    },
    [changeItem],
  );

  const playManifest = useCallback(
    async (manifest: PlaybackManifest, options?: { append?: boolean }) => {
      const shouldBeginSession =
        !options?.append || stateRef.current.queue.length === 0;
      if (shouldBeginSession) {
        changeItem();
      }
      dispatch({
        type: "PLAY_MANIFEST",
        manifest,
        append: options?.append,
        offlineOnly,
      });
    },
    [changeItem, offlineOnly],
  );

  const playDownload = useCallback(
    async (download: DownloadPublic) => {
      const request = ++downloadRequest.current;
      if (!marker || currentDownloadMarker() !== marker)
        throw new Error("Download account changed");
      const manifest = await downloadedManifest(download);
      if (request !== downloadRequest.current) return;
      if (currentDownloadMarker() !== marker)
        throw new Error("Download account changed");
      changeItem();
      dispatch({
        type: "PLAY_MANIFEST",
        manifest,
        downloadId: download.id,
        offlineOnly,
      });
    },
    [changeItem, marker, offlineOnly],
  );

  const pause = useCallback(() => {
    pendingAutoplayRef.current = false;
    dispatch({ type: "PAUSE" });
    if (!startup.current) engineRef.current?.pause();
  }, []);

  const spoken = isSpoken(state.currentItem);
  useEffect(() => {
    if (!sleepUntil) return;
    if (!spoken) {
      setSleepUntil(null);
      return;
    }
    const check = () => {
      if (Date.now() >= sleepUntil) {
        setSleepUntil(null);
        pause();
      }
    };
    const timer = setTimeout(check, Math.max(0, sleepUntil - Date.now()));
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [sleepUntil, spoken, pause]);

  const resume = useCallback(() => {
    pendingAutoplayRef.current = true;
    dispatch({ type: "RESUME" });
    if (!startup.current) void engineRef.current?.play();
  }, []);

  const seek = useCallback((positionSeconds: number, trackIndex?: number) => {
    if (startup.current)
      startup.current.seek = { seconds: positionSeconds, index: trackIndex };
    else engineRef.current?.seek(positionSeconds, trackIndex);
  }, []);

  const replay = useCallback(() => {
    clearFinishedDismissTimer();
    engineRef.current?.seek(0, 0);
    void engineRef.current?.play();
  }, [clearFinishedDismissTimer]);

  useEffect(() => {
    return bindMediaSession({
      state: {
        currentItem: state.currentItem,
        status: state.status,
      },
      position: () => stateRef.current,
      onPlay: state.status === "ended" ? replay : resume,
      onPause: pause,
      onSeek: seek,
      onPrevious: previous,
      onNext: next,
    });
  }, [
    state.currentItem,
    state.status,
    replay,
    resume,
    pause,
    seek,
    previous,
    next,
  ]);

  useEffect(() => {
    if (
      !state.currentItem ||
      state.currentItem.subject.type === "live_tv_channel"
    )
      return;
    updateMediaPosition(
      state.positionSeconds,
      state.durationSeconds,
      playbackRate,
    );
  }, [
    playbackRate,
    state.currentItem,
    state.positionSeconds,
    state.durationSeconds,
    state.status,
  ]);

  useEffect(() => () => updateMediaPosition(0, null), [state.currentItem]);

  const setVolume = useCallback(
    (nextVolume: number) => {
      const clamped = Math.min(1, Math.max(0, nextVolume));
      setVolumeState(clamped);
      writeStoredVolume(clamped, userId);
      engineRef.current?.setVolume(clamped);
    },
    [setVolumeState, userId],
  );

  const toggleSilenceSkipping = useCallback(() => {
    setPreferences((prev) => {
      const nextEnabled = !prev.silenceSkippingEnabled;
      const engine = engineRef.current;
      if (engine instanceof AudioEngine) {
        engine.setSilenceSkipping(
          nextEnabled && isSpoken(stateRef.current.currentItem),
        );
      }
      return { ...prev, silenceSkippingEnabled: nextEnabled };
    });
  }, []);

  const value = useMemo<PlaybackContextValue>(
    () => ({
      state,
      restoreMusic,
      playManifest,
      playDownload,
      pause,
      resume,
      seek,
      videoEngine,
      playQueueIndex,
      next,
      previous,
      removeFromQueue,
      stopPlayback,
      replay,
      retry: () => setRetryCount((count) => count + 1),
      setExpanded: (expanded) => dispatch({ type: "SET_EXPANDED", expanded }),
      setVolume,
      volume,
      playbackRate,
      chapterSleep,
      sleepUntil,
      setSleepMinutes,
      gapless,
      toggleGapless,
      repeat,
      setRepeat,
      shuffle,
      setSpokenSpeed,
      toggleSilenceSkipping,
      preferences,
    }),
    [
      state,
      restoreMusic,
      playQueueIndex,
      videoEngine,
      next,
      previous,
      removeFromQueue,
      playManifest,
      playDownload,
      pause,
      resume,
      seek,
      stopPlayback,
      replay,
      setVolume,
      volume,
      playbackRate,
      chapterSleep,
      sleepUntil,
      setSleepMinutes,
      gapless,
      toggleGapless,
      repeat,
      setRepeat,
      shuffle,
      setSpokenSpeed,
      toggleSilenceSkipping,
      preferences,
    ],
  );

  return (
    <PlaybackContext.Provider value={value}>
      {children}
    </PlaybackContext.Provider>
  );
}

function useStateVolume(userId?: string): [number, (volume: number) => void] {
  const [volume, setVolumeState] = useState(() => readStoredVolume(userId));
  return [volume, setVolumeState];
}
