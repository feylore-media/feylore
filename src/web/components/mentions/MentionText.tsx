import { Fragment } from "react";
import { Link } from "react-router";
import type { ClubMention } from "@shared/clubs";
import type { ResolvedMention } from "@shared/mentions";
import { userProfilePath } from "@shared/user-identity";
import { USERNAME_MENTION_SPLIT_PATTERN } from "@shared/username";
import styles from "./mentions.module.css";

type MentionLike = ResolvedMention | ClubMention;

export interface MentionTextProps {
  text: string;
  mentions?: MentionLike[];
}

/**
 * Renders user-authored text with highlighted `@username` profile links.
 * Uses stored UTF-16 offsets when available and valid, falling back to
 * `rawHandle` / current `username` token matching so historical mentions
 * continue resolving to the user's current `/users/:username` after renames.
 */
export function MentionText({ text, mentions = [] }: MentionTextProps) {
  if (!text) return null;
  if (mentions.length === 0) return <>{text}</>;

  const positioned = mentions
    .filter(
      (m) =>
        typeof m.startOffset === "number" &&
        typeof m.endOffset === "number" &&
        m.endOffset > m.startOffset &&
        m.startOffset >= 0 &&
        m.endOffset <= text.length &&
        text.slice(m.startOffset, m.endOffset).toLowerCase() ===
          (m.rawHandle ?? `@${m.username}`).toLowerCase(),
    )
    .sort((a, b) => (a.startOffset ?? 0) - (b.startOffset ?? 0));

  if (positioned.length > 0) {
    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    positioned.forEach((mention, index) => {
      const start = mention.startOffset!;
      const end = mention.endOffset!;
      if (start < cursor) return;
      if (start > cursor) {
        nodes.push(
          <Fragment key={`t-${index}`}>{text.slice(cursor, start)}</Fragment>,
        );
      }
      const displayHandle = `@${mention.username}`;
      nodes.push(
        <Link
          key={`m-${mention.id ?? mention.userId}-${start}`}
          to={userProfilePath(mention.username)}
          className={styles.mentionLink}
          title={
            mention.displayName
              ? `${mention.displayName} (${displayHandle})`
              : displayHandle
          }
        >
          {displayHandle}
        </Link>,
      );
      cursor = end;
    });
    if (cursor < text.length) {
      nodes.push(<Fragment key="t-end">{text.slice(cursor)}</Fragment>);
    }
    return <>{nodes}</>;
  }

  // Fallback for legacy unpositioned rows: match rawHandle or current username.
  const byToken = new Map<string, MentionLike>();
  for (const mention of mentions) {
    byToken.set(mention.username.toLowerCase(), mention);
    if (mention.rawHandle) {
      const bare = mention.rawHandle.replace(/^@+/, "").toLowerCase();
      if (bare) byToken.set(bare, mention);
    }
  }

  const parts = text.split(USERNAME_MENTION_SPLIT_PATTERN);
  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith("@")) {
          const matched = byToken.get(part.slice(1).toLowerCase());
          if (matched) {
            return (
              <Link
                key={index}
                to={userProfilePath(matched.username)}
                className={styles.mentionLink}
              >
                @{matched.username}
              </Link>
            );
          }
        }
        return <Fragment key={index}>{part}</Fragment>;
      })}
    </>
  );
}
