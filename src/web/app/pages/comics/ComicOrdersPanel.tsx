import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../../api";
import { Link } from "react-router";
import { LoadingState } from "../../../components/states";
import styles from "./comics.module.css";

interface ComicOrderEntry {
  orderId: string;
  entryId: string;
  orderName: string;
  shelfId: string;
  shelfName: string;
  position: number;
  entryTitle: string | null;
}

export function ComicOrdersPanel({
  comicId,
  comicSlug,
  canRead,
}: {
  comicId: string;
  comicSlug: string;
  canRead: boolean;
}) {
  const { t } = useTranslation("comics");
  const query = useQuery({
    queryKey: ["account", "comics", "orders", comicId],
    queryFn: ({ signal }) =>
      api<{ data: ComicOrderEntry[] }>(
        `/comics/${encodeURIComponent(comicId)}/orders`,
        { signal },
      ),
  });

  if (query.isPending) return <LoadingState />;
  if (query.isError) return <p role="status">{t("ordersUnavailable")}</p>;
  if (query.data.data.length === 0) return null;
  return (
    <section
      className={styles.comicOrders}
      aria-labelledby="comic-orders-title"
    >
      <h2 id="comic-orders-title">{t("readingOrders")}</h2>
      <ul>
        {query.data.data.map((entry) => (
          <li key={`${entry.orderId}:${entry.shelfId}:${entry.position}`}>
            <span>{entry.orderName}</span>
            <span>
              {t("orderPosition", {
                position: entry.position + 1,
                shelf: entry.shelfName,
              })}
            </span>
            {entry.entryTitle && entry.entryTitle !== entry.orderName ? (
              <span>{entry.entryTitle}</span>
            ) : null}
            {canRead ? (
              <Link
                to={`/read/comic/${encodeURIComponent(comicSlug)}?order=${encodeURIComponent(entry.orderId)}&entry=${encodeURIComponent(entry.entryId)}`}
              >
                {t("continueInOrder")}
              </Link>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
