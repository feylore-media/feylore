-- Enable personal Hardcover connections by default on existing upgraded installations
-- unless an administrator explicitly changed Hardcover availability via the audit log.
UPDATE "system_settings"
SET "value" = jsonb_set(
  "value",
  '{externalPosting,providers}',
  (
    SELECT jsonb_agg(
      CASE
        WHEN elem->>'key' = 'hardcover' AND (elem->>'enabled')::boolean = false
        THEN jsonb_set(elem, '{enabled}', 'true'::jsonb)
        ELSE elem
      END
    )
    FROM jsonb_array_elements("value"->'externalPosting'->'providers') AS elem
  )
)
WHERE "key" = 'ratings.system'
  AND jsonb_typeof("value"->'externalPosting'->'providers') = 'array'
  AND NOT EXISTS (
    SELECT 1
    FROM "audit_events"
    WHERE "type" = 'integration.availability.updated'
      AND "payload"->>'key' = 'hardcover'
  );
