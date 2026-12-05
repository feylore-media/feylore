-- Wave A Corrections: Multiple physical copies and lending support
-- Preserves existing physical_holdings; adds individual copy tracking and lending

-- Physical copies: Individual copy details (location, condition, edition, etc.)
CREATE TABLE IF NOT EXISTS "physical_copies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"holding_id" uuid NOT NULL,
	"edition" text,
	"location" text,
	"condition" text,
	"is_signed" boolean DEFAULT false NOT NULL,
	"signer" text,
	"copy_number" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "physical_copies_holding_id_fk" FOREIGN KEY ("holding_id") REFERENCES "public"."physical_holdings"("id") ON DELETE cascade ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "physical_copies_holding_idx" ON "physical_copies" USING btree ("holding_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "physical_copies_edition_idx" ON "physical_copies" USING btree ("edition");
--> statement-breakpoint
-- Physical copy loans: Lending history and active loans
CREATE TABLE IF NOT EXISTS "physical_copy_loans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"copy_id" uuid NOT NULL,
	"borrower_name" text NOT NULL,
	"borrower_user_id" uuid,
	"lent_at" timestamp with time zone NOT NULL,
	"expected_return_at" timestamp with time zone,
	"returned_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "physical_copy_loans_copy_id_fk" FOREIGN KEY ("copy_id") REFERENCES "public"."physical_copies"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "physical_copy_loans_borrower_user_id_fk" FOREIGN KEY ("borrower_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "physical_copy_loans_copy_idx" ON "physical_copy_loans" USING btree ("copy_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "physical_copy_loans_active_idx" ON "physical_copy_loans" USING btree ("copy_id") WHERE "returned_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "physical_copy_loans_borrower_idx" ON "physical_copy_loans" USING btree ("borrower_user_id");
--> statement-breakpoint
-- Migrate existing physical_holdings to physical_copies
-- Each existing holding becomes one physical copy with no edition/location/condition details
INSERT INTO "physical_copies" ("id", "holding_id", "edition", "location", "condition", "is_signed", "signer", "copy_number", "notes", "created_at", "updated_at")
SELECT 
	gen_random_uuid(),
	"id",
	NULL,
	NULL,
	NULL,
	false,
	NULL,
	NULL,
	NULL,
	"created_at",
	"updated_at"
FROM "physical_holdings"
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Library View preference storage (extend existing userPreferences JSONB)
-- The libraryView field in userPreferences will store the user's preference:
-- { libraryView: 'all' | 'digital-only' | 'physical-only' | 'combined' }
-- Application code handles schema evolution of JSONB
