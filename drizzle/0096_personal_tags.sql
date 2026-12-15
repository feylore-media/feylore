CREATE TABLE "personal_tags" (
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "subject_type" text NOT NULL,
  "subject_id" text NOT NULL,
  "tags" text[] NOT NULL,
  PRIMARY KEY ("user_id", "subject_type", "subject_id"),
  CHECK (cardinality("tags") BETWEEN 1 AND 32)
);
