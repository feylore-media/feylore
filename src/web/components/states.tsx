import { useTranslation } from "react-i18next";
import { Button } from "./primitives";
import styles from "./states.module.css";

export function EmptyState({
  titleKey,
  detailKey,
  ns = "empty",
  title,
  detail,
  compact = false,
  action,
}: {
  titleKey?: string;
  detailKey?: string;
  ns?: string;
  title?: string;
  detail?: string;
  compact?: boolean;
  action?: React.ReactNode;
}) {
  const { t } = useTranslation(ns);
  const resolvedTitle = title ?? (titleKey ? t(titleKey) : "");
  const resolvedDetail = detail ?? (detailKey ? t(detailKey) : undefined);

  if (compact) {
    return (
      <div className={styles.emptyCompact}>
        {resolvedTitle ? (
          <p className={styles.titleCompact}>{resolvedTitle}</p>
        ) : null}
        {resolvedDetail ? (
          <p className={styles.detail}>{resolvedDetail}</p>
        ) : null}
        {action ? <div className={styles.actionRow}>{action}</div> : null}
      </div>
    );
  }

  return (
    <div className={styles.empty}>
      <h2 className={styles.title}>{resolvedTitle}</h2>
      {resolvedDetail && <p className={styles.detail}>{resolvedDetail}</p>}
      {action ? <div className={styles.actionRow}>{action}</div> : null}
    </div>
  );
}

export function LoadingState() {
  const { t } = useTranslation("common");
  return <div className={styles.empty}>{t("loading")}</div>;
}

export function ErrorState({
  message,
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  const { t } = useTranslation("common");
  return (
    <div className={styles.empty} role="alert">
      <h2 className={styles.title}>{message ?? t("error")}</h2>
      {onRetry && (
        <Button type="button" onClick={onRetry}>
          {t("retry")}
        </Button>
      )}
    </div>
  );
}

export function PlaceholderPage() {
  return <EmptyState titleKey="notAvailable" detailKey="notAvailableDetail" />;
}
