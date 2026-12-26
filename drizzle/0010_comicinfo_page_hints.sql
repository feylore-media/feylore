-- Keep ComicInfo page labels tied to their exact digital Representation.
ALTER TABLE "comic_representation_details"
  ADD COLUMN "page_hints_json" jsonb NOT NULL DEFAULT '[]'::jsonb;
