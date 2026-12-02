import type { IngestItemService } from "./item-service.js";

export async function recoverIncompleteIngestItems(
  items: IngestItemService,
  enqueue: (ingestItemId: string) => Promise<void>,
) {
  const missing = await items.findMissingDispatches();
  for (const row of missing) await enqueue(row.id);
}
