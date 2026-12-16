import { Icon } from "../icons/Icon";
import { UiInfoIcon } from "../icons/ui-icons";
import styles from "./forms.module.css";

export type NoticeTone = "info" | "warning" | "danger" | "neutral";

export interface NoticeProps {
  tone?: NoticeTone;
  title?: string;
  children: React.ReactNode;
  role?: "status" | "alert" | "note";
  action?: React.ReactNode;
  className?: string;
}

const TONE_CLASS: Record<NoticeTone, string> = {
  info: styles.noticeInfo,
  warning: styles.noticeWarning,
  danger: styles.noticeDanger,
  neutral: styles.noticeNeutral,
};

/**
 * Shared inline notice/callout for administrator restrictions, missing permissions,
 * unavailable capabilities, and non-blocking warnings.
 */
export function Notice({
  tone = "neutral",
  title,
  children,
  role = tone === "danger" ? "alert" : "status",
  action,
  className = "",
}: NoticeProps) {
  return (
    <div
      role={role}
      className={`${styles.notice} ${TONE_CLASS[tone]} ${className}`}
    >
      <span className={styles.noticeIcon} aria-hidden="true">
        <Icon icon={UiInfoIcon} size="sm" />
      </span>
      <div className={styles.noticeBody}>
        {title ? <p className={styles.noticeTitle}>{title}</p> : null}
        <div className={styles.noticeContent}>{children}</div>
        {action ? <div className={styles.noticeAction}>{action}</div> : null}
      </div>
    </div>
  );
}
