-- Maintain indexed search_names (name + sort_name + alternate_names) for fast pg_trgm People directory search.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE "people"
  ADD COLUMN IF NOT EXISTS "search_names" text DEFAULT '' NOT NULL;

CREATE OR REPLACE FUNCTION public.people_sync_search_names()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.search_names := trim(
    coalesce(NEW.name, '') || ' ' ||
    coalesce(NEW.sort_name, '') || ' ' ||
    coalesce(array_to_string(NEW.alternate_names, ' '), '')
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS people_search_names_trg ON "people";
CREATE TRIGGER people_search_names_trg
  BEFORE INSERT OR UPDATE OF name, sort_name, alternate_names ON "people"
  FOR EACH ROW
  EXECUTE FUNCTION public.people_sync_search_names();

UPDATE "people"
SET "search_names" = trim(
  coalesce("name", '') || ' ' ||
  coalesce("sort_name", '') || ' ' ||
  coalesce(array_to_string("alternate_names", ' '), '')
);

CREATE INDEX IF NOT EXISTS "people_search_names_trgm_idx"
  ON "people" USING gin ("search_names" gin_trgm_ops);
