import type pg from "pg";
import { groupBinding } from "./group-service.js";

/** User/library context on a Book; never allocate another canonical identity. */
export async function publishTtrpgContext(
  client: pg.PoolClient,
  itemId: string,
  bookId: string,
) {
  const item = (
    await client.query(
      "SELECT submitted_by_user_id,target_library_id,policy_snapshot FROM ingest_items WHERE id=$1",
      [itemId],
    )
  ).rows[0];
  if (item.policy_snapshot?.eligibilityModule !== "ttrpg") return;
  const group = await groupBinding(client, itemId),
    metadata = group?.definition.ttrpg ?? {
      resourceType: "publication",
      tags: [],
    };
  await client.query(
    "INSERT INTO ttrpg_publication_contexts(user_id,book_id,library_id,resource_type,metadata) VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,book_id,library_id) DO NOTHING",
    [
      item.submitted_by_user_id,
      bookId,
      item.target_library_id,
      metadata.resourceType,
      metadata,
    ],
  );
}
