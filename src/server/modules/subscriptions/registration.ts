import { and, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "../../db/client.js";
import { publicationSources as sources } from "../../db/schema.js";
import { sourceUrl } from "./feed.js";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

// Serialize the lookup and domain insert together. Network requests must finish
// before taking the lock so a slow publisher cannot hold a pool connection.
export function registerSource<T>(
  db: Database,
  raw: string,
  ownerUserId: string | null,
  register: (
    tx: Transaction,
    existing: typeof sources.$inferSelect | undefined,
    feedUrl: string,
  ) => Promise<T>,
) {
  const feedUrl = sourceUrl(raw);
  return db.transaction(async (tx) => {
    const key = JSON.stringify([ownerUserId, feedUrl]);
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${key},0))`,
    );
    const [existing] = await tx
      .select()
      .from(sources)
      .where(
        and(
          eq(sources.feedUrl, feedUrl),
          ownerUserId
            ? eq(sources.ownerUserId, ownerUserId)
            : isNull(sources.ownerUserId),
        ),
      );
    return register(tx, existing, feedUrl);
  });
}
