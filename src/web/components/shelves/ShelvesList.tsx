import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { ShelfPublic } from "@shared/shelves";
import { SHELF_SCOPE_IDS } from "@shared/shelf-scopes";
import type { ShelfScopeId } from "@shared/shelf-scopes";
import { ShelfVisibilityIndicator } from "./ShelfVisibilityIndicator";
import { ShelfArtworkView } from "./ShelfArtworkView";
import { Tag } from "../ui";
import pageStyles from "../../app/pages/pages.module.css";
import styles from "./shelves.module.css";

interface ShelvesPageProps {
  shelves: ShelfPublic[];
  layout: "grid" | "list";
}

export function ShelvesList({ shelves, layout }: ShelvesPageProps) {
  const { t } = useTranslation("shelves");

  if (layout === "grid") {
    return (
      <ul className={styles.shelfGrid}>
        {shelves.map((shelf) => (
          <li key={shelf.id}>
            <Link
              to={
                shelf.kind === "universe"
                  ? `/universes/${shelf.id}`
                  : `/shelves/${shelf.id}`
              }
              className={styles.shelfCard}
            >
              <ShelfArtworkView
                shelf={shelf}
                size="lg"
                className={styles.shelfCardArtwork}
              />
              <span className={styles.shelfCardName}>{shelf.name}</span>
              <span className={styles.shelfCardMeta}>
                {t(`scopes.${shelf.scope as ShelfScopeId}`)}
                <ShelfVisibilityIndicator
                  visibility={shelf.visibility}
                  isOwner={shelf.isOwner}
                />
                {shelf.mirror && (
                  <Tag
                    role={shelf.mirror.sourceAvailable ? "accent" : "warning"}
                    variant="soft"
                  >
                    {shelf.mirror.sourceAvailable
                      ? t("liveMirrorBadge", { defaultValue: "Live mirror" })
                      : t("mirrorUnavailableBadge", {
                          defaultValue: "Unavailable mirror",
                        })}
                  </Tag>
                )}
                {!shelf.mirror && shelf.membershipExpression && (
                  <Tag role="neutral" variant="outline">
                    {t("autoRulesBadge", { defaultValue: "Rules" })}
                  </Tag>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <ul className={pageStyles.list}>
      {shelves.map((s) => (
        <li key={s.id} className={pageStyles.listItem}>
          <Link
            to={
              s.kind === "universe" ? `/universes/${s.id}` : `/shelves/${s.id}`
            }
          >
            <ShelfArtworkView
              shelf={s}
              className={`${pageStyles.listIcon} ${styles.shelfListArtwork}`}
            />
            {s.name}
            <ShelfVisibilityIndicator
              visibility={s.visibility}
              isOwner={s.isOwner}
            />
          </Link>
          <span className={pageStyles.lead}>
            {" "}
            · {t(`scopes.${s.scope as ShelfScopeId}`)}
          </span>
          {s.mirror && (
            <Tag
              role={s.mirror.sourceAvailable ? "accent" : "warning"}
              variant="soft"
            >
              {s.mirror.sourceAvailable
                ? t("liveMirrorBadge", { defaultValue: "Live mirror" })
                : t("mirrorUnavailableBadge", {
                    defaultValue: "Unavailable mirror",
                  })}
            </Tag>
          )}
          {!s.mirror && s.membershipExpression && (
            <Tag role="neutral" variant="outline">
              {t("autoRulesBadge", { defaultValue: "Rules" })}
            </Tag>
          )}
        </li>
      ))}
    </ul>
  );
}

export { SHELF_SCOPE_IDS };
