import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";
import { useTranslation } from "react-i18next";
import type { ComicPullItem } from "@shared/comics";
import { api } from "../../api";
import { Button } from "../../../components/primitives";
import {
  ErrorState,
  LoadingState,
  EmptyState,
} from "../../../components/states";
import styles from "./comics.module.css";

export function ComicPullList() {
  const { t } = useTranslation("comics");
  const [params, setParams] = useSearchParams();
  const raw = Number(params.get("page") ?? 1);
  const page = Number.isSafeInteger(raw) && raw > 0 && raw <= 10000 ? raw : 1;
  const query = useQuery({
    queryKey: ["account", "comics", "pull-list", page],
    queryFn: ({ signal }) =>
      api<{ data: ComicPullItem[]; hasNext: boolean }>(
        `/comics/pull-list?page=${page}`,
        { signal },
      ),
  });
  const move = (value: number) => {
    const next = new URLSearchParams(params);
    next.set("page", String(value));
    setParams(next);
  };
  if (query.isPending) return <LoadingState />;
  if (query.isError) return <ErrorState onRetry={() => void query.refetch()} />;
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1>{t("pullList")}</h1>
          <p>{t("pullListDescription")}</p>
        </div>
      </header>
      {query.data.data.length === 0 ? (
        <EmptyState
          ns="comics"
          titleKey="pullListEmpty"
          detailKey="pullListDescription"
        />
      ) : (
        <div className={styles.seriesList}>
          {query.data.data.map((item) => (
            <article key={item.key} className={styles.seriesRow}>
              <div className={styles.seriesInfo}>
                <h2>
                  <Link to={item.href}>{item.title}</Link>
                </h2>
                <p>
                  {[item.seriesTitle, item.releaseDate]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p>{t(`pullKind_${item.kind}`)}</p>
                {item.kind === "publication" && (
                  <p>
                    {[
                      item.wishlist ? t("pullWishlist") : null,
                      item.digital ? t("pullDigital") : null,
                      item.physical ? t("pullPhysical") : null,
                      !item.digital && !item.physical
                        ? t("pullOwnershipGap")
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
              </div>
              <Link to={item.href}>{t("pullReview")}</Link>
            </article>
          ))}
        </div>
      )}
      <div>
        <Button isDisabled={page === 1} onPress={() => move(page - 1)}>
          {t("pullPrevious")}
        </Button>
        <Button isDisabled={!query.data.hasNext} onPress={() => move(page + 1)}>
          {t("pullNext")}
        </Button>
      </div>
    </section>
  );
}
