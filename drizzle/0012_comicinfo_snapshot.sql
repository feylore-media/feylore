ALTER TABLE "comics"
  ADD COLUMN IF NOT EXISTS "comic_info_json" jsonb;
