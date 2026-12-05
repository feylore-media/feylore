import { bulkBookMetadataFetchSchema } from "../../../shared/books.js";
import type { BooksService } from "../books/service.js";
import type { JobService } from "../jobs/service.js";
import { JOB_TYPES } from "../jobs/types.js";

/** Bounded manual and bulk dispatch share the ordinary metadata job and protections. */
export async function queueBookMetadataRefresh(
  books: BooksService,
  jobs: JobService,
  userId: string,
  refs: string[],
  priority: "interactive" | "bulk" = "interactive",
  refreshCache = false,
) {
  const { bookRefs } = bulkBookMetadataFetchSchema.parse({ bookRefs: refs });
  const targets = new Map<
    string,
    Awaited<ReturnType<BooksService["getMetadataIngestTarget"]>>
  >();
  // Authorize the entire bounded selection before dispatching any work.
  for (const ref of bookRefs) {
    const book = await books.getBookByRef(ref);
    await books.ensureUserAccess(userId, book.id);
    if (!targets.has(book.id))
      targets.set(book.id, await books.getMetadataIngestTarget(book.id));
  }
  const results: Array<{
    bookId: string;
    outcome: "queued" | "no-file";
    jobId?: string;
  }> = [];
  for (const [bookId, target] of targets) {
    if (!target) {
      results.push({ bookId, outcome: "no-file" });
      continue;
    }
    const jobId =
      (await jobs.findActiveMetadataIngestJobForBook(bookId)) ??
      (await jobs.enqueue(
        JOB_TYPES.METADATA_INGEST,
        {
          fileId: target.fileId,
          bookId,
          representationId: target.representationId,
          manifestationId: target.manifestationId,
          userId,
          mode: "providers_only",
          refreshCache,
        },
        { singletonKey: `book-metadata-fetch:${bookId}`, priority },
      ));
    results.push({ bookId, outcome: "queued", jobId });
  }
  return results;
}
