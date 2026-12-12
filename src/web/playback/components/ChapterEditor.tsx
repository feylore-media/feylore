import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { PlaybackSource } from "@shared/playback";
import { updateChapter } from "../personalChapters";
import { formatPlaybackTime } from "./playbackUtils";
import styles from "../playback.module.css";

export function ChapterEditor({
  source,
  storageKey,
  seconds,
  active,
  changed,
}: {
  source: PlaybackSource;
  storageKey: string;
  seconds: number;
  active?: number;
  changed: () => void;
}) {
  const { t } = useTranslation("playback");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const current = source.chapters?.find((c) => c.startSeconds === active);
  function save(at?: number, name?: string | null) {
    try {
      if (at === undefined) localStorage.removeItem(storageKey);
      else
        localStorage.setItem(
          storageKey,
          JSON.stringify(updateChapter(source, at, name ?? null)),
        );
      setTitle("");
      setMessage(t("chapterSaved"));
      changed();
    } catch {
      setMessage(t("chapterError"));
    }
  }
  return (
    <details className={styles.chapters}>
      <summary>{t("editChapters")}</summary>
      <p>{t("chapterDevice")}</p>
      <label>
        {t("chapterName")}
        <input
          maxLength={160}
          value={title}
          onChange={(event) => {
            setTitle(event.target.value);
            setMessage("");
          }}
        />
      </label>
      <button
        type="button"
        className={styles.playerButton}
        disabled={
          !title.trim() ||
          !!source.chapters?.some((c) => c.startSeconds === seconds)
        }
        onClick={() => save(seconds, title)}
      >
        {t("chapterHere", { time: formatPlaybackTime(seconds) })}
      </button>
      {current && (
        <>
          <button
            type="button"
            className={styles.playerButton}
            disabled={!title.trim()}
            onClick={() => save(active, title)}
          >
            {t("chapterRename")}
          </button>
          <button
            type="button"
            className={styles.playerButton}
            onClick={() => {
              if (
                window.confirm(
                  t("removeCurrentChapter", { title: current.title }),
                )
              )
                save(active, null);
            }}
          >
            {t("chapterRemove")}
          </button>
        </>
      )}
      <button
        type="button"
        className={styles.playerButton}
        onClick={() => {
          if (window.confirm(t("resetChapterList"))) save();
        }}
      >
        {t("chapterReset")}
      </button>
      <p role="status">{message}</p>
    </details>
  );
}
