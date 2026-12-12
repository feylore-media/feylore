import { afterTrack, shuffleUpcoming, type RepeatMode } from "../queue";
import {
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
import { cachedSourceResolver } from "../../downloads/playback";
import { api } from "../../app/api";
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
import { readStoredVolume, writeStoredVolume } from "../volume";

const FINISHED_AUTO_DISMISS_MS = 8000;

function createEngineForItem(
  item: PlaybackState["currentItem"],
): PlaybackEngine | null {
  if (!item) return null;
  if (item.mediaKind === "audio") {
    const engine = createAudioEngine();
    engine.setVolume(readStoredVolume());
    return engine;
  }
  if (item.mediaKind === "video") {
    const engine = createVideoEngine();
    engine.setVolume(readStoredVolume());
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

  const sessionTokenRef = useRef(0);
  const engineSessionTokenRef = useRef(0);
  const pendingAutoplayRef = useRef(false);
  const finishedDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [volume, setVolumeState] = useStateVolume();
  const [sleepUntil, setSleepUntil] = useState<number | null>(null);
  const [repeat, setRepeat] = useState<RepeatMode>("off");
  const repeatRef = useRef(repeat);
  repeatRef.current = repeat;
  const setSleepMinutes = useCallback(
    (minutes: number) =>
      setSleepUntil(minutes > 0 ? Date.now() + minutes * 60000 : null),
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
  const [speed, setSpeed] = useState(readSpokenSpeed);
  const speedRef = useRef(speed);
  const playbackRate = isSpoken(state.currentItem) ? speed : 1;
  const setSpokenSpeed = useCallback((rate: number) => {
    if (!spokenSpeeds.includes(rate) || !isSpoken(stateRef.current.currentItem))
      return;
    speedRef.current = rate;
    engineRef.current?.setPlaybackRate?.(rate);
    setSpeed(rate);
    saveSpokenSpeed(rate);
  }, []);

  const beginSession = useCallback(() => {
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
    setSleepUntil(null);
    setRepeat("off");
    pendingAutoplayRef.current = false;
    clearFinishedDismissTimer();
    const snapshot = stateRef.current;
    if (snapshot.status !== "ended") void flushPlaybackProgress(snapshot);
    beginSession();
    destroyEngine();
    dispatch({ type: "STOP_PLAYBACK" });
  }, [beginSession, clearFinishedDismissTimer, destroyEngine]);

  const scheduleFinishedDismiss = useCallback(() => {
    clearFinishedDismissTimer();
    const token = sessionTokenRef.current;
    finishedDismissTimerRef.current = setTimeout(() => {
      if (!isCurrentSession(token)) return;
      stopPlayback();
    }, FINISHED_AUTO_DISMISS_MS);
  }, [clearFinishedDismissTimer, isCurrentSession, stopPlayback]);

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
        const target = afterTrack(current, repeatRef.current);
        if (target >= 0 && target === current.queueIndex) {
          engineRef.current?.seek(0, 0);
          void engineRef.current?.play();
          return;
        }
        if (target >= 0) {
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

  // A track change also emits "loading". Only a new queue item should
  // fetch saved progress and replace the engine.
  useEffect(() => {
    const item = state.currentItem;
    if (!item) return;
    const token = sessionTokenRef.current;
    const controller = new AbortController();
    let cancelled = false;
    pendingAutoplayRef.current = true;

    void (async () => {
      let locator: PlaybackLocator | undefined = item.downloadId
        ? readDownloadPosition(item.downloadId)
        : undefined;
      if (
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
            locator = data?.locator;
        } catch {
          // Keep the device checkpoint when the server cannot be reached.
        }
      }
      if (cancelled || !isCurrentSession(token)) return;
      const sources = item.sources;
      const resolve = item.downloadId
        ? cachedSourceResolver(controller.signal)
        : undefined;
      const point = resumePoint(sources, locator);
      const engine = createEngineForItem(item);
      if (!engine) {
        dispatch({ type: "SET_ERROR", error: "Unsupported media kind" });
        return;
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
      if (point.seconds > 0) engine.seek(point.seconds);
      if (pendingAutoplayRef.current) {
        pendingAutoplayRef.current = false;
        await engine.play();
      } else engine.pause();
    })();

    return () => {
      cancelled = true;
      destroyEngine();
      controller.abort();
    };
  }, [
    state.currentItem,
    destroyEngine,
    isCurrentSession,
    syncEngineState,
    retryCount,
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
    async (
      manifest: PlaybackManifest,
      options?: { append?: boolean; downloadId?: string },
    ) => {
      const shouldBeginSession =
        !options?.append || stateRef.current.queue.length === 0;
      if (shouldBeginSession) {
        changeItem();
      }
      dispatch({
        type: "PLAY_MANIFEST",
        manifest,
        append: options?.append,
        downloadId: options?.downloadId,
        offlineOnly,
      });
    },
    [changeItem, offlineOnly],
  );

  const pause = useCallback(() => {
    pendingAutoplayRef.current = false;
    dispatch({ type: "PAUSE" });
    engineRef.current?.pause();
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
    if (!engineRef.current) pendingAutoplayRef.current = true;
    dispatch({ type: "RESUME" });
    void engineRef.current?.play();
  }, []);

  const seek = useCallback((positionSeconds: number, trackIndex?: number) => {
    engineRef.current?.seek(positionSeconds, trackIndex);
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
      writeStoredVolume(clamped);
      engineRef.current?.setVolume(clamped);
    },
    [setVolumeState],
  );

  const value = useMemo<PlaybackContextValue>(
    () => ({
      state,
      restoreMusic,
      playManifest,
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
      sleepUntil,
      setSleepMinutes,
      repeat,
      setRepeat,
      shuffle,
      setSpokenSpeed,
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
      pause,
      resume,
      seek,
      stopPlayback,
      replay,
      setVolume,
      volume,
      playbackRate,
      sleepUntil,
      setSleepMinutes,
      repeat,
      setRepeat,
      shuffle,
      setSpokenSpeed,
    ],
  );

  return (
    <PlaybackContext.Provider value={value}>
      {children}
    </PlaybackContext.Provider>
  );
}

function useStateVolume(): [number, (volume: number) => void] {
  const [volume, setVolumeState] = useState(readStoredVolume);
  return [volume, setVolumeState];
}
