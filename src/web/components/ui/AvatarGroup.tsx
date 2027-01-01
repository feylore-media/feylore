import styles from "./avatar-group.module.css";

export interface AvatarGroupMember {
  id: string;
  name: string;
  initials: string;
  avatarUrl?: string | null;
}

/**
 * Shared overlapping avatar stack (Animate UI Avatar Group pattern).
 * Gently spreads on hover under MotionProfile "full"; stationary under "reduced" / "off".
 */
export function AvatarGroup({
  members,
  max = 4,
  size = "sm",
  ariaLabel,
  className = "",
}: {
  members: readonly AvatarGroupMember[];
  max?: number;
  size?: "sm" | "md";
  ariaLabel?: string;
  className?: string;
}) {
  const visible = members.slice(0, max);
  const overflow = Math.max(0, members.length - visible.length);

  return (
    <div
      className={`${styles.group} ${size === "md" ? styles.md : styles.sm} ${className}`.trim()}
      role="group"
      aria-label={
        ariaLabel ??
        `${members.length} participant${members.length === 1 ? "" : "s"}`
      }
    >
      {visible.map((member) => (
        <span
          key={member.id}
          className={styles.avatar}
          title={member.name}
          aria-label={member.name}
        >
          {member.avatarUrl ? (
            <img src={member.avatarUrl} alt="" className={styles.img} />
          ) : (
            member.initials
          )}
        </span>
      ))}
      {overflow > 0 ? (
        <span
          className={`${styles.avatar} ${styles.overflow}`}
          aria-label={`${overflow} more`}
        >
          +{overflow}
        </span>
      ) : null}
    </div>
  );
}
