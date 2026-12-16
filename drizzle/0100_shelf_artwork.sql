ALTER TABLE "shelves"
  ADD COLUMN "artwork_mode" text NOT NULL DEFAULT 'icon',
  ADD COLUMN "artwork_file_id" uuid REFERENCES "files"("id") ON DELETE SET NULL,
  ADD COLUMN "artwork_subject_type" text,
  ADD COLUMN "artwork_subject_id" text,
  ADD CONSTRAINT "shelves_artwork_mode_check"
    CHECK ("artwork_mode" IN ('icon','upload','media','automatic')),
  ADD CONSTRAINT "shelves_artwork_contract_check"
    CHECK (
      ("artwork_mode" IN ('icon','automatic') AND "artwork_file_id" IS NULL AND "artwork_subject_type" IS NULL AND "artwork_subject_id" IS NULL)
      OR ("artwork_mode" = 'upload' AND "artwork_subject_type" IS NULL AND "artwork_subject_id" IS NULL)
      OR ("artwork_mode" = 'media' AND "artwork_file_id" IS NULL AND "artwork_subject_type" IS NOT NULL AND "artwork_subject_id" IS NOT NULL)
    );

CREATE INDEX "shelves_artwork_file_idx" ON "shelves" USING btree ("artwork_file_id");
