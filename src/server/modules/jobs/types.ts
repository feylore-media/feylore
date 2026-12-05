export const JOB_TYPES = {
  LIBRARY_SCAN: "library.scan",
  LIBRARY_ASSOCIATE: "library.associate",
  METADATA_INGEST: "metadata.ingest",
  METADATA_CACHE_CLEANUP: "metadata.cache.cleanup",
  METADATA_DATASET_IMPORT: "metadata.dataset.import",
  METADATA_DATASET_CHECK: "metadata.dataset.check",
  METADATA_DATASET_REMOVE: "metadata.dataset.remove",
  PERSON_METADATA_FETCH: "metadata.person.fetch",
  METADATA_PERSISTENCE_SYNC: "metadata.persistence.sync",
  INGEST_PROCESS: "ingest.process",
  INGEST_CLEANUP: "ingest.cleanup",
  ARTWORK_FETCH: "artwork.fetch",
  SEARCH_INDEX: "search.index",
  DOWNLOAD_PREPARE: "download.prepare",
  MEDIA_PROCESS: "media.process",
  PODCAST_FEED_SYNC: "podcast.feed.sync",
  PODCAST_ENCLOSURE_FETCH: "podcast.enclosure.fetch",
  NOTIFICATION_EMAIL: "notification.email",
  STATS_BACKFILL: "stats.backfill",
} as const;

export type JobType = (typeof JOB_TYPES)[keyof typeof JOB_TYPES];
