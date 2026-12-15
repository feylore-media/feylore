import { useTranslation } from "react-i18next";
import styles from "./people.module.css";

const CREATIVE_WORK_TYPES = new Set([
  "book",
  "audiobook",
  "album",
  "track",
  "movie",
  "tvShow",
  "podcast",
]);

export function CreatorCreditCounts({
  counts,
}: {
  counts?: Record<string, number>;
}) {
  const { t } = useTranslation("people");
  const rows = Object.entries(counts ?? {}).filter(
    ([type, count]) => CREATIVE_WORK_TYPES.has(type) && count > 0,
  );
  if (rows.length === 0) return null;

  return (
    <span className={styles.cardCounts}>
      {rows.map(([type, count]) => (
        <span key={type}>
          {t("creditCount", {
            count,
            type: t(`creditType_${type}`, { count, defaultValue: type }),
          })}
        </span>
      ))}
    </span>
  );
}
