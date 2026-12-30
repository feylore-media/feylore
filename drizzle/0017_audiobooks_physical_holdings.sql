ALTER TABLE "physical_holdings"
DROP CONSTRAINT IF EXISTS "physical_holdings_work_type_check";--> statement-breakpoint
ALTER TABLE "physical_holdings"
ADD CONSTRAINT "physical_holdings_work_type_check"
CHECK ("work_type" IN ('book', 'audiobook', 'comic', 'comic_series', 'movie', 'show', 'movie_collection', 'album', 'release_group'));
