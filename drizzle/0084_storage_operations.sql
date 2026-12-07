ALTER TABLE storage_locations ADD COLUMN operations jsonb NOT NULL
DEFAULT '{"write":true,"move":true,"delete":true,"hardlink":false}'::jsonb;
