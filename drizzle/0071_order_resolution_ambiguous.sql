ALTER TYPE "public"."media_order_resolution"
  ADD VALUE IF NOT EXISTS 'ambiguous' AFTER 'resolved';