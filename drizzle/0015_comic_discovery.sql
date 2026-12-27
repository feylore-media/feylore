SET LOCAL lock_timeout = '2s';
--> statement-breakpoint
SET LOCAL statement_timeout = '30s';
--> statement-breakpoint
ALTER TABLE comics ADD COLUMN provider_evidence jsonb;
--> statement-breakpoint
ALTER TABLE publication_releases ADD COLUMN chapter_details jsonb;
--> statement-breakpoint
CREATE TABLE comic_series_identifiers (
  provider text NOT NULL,
  identifier text NOT NULL,
  series_id uuid NOT NULL REFERENCES comic_series (id) ON DELETE CASCADE,
  PRIMARY KEY (provider, identifier)
);
--> statement-breakpoint
CREATE INDEX comic_series_identifiers_series_idx ON comic_series_identifiers (series_id);
--> statement-breakpoint
CREATE TABLE comic_discovery_wishes (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider text NOT NULL,
  identifier text NOT NULL,
  candidate jsonb NOT NULL,
  PRIMARY KEY (user_id, provider, identifier)
);
