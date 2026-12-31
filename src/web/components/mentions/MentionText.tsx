import { Fragment } from "react";
import { Link } from "react-router";
import type { ClubMention } from "@shared/clubs";
import {
  parseMentionOccurrences,
  type ResolvedMention,
} from "@shared/mentions";
import { formatDisplayTag, userProfilePath } from "@shared/user-identity";
import styles from "./mentions.module.css";

type MentionLike = ResolvedMention | ClubMention;

export interface MentionTextProps {
  text: string;
  mentions?: MentionLike[];
}

/**
 * Renders user-authored text with highlighted `@DisplayName` profile links.
 * Uses canonical `@{user:<uuid>}` tokens / stored UTF-16 offsets so display-name
 * changes never break existing mentions.
 */
export function MentionText({ text, mentions = [] }: MentionTextProps) {
  if (!text) return null;
  if (mentions.length === 0) return <>{text}</>;

  const byUserId = new Map<string, MentionLike>();
  for (const mention of mentions) {
    byUserId.set(mention.userId.toLowerCase(), mention);
  }

  const parsed = parseMentionOccurrences(text);
  if (parsed.length > 0) {
    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    parsed.forEach((occ, index) => {
      if (occ.startOffset < cursor) return;
      if (occ.startOffset > cursor) {
        nodes.push(
          <Fragment key={`t-${index}`}>
            {text.slice(cursor, occ.startOffset)}
          </Fragment>,
        );
      }
      const matched = byUserId.get(occ.mentionedUserId);
      if (matched) {
        const displayLabel = `@${matched.displayName}`;
        nodes.push(
          <Link
            key={`m-${matched.id ?? matched.userId}-${occ.startOffset}`}
            to={userProfilePath(matched.profileHandle || matched.userId)}
            className={styles.mentionLink}
            title={formatDisplayTag(matched.displayName, matched.discriminator)}
          >
            {displayLabel}
          </Link>,
        );
      } else {
        nodes.push(
          <Fragment key={`u-${occ.startOffset}`}>{occ.rawHandle}</Fragment>,
        );
      }
      cursor = occ.endOffset;
    });
    if (cursor < text.length) {
      nodes.push(<Fragment key="t-end">{text.slice(cursor)}</Fragment>);
    }
    return <>{nodes}</>;
  }

  const positioned = mentions
    .filter(
      (m) =>
        typeof m.startOffset === "number" &&
        typeof m.endOffset === "number" &&
        m.endOffset > m.startOffset &&
        m.startOffset >= 0 &&
        m.endOffset <= text.length &&
        m.rawHandle != null &&
        text.slice(m.startOffset, m.endOffset).toLowerCase() ===
          m.rawHandle.toLowerCase(),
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
      const displayLabel = `@${mention.displayName}`;
      nodes.push(
        <Link
          key={`m-${mention.id ?? mention.userId}-${start}`}
          to={userProfilePath(mention.profileHandle || mention.userId)}
          className={styles.mentionLink}
          title={formatDisplayTag(mention.displayName, mention.discriminator)}
        >
          {displayLabel}
        </Link>,
      );
      cursor = end;
    });
    if (cursor < text.length) {
      nodes.push(<Fragment key="t-end">{text.slice(cursor)}</Fragment>);
    }
    return <>{nodes}</>;
  }

  return <>{text}</>;
}
