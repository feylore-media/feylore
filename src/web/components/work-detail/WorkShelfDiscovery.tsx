import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ShelfSubjectDiscovery } from "@shared/shelves";
import { useAccountApi } from "../../app/useAccountApi";
import { useAuth } from "../../app/auth-context";
import { accountQueryScope } from "../../query/query-keys";
import { WorkDetailSection } from "./WorkDetailSection";
import { ShelfArtworkView } from "../shelves/ShelfArtworkView";
import { Button } from "../primitives";
import styles from "./work-detail.module.css";

export function WorkShelfDiscovery({
  subjectType,
  subjectId,
  embedded = false,
}: {
  subjectType: string;
  subjectId: string;
  embedded?: boolean;
}) {
  const api = useAccountApi();
  const { user } = useAuth();
  const account = user ? accountQueryScope(user) : null;
  const { t } = useTranslation("shelves");
  const query = useQuery({
    queryKey: ["shelf-subject-discovery", account, subjectType, subjectId],
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams({ subjectType, subjectId });
      const result = await api<{ data: ShelfSubjectDiscovery }>(
        `/shelves/subject?${params.toString()}`,
        { signal },
      );
      return result.data;
    },
    enabled: !!account && !!subjectId,
  });
  if (query.isPending) {
    return embedded ? (
      <p role="status">{t("discoveryLoading")}</p>
    ) : (
      <WorkDetailSection label={t("discoveryHeading")} rule>
        <p role="status">{t("discoveryLoading")}</p>
      </WorkDetailSection>
    );
  }
  if (
    !query.isError &&
    !query.data?.shelves.length &&
    !query.data?.orders.length
  )
    return null;
  if (query.isError)
    return (
      <WorkDetailSection label={t("discoveryHeading")} rule>
        <div role="alert">
          <span>{t("discoveryError")}</span>{" "}
          <Button onClick={() => void query.refetch()}>{t("retry")}</Button>
        </div>
      </WorkDetailSection>
    );
  const shelfContent = (
    <ul className={styles.chipList}>
      {query.data?.shelves.map(({ shelf, membershipSources }) => (
        <li key={shelf.id}>
          <Link
            to={
              shelf.kind === "universe"
                ? `/universes/${shelf.id}`
                : `/shelves/${shelf.id}`
            }
            className={styles.chip}
            aria-label={`${shelf.name}: ${membershipSources.map((source) => t(`membershipSource.${source}`)).join(", ")}`}
          >
            <ShelfArtworkView shelf={shelf} size="sm" />
            {shelf.name}
          </Link>
        </li>
      ))}
    </ul>
  );
  const orderContent = (
    <ul className={styles.chipList}>
      {query.data?.orders.map((entry) => (
        <li key={`${entry.orderId}:${entry.shelfId}:${entry.position}`}>
          <Link
            to={
              entry.shelfKind === "universe"
                ? `/universes/${entry.shelfId}?tab=orders`
                : `/shelves/${entry.shelfId}?tab=orders`
            }
            className={styles.chip}
          >
            {entry.orderName} ·{" "}
            {t("orderPosition", { position: entry.position + 1 })} ·{" "}
            {entry.shelfName}
          </Link>
        </li>
      ))}
    </ul>
  );
  return embedded ? (
    <>
      {query.data?.shelves.length ? shelfContent : null}
      {query.data?.orders.length ? (
        <WorkDetailSection label={t("ordersContainingWork")} rule>
          {orderContent}
        </WorkDetailSection>
      ) : null}
    </>
  ) : (
    <>
      {query.data?.shelves.length ? (
        <WorkDetailSection label={t("discoveryHeading")} rule>
          {shelfContent}
        </WorkDetailSection>
      ) : null}
      {query.data?.orders.length ? (
        <WorkDetailSection label={t("ordersContainingWork")} rule>
          {orderContent}
        </WorkDetailSection>
      ) : null}
    </>
  );
}
