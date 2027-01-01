import { Link } from "react-router";
import type { HomeGoalItem } from "@shared/home";
import styles from "./home.module.css";

interface HomeGoalsPreviewProps {
  goals: HomeGoalItem[];
}

export function HomeGoalsPreview({ goals }: HomeGoalsPreviewProps) {
  if (goals.length === 0) return null;

  return (
    <section className={styles.shelfRow} aria-label="Goals">
      <div className={styles.shelfRowHeader}>
        <h2 className={styles.shelfRowTitle}>Goals</h2>
        <Link to="/goals" className={styles.shelfRowSeeAll}>
          See all
        </Link>
      </div>
      <ul className={styles.activityPreview}>
        {goals.map((goal) => (
          <li key={goal.id} className={styles.activityItem}>
            <Link to={`/goals/${goal.id}`}>{goal.title}</Link>
            {" — "}
            <span>
              {goal.current} / {goal.target} ({goal.percentage}%)
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
