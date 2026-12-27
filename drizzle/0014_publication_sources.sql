SET LOCAL lock_timeout = '2s';
--> statement-breakpoint
SET LOCAL statement_timeout = '30s';
--> statement-breakpoint
-- Retain the existing physical feed store and its public/private identity indexes.
-- The binding check below retains a required show for every podcast row.
-- squawk-ignore ban-drop-not-null
ALTER TABLE podcast_feeds ALTER COLUMN show_id DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE podcast_feeds
ADD COLUMN comic_series_id uuid,
ADD COLUMN publication_kind text,
ADD COLUMN feed_title text,
ADD CONSTRAINT publication_series_fk FOREIGN KEY (comic_series_id) REFERENCES comic_series (id) ON DELETE CASCADE NOT VALID,
ADD CONSTRAINT publication_source_binding CHECK (
  (show_id IS NOT null AND comic_series_id IS null AND publication_kind IS null)
  OR (show_id IS null AND comic_series_id IS NOT null AND publication_kind IS NOT null AND publication_kind IN ('issue', 'chapter'))
) NOT VALID;
--> statement-breakpoint
-- Drizzle runs in one transaction. Both checks cover feed registrations only,
-- never episodes or releases, under the lock and statement limits above.
-- squawk-ignore constraint-missing-not-valid
ALTER TABLE podcast_feeds VALIDATE CONSTRAINT publication_series_fk;
--> statement-breakpoint
-- squawk-ignore constraint-missing-not-valid
ALTER TABLE podcast_feeds VALIDATE CONSTRAINT publication_source_binding;
--> statement-breakpoint
ALTER TABLE podcast_subscriptions ADD COLUMN notify_releases boolean NOT NULL DEFAULT false;
--> statement-breakpoint
CREATE TABLE publication_follows (
  feed_id uuid NOT NULL REFERENCES podcast_feeds (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  notify_releases boolean NOT NULL DEFAULT false,
  PRIMARY KEY (feed_id, user_id)
);
--> statement-breakpoint
CREATE TABLE publication_releases (
  id uuid PRIMARY KEY,
  feed_id uuid NOT NULL REFERENCES podcast_feeds (id) ON DELETE CASCADE,
  release_key text NOT NULL,
  title text NOT NULL,
  destination text NOT NULL,
  published_at timestamptz,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (feed_id, release_key)
);
--> statement-breakpoint
CREATE INDEX publication_history_idx ON publication_releases (feed_id, published_at DESC, discovered_at DESC);
