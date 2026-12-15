CREATE TABLE "campaign_resources" (
  "club_id" uuid NOT NULL REFERENCES "clubs"("id") ON DELETE CASCADE,
  "book_id" varchar(6) NOT NULL REFERENCES "books"("id") ON DELETE CASCADE,
  "section" text NOT NULL DEFAULT '',
  "sort_order" integer NOT NULL,
  PRIMARY KEY ("club_id","book_id"),
  CONSTRAINT "campaign_section_length" CHECK (char_length("section") <= 100)
);
--> statement-breakpoint
CREATE INDEX "campaign_resources_order" ON "campaign_resources" ("club_id", "sort_order");
--> statement-breakpoint
CREATE INDEX "campaign_resources_book" ON "campaign_resources" ("book_id");
