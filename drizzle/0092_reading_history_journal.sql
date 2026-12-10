-- Custom SQL migration file, put your code below! --
CREATE TABLE "reading_occurrences" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"work_type" text NOT NULL,
	"work_id" text NOT NULL,
	"status" text DEFAULT 'reading' NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"manifestation_id" uuid,
	"representation_id" uuid,
	"source_type" text DEFAULT 'feylore' NOT NULL,
	"source_record_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_occurrence_status_check" CHECK ("reading_occurrences"."status" IN ('reading', 'paused', 'completed', 'abandoned')),
	CONSTRAINT "reading_occurrences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "reading_occurrences_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "reading_occurrences_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "reading_occurrence_source_record_unique" ON "reading_occurrences" USING btree ("user_id","source_type","source_record_id") WHERE "reading_occurrences"."source_record_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "reading_occurrence_user_work_idx" ON "reading_occurrences" USING btree ("user_id","work_type","work_id","created_at");
--> statement-breakpoint
CREATE TABLE "work_reading_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"work_type" text NOT NULL,
	"work_id" text NOT NULL,
	"status" text DEFAULT 'to_read' NOT NULL,
	"current_occurrence_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "work_reading_record_status_check" CHECK ("work_reading_records"."status" IN ('to_read', 'reading', 'paused', 'finished', 'abandoned')),
	CONSTRAINT "work_reading_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "work_reading_records_current_occurrence_id_reading_occurrences_id_fk" FOREIGN KEY ("current_occurrence_id") REFERENCES "public"."reading_occurrences"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "work_reading_record_user_work_unique" ON "work_reading_records" USING btree ("user_id","work_type","work_id");
--> statement-breakpoint
CREATE TABLE "reading_positions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"source_type" text NOT NULL,
	"source_key" text NOT NULL,
	"position_json" jsonb NOT NULL,
	"mapping_quality" text DEFAULT 'independent' NOT NULL,
	"manifestation_id" uuid,
	"representation_id" uuid,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reading_position_mapping_quality_check" CHECK ("reading_positions"."mapping_quality" IN ('exact', 'mapped', 'approximate', 'independent')),
	CONSTRAINT "reading_positions_occurrence_id_reading_occurrences_id_fk" FOREIGN KEY ("occurrence_id") REFERENCES "public"."reading_occurrences"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "reading_positions_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "reading_positions_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "reading_position_occurrence_source_unique" ON "reading_positions" USING btree ("occurrence_id","source_type","source_key");
--> statement-breakpoint
CREATE INDEX "reading_position_occurrence_observed_idx" ON "reading_positions" USING btree ("occurrence_id","observed_at");
--> statement-breakpoint
CREATE TABLE "journal_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"kind" text NOT NULL,
	"content" text NOT NULL,
	"note" text,
	"occurrence_id" uuid,
	"manifestation_id" uuid,
	"representation_id" uuid,
	"location_json" jsonb,
	"mapping_quality" text DEFAULT 'independent' NOT NULL,
	"source_type" text DEFAULT 'feylore' NOT NULL,
	"source_record_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "journal_entry_kind_check" CHECK ("journal_entries"."kind" IN ('note', 'quote', 'highlight')),
	CONSTRAINT "journal_entry_mapping_quality_check" CHECK ("journal_entries"."mapping_quality" IN ('exact', 'mapped', 'approximate', 'independent')),
	CONSTRAINT "journal_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "journal_entries_occurrence_id_reading_occurrences_id_fk" FOREIGN KEY ("occurrence_id") REFERENCES "public"."reading_occurrences"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "journal_entries_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "journal_entries_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entry_source_record_unique" ON "journal_entries" USING btree ("user_id","source_type","source_record_id") WHERE "journal_entries"."source_record_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "journal_entry_user_subject_created_idx" ON "journal_entries" USING btree ("user_id","subject_type","subject_id","created_at");