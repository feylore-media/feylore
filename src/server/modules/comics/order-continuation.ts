import type { AppContext } from "../../context.js";
import type { AuthUser } from "../authorization/service.js";
import { NotFoundError } from "../../../shared/errors.js";
import { comicReadingStates } from "./reading-relationships.js";

export async function comicOrderContinuation(
  ctx: AppContext,
  user: AuthUser,
  orderId: string,
  entryId?: string,
  includeOptional = false,
) {
  const detail = await ctx.orders.getDetail(user, orderId);
  const start = entryId
    ? detail.entries.findIndex((entry) => entry.id === entryId)
    : -1;
  if (entryId && start < 0) {
    throw new NotFoundError("Order entry no longer exists in this revision");
  }

  const ids = detail.entries.flatMap((entry) =>
    entry.resolution.state === "resolved" &&
    entry.resolution.subjectType === "comic" &&
    entry.resolution.subjectId
      ? [entry.resolution.subjectId]
      : [],
  );
  const states = await comicReadingStates(ctx.db, user.id, ids);
  const seen = new Set<string>();

  for (const entry of detail.entries.slice(start + 1)) {
    if (entry.optional && !includeOptional) continue;
    const state = entry.resolution.subjectId
      ? states.get(entry.resolution.subjectId)
      : undefined;
    if (!state || state.direct || state.derived) continue;

    let target = state;
    if (!state.digital) {
      const { rows } = await ctx.db.$client.query<{ id: string }>(
        `SELECT ce.collection_comic_id AS id
         FROM comic_collection_entries ce
         JOIN comics target ON target.id = $2
         LEFT JOIN comic_series target_series ON target_series.id = target.series_id
         JOIN library_memberships lm ON lm.user_id = $1
           AND lm.target_type = 'comic' AND lm.target_id = ce.collection_comic_id
         WHERE ce.coverage_type = 'full' AND (
           ce.collected_comic_id = target.id OR (
             ce.collected_comic_id IS NULL AND ce.issue_number_text = target.issue_number_text
             AND lower(trim(ce.series_title)) = lower(trim(target_series.title))
           )
         )
         ORDER BY ce.collection_comic_id`,
        [user.id, state.id],
      );
      const alternatives = await comicReadingStates(
        ctx.db,
        user.id,
        rows.map((row) => row.id),
      );
      target =
        [...alternatives.values()].find((alternative) => alternative.digital) ??
        state;
    }

    if (seen.has(target.id)) continue;
    seen.add(target.id);
    return {
      orderId,
      entryId: entry.id,
      revision: detail.revision.number,
      publication: target,
      slug: target.slug,
      title: target.title,
      issueNumberText: target.issueNumberText,
      href: target.digital
        ? `/read/comic/${encodeURIComponent(target.slug)}?order=${encodeURIComponent(orderId)}&entry=${encodeURIComponent(entry.id)}`
        : `/comics/${encodeURIComponent(target.slug)}`,
    };
  }
  return null;
}
