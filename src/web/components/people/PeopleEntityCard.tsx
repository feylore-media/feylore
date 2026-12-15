import { Link } from "react-router";
import type { PeopleEntityCard as PeopleEntityCardType } from "@shared/people";
import { CreatorArtwork } from "./CreatorArtwork";
import { CreatorCreditCounts } from "./CreatorCreditCounts";
import styles from "./people.module.css";

interface Props {
  entity: PeopleEntityCardType;
}

export function PeopleEntityCard({ entity }: Props) {
  return (
    <Link to={`/people/${entity.slug}`} className={styles.card}>
      <CreatorArtwork name={entity.name} photoFileId={entity.photoFileId} />
      <div className={styles.cardName}>{entity.name}</div>
      {entity.roleLabels.length > 0 && (
        <div className={styles.cardRole}>{entity.roleLabels.join(" · ")}</div>
      )}
      <CreatorCreditCounts counts={entity.creditCounts} />
      {entity.nextWork && (
        <div className={styles.cardNextWork}>
          {entity.nextWork.title}
          {entity.nextWork.date && (
            <> — {new Date(entity.nextWork.date).getFullYear()}</>
          )}
        </div>
      )}
    </Link>
  );
}
