ALTER TABLE physical_copies
ADD COLUMN IF NOT EXISTS printing text,
ADD COLUMN IF NOT EXISTS variant_description text,
ADD COLUMN IF NOT EXISTS grading_authority text,
ADD COLUMN IF NOT EXISTS grade text,
ADD COLUMN IF NOT EXISTS slab_cert_number text,
ADD COLUMN IF NOT EXISTS acquired_from text,
ADD COLUMN IF NOT EXISTS acquired_at timestamptz,
ADD COLUMN IF NOT EXISTS purchase_price_cents integer;

ALTER TABLE physical_copies
ADD CONSTRAINT physical_copies_purchase_price_nonnegative
CHECK (purchase_price_cents IS null OR purchase_price_cents >= 0);
