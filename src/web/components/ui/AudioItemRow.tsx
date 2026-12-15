import type { CSSProperties, ReactNode } from "react";
import { Icon } from "../icons/Icon";
import { UiPauseIcon, UiPlayIcon } from "../icons/ui-icons";
import styles from "./audio-item-row.module.css";

/** Shared presentation for sequential audio entries; playback behavior stays with each domain. */
export function AudioItemRow({
  artwork,
  title,
  subtitle,
  duration,
  progress,
  playbackState,
  actions,
  marker,
  layout,
  progressLabel,
}: {
  artwork?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  duration?: ReactNode;
  progress?: number;
  playbackState?: { state: "playing" | "paused"; label: string };
  actions?: ReactNode;
  marker?: ReactNode;
  layout?: {
    index: number;
    style?: CSSProperties;
    measureRef?: (element: HTMLElement | null) => void;
  };
  progressLabel?: string;
}) {
  return (
    <li
      ref={layout?.measureRef}
      data-index={layout?.index}
      data-virtual-index={layout?.index}
      style={layout?.style}
      className={styles.row}
    >
      <div className={styles.leading}>
        {marker != null && <span className={styles.marker}>{marker}</span>}
        {artwork != null && <span className={styles.artwork}>{artwork}</span>}
      </div>
      <div className={styles.body}>
        <div className={styles.titleLine}>
          <div className={styles.title}>{title}</div>
          {playbackState != null && (
            <span
              className={styles.playbackState}
              data-state={playbackState.state}
              role="status"
              aria-label={playbackState.label}
              title={playbackState.label}
            >
              <Icon
                icon={
                  playbackState.state === "playing" ? UiPlayIcon : UiPauseIcon
                }
                size="sm"
              />
            </span>
          )}
        </div>
        {subtitle != null && <div className={styles.subtitle}>{subtitle}</div>}
        {progress != null && (
          <div
            className={styles.progress}
            role="progressbar"
            aria-label={
              progressLabel ??
              `${typeof title === "string" ? title : "Audio item"} progress`
            }
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(Math.max(0, Math.min(1, progress)) * 100)}
          >
            <span
              style={{ width: `${Math.max(0, Math.min(1, progress)) * 100}%` }}
            />
          </div>
        )}
      </div>
      {duration != null && <span className={styles.duration}>{duration}</span>}
      {actions != null && <div className={styles.actions}>{actions}</div>}
    </li>
  );
}
