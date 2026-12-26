CREATE TABLE IF NOT EXISTS "comic_metadata_tags" (
  "comic_id" varchar(6) NOT NULL REFERENCES "comics"("id") ON DELETE CASCADE,
  "tag_type" text NOT NULL,
  "name" text NOT NULL,
  "provenance" text NOT NULL DEFAULT 'user',
  CONSTRAINT "comic_metadata_tags_type_check" CHECK ("tag_type" IN ('character', 'team', 'location', 'tag')),
  CONSTRAINT "comic_metadata_tags_pkey" PRIMARY KEY ("comic_id", "tag_type", "name")
);
CREATE INDEX IF NOT EXISTS "comic_metadata_tags_type_name_idx" ON "comic_metadata_tags" ("tag_type", "name");
