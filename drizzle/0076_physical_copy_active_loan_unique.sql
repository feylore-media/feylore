-- Wave A Corrections: Active loan uniqueness constraint
-- Enforces database-level constraint that only one active loan can exist per copy

-- Create a partial unique index on (copy_id) where returned_at IS NULL
-- This ensures only one active (unreturned) loan per copy at the database level
CREATE UNIQUE INDEX IF NOT EXISTS "physical_copy_loans_active_loan_unique_idx"
ON "physical_copy_loans" ("copy_id")
WHERE "returned_at" IS NULL;
