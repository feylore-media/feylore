import type { PeopleEntityCard } from "@shared/people";
import { Link } from "react-router";
import { PeopleEntityGrid } from "./PeopleEntityGrid";
import { CreatorArtwork } from "./CreatorArtwork";
import { CreatorCreditCounts } from "./CreatorCreditCounts";
import styles from "./people.module.css";

export function PeopleEntityCollection({
  items,
  layout,
}: {
  items: PeopleEntityCard[];
  layout: "grid" | "list";
}) {
  if (layout === "grid") return <PeopleEntityGrid items={items} />;
  if (items.length === 0)
    return <p className={styles.empty}>No people found.</p>;

  return (
    <ul className={styles.creatorList}>
      {items.map((entity) => (
        <li key={entity.id}>
          <Link to={`/people/${entity.slug}`} className={styles.creatorRow}>
            <CreatorArtwork
              name={entity.name}
              photoFileId={entity.photoFileId}
              compact
            />
            <span className={styles.creatorInfo}>
              <span className={styles.cardName}>{entity.name}</span>
              {entity.roleLabels.length > 0 && (
                <span className={styles.cardRole}>
                  {entity.roleLabels.join(" · ")}
                </span>
              )}
              <CreatorCreditCounts counts={entity.creditCounts} />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
