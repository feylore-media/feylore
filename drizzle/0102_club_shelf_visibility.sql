ALTER TYPE "shelf_visibility" ADD VALUE 'club';

ALTER TABLE "shelves"
  ADD COLUMN "club_id" uuid REFERENCES "clubs"("id") ON DELETE SET NULL;

CREATE INDEX "shelves_club_visibility_idx"
  ON "shelves" USING btree ("club_id", "visibility");

CREATE TABLE "club_shelves" (
  "club_id" uuid NOT NULL REFERENCES "clubs"("id") ON DELETE CASCADE,
  "shelf_id" uuid NOT NULL REFERENCES "shelves"("id") ON DELETE CASCADE,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "club_shelves_pkey" PRIMARY KEY ("club_id", "shelf_id")
);

CREATE INDEX "club_shelves_shelf_idx" ON "club_shelves" USING btree ("shelf_id");
