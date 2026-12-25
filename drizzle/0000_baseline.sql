CREATE TYPE "public"."book_rating_recommendation" AS ENUM('yes', 'no');--> statement-breakpoint
CREATE TYPE "public"."book_rating_scope" AS ENUM('core', 'genre');--> statement-breakpoint
CREATE TYPE "public"."book_review_status" AS ENUM('draft', 'completed');--> statement-breakpoint
CREATE TYPE "public"."challenge_format" AS ENUM('simple', 'bingo', 'quest');--> statement-breakpoint
CREATE TYPE "public"."challenge_join_policy" AS ENUM('open', 'invite_only', 'club_members');--> statement-breakpoint
CREATE TYPE "public"."challenge_participant_state" AS ENUM('joined', 'left', 'completed');--> statement-breakpoint
CREATE TYPE "public"."challenge_state" AS ENUM('draft', 'upcoming', 'active', 'completed', 'ended', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."challenge_visibility" AS ENUM('public', 'private', 'club');--> statement-breakpoint
CREATE TYPE "public"."club_context" AS ENUM('general', 'book', 'video', 'ttrpg');--> statement-breakpoint
CREATE TYPE "public"."club_invite_status" AS ENUM('pending', 'accepted', 'revoked', 'expired');--> statement-breakpoint
CREATE TYPE "public"."club_member_role" AS ENUM('owner', 'moderator', 'member');--> statement-breakpoint
CREATE TYPE "public"."club_poll_discovery_source" AS ENUM('tbr', 'club_queued', 'manual', 'library');--> statement-breakpoint
CREATE TYPE "public"."club_poll_status" AS ENUM('draft', 'active', 'closed', 'applied');--> statement-breakpoint
CREATE TYPE "public"."club_post_body_format" AS ENUM('plain', 'structured');--> statement-breakpoint
CREATE TYPE "public"."club_post_reaction" AS ENUM('like');--> statement-breakpoint
CREATE TYPE "public"."club_read_status" AS ENUM('scheduled', 'active', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."club_schedule_frequency" AS ENUM('once', 'daily', 'weekly', 'monthly');--> statement-breakpoint
CREATE TYPE "public"."club_schedule_occurrence_status" AS ENUM('upcoming', 'open', 'completed', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."club_schedule_status" AS ENUM('active', 'paused', 'completed');--> statement-breakpoint
CREATE TYPE "public"."club_schedule_topic_timing" AS ENUM('at_scheduled_time', 'immediate', 'hours_before');--> statement-breakpoint
CREATE TYPE "public"."club_selection_method" AS ENUM('simple_poll', 'ranked_choice', 'random_draw');--> statement-breakpoint
CREATE TYPE "public"."club_selection_phase" AS ENUM('draft', 'nominations_open', 'nominations_closed', 'voting_open', 'completed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."club_topic_kind" AS ENUM('discussion', 'announcement');--> statement-breakpoint
CREATE TYPE "public"."club_visibility" AS ENUM('private', 'public');--> statement-breakpoint
CREATE TYPE "public"."club_work_status" AS ENUM('current', 'queued', 'completed', 'associated');--> statement-breakpoint
CREATE TYPE "public"."download_status" AS ENUM('queued', 'in_progress', 'available', 'failed', 'removed');--> statement-breakpoint
CREATE TYPE "public"."font_family_source" AS ENUM('built_in', 'uploaded');--> statement-breakpoint
CREATE TYPE "public"."font_family_status" AS ENUM('active', 'disabled');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."library_content_type" AS ENUM('book', 'audiobook', 'music', 'movies', 'tv');--> statement-breakpoint
CREATE TYPE "public"."media_order_resolution" AS ENUM('resolved', 'ambiguous', 'unresolved', 'unavailable');--> statement-breakpoint
CREATE TYPE "public"."media_order_type" AS ENUM('publication', 'release', 'chronological', 'recommended', 'completionist', 'custom');--> statement-breakpoint
CREATE TYPE "public"."organization_policy_mode" AS ENUM('in_place', 'managed');--> statement-breakpoint
CREATE TYPE "public"."people_entity_type" AS ENUM('person', 'group', 'organization');--> statement-breakpoint
CREATE TYPE "public"."presence_kind" AS ENUM('reading', 'listening', 'watching');--> statement-breakpoint
CREATE TYPE "public"."presence_source" AS ENUM('feylore-reader', 'feylore-player', 'integration');--> statement-breakpoint
CREATE TYPE "public"."shelf_kind" AS ENUM('basic', 'rules', 'universe');--> statement-breakpoint
CREATE TYPE "public"."shelf_visibility" AS ENUM('private', 'shared', 'collaborative', 'club');--> statement-breakpoint
CREATE TYPE "public"."storage_kind" AS ENUM('managed', 'external', 'read_only');--> statement-breakpoint
CREATE TABLE "achievement_definitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"icon" text,
	"presentation" jsonb,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"source_label" text,
	"created_by_user_id" uuid,
	"state" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "activity_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"subject_type" text,
	"subject_id" text,
	"visibility" text DEFAULT 'private' NOT NULL,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "album_artists" (
	"id" uuid PRIMARY KEY NOT NULL,
	"album_id" varchar(6) NOT NULL,
	"artist_id" varchar(6) NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	"sort_order" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "album_genres" (
	"id" uuid PRIMARY KEY NOT NULL,
	"album_id" varchar(6) NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "albums" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"description" text,
	"release_date" text,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "albums_slug_unique" UNIQUE("slug"),
	CONSTRAINT "albums_id_format" CHECK ("albums"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "albums_slug_status_check" CHECK ("albums"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "audiobook_authors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"audiobook_id" varchar(6) NOT NULL,
	"name" text NOT NULL,
	"people_id" varchar(6),
	"sort_order" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audiobook_genres" (
	"id" uuid PRIMARY KEY NOT NULL,
	"audiobook_id" varchar(6) NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audiobook_narrators" (
	"id" uuid PRIMARY KEY NOT NULL,
	"audiobook_id" varchar(6) NOT NULL,
	"name" text NOT NULL,
	"people_id" varchar(6),
	"sort_order" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audiobook_series" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audiobook_series_members" (
	"id" uuid PRIMARY KEY NOT NULL,
	"series_id" uuid NOT NULL,
	"audiobook_id" varchar(6) NOT NULL,
	"position" bigint
);
--> statement-breakpoint
CREATE TABLE "audiobooks" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"description" text,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audiobooks_slug_unique" UNIQUE("slug"),
	CONSTRAINT "audiobooks_id_format" CHECK ("audiobooks"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "audiobooks_slug_status_check" CHECK ("audiobooks"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "audit_events" (
	"outcome" text DEFAULT 'recorded' NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_user_id" uuid,
	"type" text NOT NULL,
	"resource_type" text,
	"resource_id" text,
	"ip_address" text,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_events_outcome_check" CHECK ("audit_events"."outcome" IN ('recorded','success','denied','failure'))
);
--> statement-breakpoint
CREATE TABLE "bingo_boards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"challenge_id" uuid NOT NULL,
	"size" integer NOT NULL,
	"victory" text DEFAULT 'line' NOT NULL,
	"victory_lines" integer,
	"style_key" text DEFAULT 'default' NOT NULL,
	"presentation" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bingo_boards_challenge_id_unique" UNIQUE("challenge_id"),
	CONSTRAINT "bingo_boards_size" CHECK ("bingo_boards"."size" IN (3, 4, 5)),
	CONSTRAINT "bingo_boards_victory" CHECK ("bingo_boards"."victory" IN ('line', 'n_lines', 'blackout'))
);
--> statement-breakpoint
CREATE TABLE "bingo_squares" (
	"id" uuid PRIMARY KEY NOT NULL,
	"board_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"objective_id" uuid,
	"free_space" boolean DEFAULT false NOT NULL,
	"label" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bingo_squares_position" CHECK ("bingo_squares"."position" >= 0 AND "bingo_squares"."position" < 25)
);
--> statement-breakpoint
CREATE TABLE "book_authors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"book_id" varchar(6) NOT NULL,
	"name" text NOT NULL,
	"people_id" varchar(6),
	"sort_order" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "book_contributors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"book_id" varchar(6) NOT NULL,
	"name" text NOT NULL,
	"sort_order" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "book_genres" (
	"id" uuid PRIMARY KEY NOT NULL,
	"book_id" varchar(6) NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "book_rating_dimensions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"scope" "book_rating_scope" NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"display_order" bigint DEFAULT 0 NOT NULL,
	"required" boolean DEFAULT false NOT NULL,
	"contributes_to_rating" boolean DEFAULT true NOT NULL,
	"weight" double precision DEFAULT 1 NOT NULL,
	"genre_definition_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_rating_dimensions_scope_def_check" CHECK (("book_rating_dimensions"."scope" = 'core' AND "book_rating_dimensions"."genre_definition_id" IS NULL) OR ("book_rating_dimensions"."scope" = 'genre' AND "book_rating_dimensions"."genre_definition_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "book_rating_genre_definitions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"genre_term_id" uuid NOT NULL,
	"media_type" text DEFAULT 'books' NOT NULL,
	"inheritance_mode" text DEFAULT 'custom' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"display_order" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "book_rating_genre_definitions_inheritance_check" CHECK ("book_rating_genre_definitions"."inheritance_mode" IN ('inherit', 'custom'))
);
--> statement-breakpoint
CREATE TABLE "book_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"book_id" varchar(6) NOT NULL,
	"status" "book_review_status" DEFAULT 'draft' NOT NULL,
	"recommendation" "book_rating_recommendation",
	"suggested_rating" double precision,
	"final_rating" double precision,
	"core_values" jsonb,
	"genre_values" jsonb,
	"trajectory" jsonb,
	"summary" text,
	"review" text,
	"review_edited" boolean DEFAULT false NOT NULL,
	"external_posts" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "book_series" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "book_series_members" (
	"id" uuid PRIMARY KEY NOT NULL,
	"series_id" uuid NOT NULL,
	"book_id" varchar(6) NOT NULL,
	"position" bigint
);
--> statement-breakpoint
CREATE TABLE "book_tags" (
	"id" uuid PRIMARY KEY NOT NULL,
	"book_id" varchar(6) NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "books" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"description" text,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "books_slug_unique" UNIQUE("slug"),
	CONSTRAINT "books_id_format" CHECK ("books"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "books_slug_status_check" CHECK ("books"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "campaign_resources" (
	"club_id" uuid NOT NULL,
	"book_id" varchar(6) NOT NULL,
	"section" text DEFAULT '' NOT NULL,
	"sort_order" integer NOT NULL,
	CONSTRAINT "campaign_resources_club_id_book_id_pk" PRIMARY KEY("club_id","book_id"),
	CONSTRAINT "campaign_section_length" CHECK (char_length("campaign_resources"."section") <= 100)
);
--> statement-breakpoint
CREATE TABLE "challenge_invites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"challenge_id" uuid NOT NULL,
	"inviter_user_id" uuid NOT NULL,
	"invitee_user_id" uuid NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"responded_at" timestamp with time zone,
	CONSTRAINT "challenge_invites_state" CHECK ("challenge_invites"."state" IN ('pending', 'accepted', 'declined')),
	CONSTRAINT "challenge_invites_no_self" CHECK ("challenge_invites"."inviter_user_id" <> "challenge_invites"."invitee_user_id")
);
--> statement-breakpoint
CREATE TABLE "challenge_objectives" (
	"id" uuid PRIMARY KEY NOT NULL,
	"challenge_id" uuid NOT NULL,
	"metric" text NOT NULL,
	"aggregation" jsonb DEFAULT '{"kind":"count"}'::jsonb NOT NULL,
	"target" integer NOT NULL,
	"activity" text DEFAULT 'finish' NOT NULL,
	"basis" text DEFAULT 'completed' NOT NULL,
	"domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rule" jsonb,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "challenge_objectives_target" CHECK ("challenge_objectives"."target" > 0)
);
--> statement-breakpoint
CREATE TABLE "challenge_participants" (
	"challenge_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"state" "challenge_participant_state" DEFAULT 'joined' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	CONSTRAINT "challenge_participants_challenge_id_user_id_pk" PRIMARY KEY("challenge_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "challenges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"format" "challenge_format" DEFAULT 'simple' NOT NULL,
	"creator_user_id" uuid NOT NULL,
	"club_id" uuid,
	"visibility" "challenge_visibility" DEFAULT 'public' NOT NULL,
	"join_policy" "challenge_join_policy" DEFAULT 'open' NOT NULL,
	"state" "challenge_state" DEFAULT 'draft' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "challenges_date_order" CHECK ("challenges"."ends_at" > "challenges"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "club_content_mentions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"topic_id" uuid,
	"post_id" uuid,
	"mentioned_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "club_invites" (
	"id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"inviter_user_id" uuid NOT NULL,
	"invitee_user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"status" "club_invite_status" DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_invites_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "club_members" (
	"club_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "club_member_role" DEFAULT 'member' NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_visited_at" timestamp with time zone,
	CONSTRAINT "club_members_club_id_user_id_pk" PRIMARY KEY("club_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "club_occurrence_check_ins" (
	"id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"occurrence_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"checked_in_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "club_orders" (
	"club_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_orders_club_id_order_id_pk" PRIMARY KEY("club_id","order_id")
);
--> statement-breakpoint
CREATE TABLE "club_poll_options" (
	"id" uuid PRIMARY KEY NOT NULL,
	"poll_id" uuid NOT NULL,
	"work_subject_type" text NOT NULL,
	"work_subject_id" text NOT NULL,
	"discovery_source" "club_poll_discovery_source" DEFAULT 'manual' NOT NULL,
	"tbr_member_count" integer,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "club_poll_votes" (
	"poll_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_poll_votes_poll_id_user_id_pk" PRIMARY KEY("poll_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "club_polls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"title" text NOT NULL,
	"status" "club_poll_status" DEFAULT 'draft' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"published_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"applied_at" timestamp with time zone,
	"winning_option_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "club_post_reactions" (
	"post_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"reaction" "club_post_reaction" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_post_reactions_post_id_user_id_pk" PRIMARY KEY("post_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "club_posts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"topic_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"body_format" "club_post_body_format" DEFAULT 'plain' NOT NULL,
	"deleted_at" timestamp with time zone,
	"deleted_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "club_quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"media_location" jsonb,
	"spoiler_boundary" jsonb,
	"club_read_id" uuid,
	"club_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"work_subject_type" text NOT NULL,
	"work_subject_id" text NOT NULL,
	"text" text NOT NULL,
	"source_annotation_id" uuid,
	"locator_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "club_reads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"work_subject_type" text NOT NULL,
	"work_subject_id" text,
	"candidate_snapshot" jsonb,
	"status" "club_read_status" DEFAULT 'scheduled' NOT NULL,
	"start_date" timestamp with time zone,
	"target_end_date" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_by" uuid,
	"selection_round_id" uuid,
	"legacy_club_work_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_reads_content_reference" CHECK ("club_reads"."work_subject_id" IS NOT NULL OR "club_reads"."candidate_snapshot" IS NOT NULL),
	CONSTRAINT "club_reads_date_order" CHECK ("club_reads"."target_end_date" IS NULL OR "club_reads"."start_date" IS NULL OR "club_reads"."target_end_date" >= "club_reads"."start_date")
);
--> statement-breakpoint
CREATE TABLE "club_schedule_occurrences" (
	"id" uuid PRIMARY KEY NOT NULL,
	"schedule_id" uuid,
	"media_order_entry_id" uuid,
	"media_order_revision_number" integer,
	"club_read_id" uuid,
	"club_id" uuid NOT NULL,
	"work_subject_type" text,
	"work_subject_id" text,
	"scheduled_at" timestamp with time zone NOT NULL,
	"opens_at" timestamp with time zone NOT NULL,
	"consumption" jsonb NOT NULL,
	"title" text NOT NULL,
	"topic_id" uuid,
	"status" "club_schedule_occurrence_status" DEFAULT 'upcoming' NOT NULL,
	"sequence_number" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_schedule_occurrences_order_revision_pair" CHECK (("club_schedule_occurrences"."media_order_entry_id" IS NULL) = ("club_schedule_occurrences"."media_order_revision_number" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "club_schedules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"media_order_id" uuid,
	"media_order_revision_number" integer,
	"club_read_id" uuid,
	"club_id" uuid NOT NULL,
	"club_work_id" uuid,
	"title" text NOT NULL,
	"event_kind" text DEFAULT 'checkin' NOT NULL,
	"frequency" "club_schedule_frequency" NOT NULL,
	"interval" integer DEFAULT 1 NOT NULL,
	"day_of_week" integer,
	"day_of_month" integer,
	"time_of_day" text DEFAULT '19:00' NOT NULL,
	"timezone" text DEFAULT 'UTC' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"max_occurrences" integer,
	"consumption" jsonb NOT NULL,
	"topic_title_template" text DEFAULT '{{date}} — {{consumptionLabel}}' NOT NULL,
	"topic_body_template" text DEFAULT 'Discussion for {{consumptionLabel}}.' NOT NULL,
	"topic_timing" "club_schedule_topic_timing" DEFAULT 'at_scheduled_time' NOT NULL,
	"hours_before" integer,
	"auto_create_topic" boolean DEFAULT true NOT NULL,
	"status" "club_schedule_status" DEFAULT 'active' NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_schedules_order_revision_pair" CHECK (("club_schedules"."media_order_id" IS NULL) = ("club_schedules"."media_order_revision_number" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "club_selection_ballots" (
	"round_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"ranking" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_selection_ballots_round_id_user_id_pk" PRIMARY KEY("round_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "club_selection_candidates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"round_id" uuid NOT NULL,
	"work_subject_type" text NOT NULL,
	"work_subject_id" text,
	"snapshot" jsonb NOT NULL,
	"eligible" boolean DEFAULT true NOT NULL,
	"legacy_option_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_selection_candidates_legacy_option_id_unique" UNIQUE("legacy_option_id")
);
--> statement-breakpoint
CREATE TABLE "club_selection_nominations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"round_id" uuid NOT NULL,
	"candidate_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "club_selection_rounds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"title" text NOT NULL,
	"phase" "club_selection_phase" DEFAULT 'draft' NOT NULL,
	"method" "club_selection_method" DEFAULT 'simple_poll' NOT NULL,
	"nomination_starts_at" timestamp with time zone,
	"nomination_ends_at" timestamp with time zone,
	"voting_starts_at" timestamp with time zone,
	"voting_ends_at" timestamp with time zone,
	"next_read_starts_at" timestamp with time zone,
	"nomination_limit" integer DEFAULT 2 NOT NULL,
	"configuration" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"result" jsonb,
	"created_by" uuid,
	"legacy_poll_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_selection_rounds_legacy_poll_id_unique" UNIQUE("legacy_poll_id"),
	CONSTRAINT "club_selection_nomination_limit" CHECK ("club_selection_rounds"."nomination_limit" > 0)
);
--> statement-breakpoint
CREATE TABLE "club_shelves" (
	"club_id" uuid NOT NULL,
	"shelf_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_shelves_club_id_shelf_id_pk" PRIMARY KEY("club_id","shelf_id")
);
--> statement-breakpoint
CREATE TABLE "club_topic_read_state" (
	"topic_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "club_topic_read_state_topic_id_user_id_pk" PRIMARY KEY("topic_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "club_topics" (
	"shared_quote_id" uuid,
	"id" uuid PRIMARY KEY NOT NULL,
	"media_location" jsonb,
	"spoiler_boundary" jsonb,
	"club_read_id" uuid,
	"club_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"kind" "club_topic_kind" NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"body_format" "club_post_body_format" DEFAULT 'plain' NOT NULL,
	"work_subject_type" text,
	"work_subject_id" text,
	"schedule_occurrence_id" uuid,
	"pinned" boolean DEFAULT false NOT NULL,
	"closed" boolean DEFAULT false NOT NULL,
	"reply_count" integer DEFAULT 0 NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "club_works" (
	"id" uuid PRIMARY KEY NOT NULL,
	"club_id" uuid NOT NULL,
	"work_subject_type" text NOT NULL,
	"work_subject_id" text NOT NULL,
	"status" "club_work_status" DEFAULT 'associated' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clubs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"cover_file_id" uuid,
	"visibility" "club_visibility" DEFAULT 'private' NOT NULL,
	"context" "club_context" DEFAULT 'general' NOT NULL,
	"selection_defaults" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"read_defaults" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creative_work_expressions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"work_type" text NOT NULL,
	"work_id" text NOT NULL,
	"label" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creative_work_identifiers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"identifier_type" text NOT NULL,
	"value" text NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creative_work_manifestations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"expression_id" uuid NOT NULL,
	"label" text,
	"external_id_type" text,
	"external_id" text,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "creative_work_relationships" (
	"id" uuid PRIMARY KEY NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"relationship_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "custom_field_values" (
	"id" uuid PRIMARY KEY NOT NULL,
	"field_id" uuid NOT NULL,
	"subject_id" text NOT NULL,
	"value" jsonb NOT NULL,
	"set_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "database_backups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"storage_id" uuid NOT NULL,
	"relative_path" text NOT NULL,
	"state" text NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"checksum" text,
	"size" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"verified_at" timestamp with time zone,
	"verification_run_id" uuid,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"user_agent" text,
	"settings_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"state_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "downloads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"device_id" uuid,
	"file_id" uuid NOT NULL,
	"status" "download_status" DEFAULT 'queued' NOT NULL,
	"bytes_total" bigint,
	"bytes_downloaded" bigint DEFAULT 0,
	"prepare_payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "field_overrides" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"field" text NOT NULL,
	"value" jsonb NOT NULL,
	"set_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "file_technical_metadata" (
	"id" uuid PRIMARY KEY NOT NULL,
	"file_id" uuid NOT NULL,
	"extractor" text NOT NULL,
	"payload" jsonb NOT NULL,
	"extracted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"storage_location_id" uuid NOT NULL,
	"relative_path" text NOT NULL,
	"size" bigint DEFAULT 0 NOT NULL,
	"media_type" text,
	"checksum" text,
	"mtime" timestamp with time zone,
	"missing_at" timestamp with time zone,
	"source_evidence" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "font_contributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"face_id" uuid NOT NULL,
	"contributor_user_id" uuid,
	"kind" text NOT NULL,
	"batch_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "font_contributions_kind_check" CHECK ("font_contributions"."kind" IN ('administrator','user'))
);
--> statement-breakpoint
CREATE TABLE "font_faces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"family_id" uuid NOT NULL,
	"font_file_id" uuid NOT NULL,
	"weight_min" integer NOT NULL,
	"weight_max" integer NOT NULL,
	"style" text DEFAULT 'normal' NOT NULL,
	"stretch" integer DEFAULT 100 NOT NULL,
	"is_variable" boolean DEFAULT false NOT NULL,
	"axes" jsonb,
	"postscript_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "font_faces_family_weight_style_key" UNIQUE("family_id","weight_min","weight_max","style"),
	CONSTRAINT "font_faces_style_check" CHECK ("font_faces"."style" IN ('normal','italic','oblique')),
	CONSTRAINT "font_faces_weight_check" CHECK ("font_faces"."weight_min" >= 1 AND "font_faces"."weight_max" <= 1000 AND "font_faces"."weight_min" <= "font_faces"."weight_max")
);
--> statement-breakpoint
CREATE TABLE "font_families" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"internal_name" text NOT NULL,
	"display_label" text NOT NULL,
	"category" text NOT NULL,
	"source" "font_family_source" NOT NULL,
	"status" "font_family_status" DEFAULT 'active' NOT NULL,
	"css_family" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "font_families_slug_unique" UNIQUE("slug"),
	CONSTRAINT "font_families_css_family_unique" UNIQUE("css_family"),
	CONSTRAINT "font_families_category_check" CHECK ("font_families"."category" IN ('serif','sans-serif','monospace','display','handwriting','other'))
);
--> statement-breakpoint
CREATE TABLE "font_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"checksum" text NOT NULL,
	"file_id" uuid,
	"builtin_asset_key" text,
	"format" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "font_files_checksum_unique" UNIQUE("checksum"),
	CONSTRAINT "font_files_builtin_asset_key_unique" UNIQUE("builtin_asset_key"),
	CONSTRAINT "font_files_format_check" CHECK ("font_files"."format" IN ('woff2','woff','ttf','otf')),
	CONSTRAINT "font_files_source_check" CHECK (("font_files"."file_id" IS NOT NULL AND "font_files"."builtin_asset_key" IS NULL) OR ("font_files"."file_id" IS NULL AND "font_files"."builtin_asset_key" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "goals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"icon" text,
	"visibility" text DEFAULT 'private' NOT NULL,
	"metric" text NOT NULL,
	"aggregation" jsonb DEFAULT '{"kind":"count"}'::jsonb NOT NULL,
	"target" integer NOT NULL,
	"activity" text DEFAULT 'finish' NOT NULL,
	"basis" text DEFAULT 'completed' NOT NULL,
	"starts_at" timestamp with time zone,
	"ends_at" timestamp with time zone,
	"domains" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rule" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "goodreads_import_staging" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"options" jsonb NOT NULL,
	"records" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "import_activity" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"source_kind" text NOT NULL,
	"filename" text NOT NULL,
	"module" text,
	"outcome" text NOT NULL,
	"work_type" text,
	"work_id" text,
	"representation_id" uuid,
	"title" text,
	"reason" text,
	"processing_status" text DEFAULT 'none' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "import_activity_source_kind_check" CHECK ("import_activity"."source_kind" IN ('upload', 'scan', 'watch', 'indexed')),
	CONSTRAINT "import_activity_outcome_check" CHECK ("import_activity"."outcome" IN ('registered', 'duplicate', 'skipped', 'attention', 'failed')),
	CONSTRAINT "import_activity_processing_status_check" CHECK ("import_activity"."processing_status" IN ('none', 'queued', 'running', 'completed', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "integrations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"config_encrypted" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integrations_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "job_execution_attempts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"worker_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"outcome" text,
	"reason" text
);
--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"boss_job_id" text,
	"definition_version" integer DEFAULT 1 NOT NULL,
	"conflict_scopes" text[] DEFAULT '{}' NOT NULL,
	"parent_run_id" uuid,
	"actor_user_id" uuid,
	"configuration_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"definition_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"trigger_kind" text DEFAULT 'event' NOT NULL,
	"control_state" text DEFAULT 'active' NOT NULL,
	"blocked_reason" text,
	"processor_id" text,
	"operation_key" text,
	"singleton_key" text,
	"correlation_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"resource" text DEFAULT 'general' NOT NULL,
	"priority" text DEFAULT 'bulk' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"execution_id" uuid,
	"lease_until" timestamp with time zone,
	"cancel_requested_at" timestamp with time zone,
	"eligible_at" timestamp with time zone DEFAULT now() NOT NULL,
	"outcome" text,
	"type" text NOT NULL,
	"task_key" text NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"attempts" bigint DEFAULT 1 NOT NULL,
	"progress" bigint,
	"error" text,
	"log_excerpt" text,
	"payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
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
	CONSTRAINT "journal_entry_mapping_quality_check" CHECK ("journal_entries"."mapping_quality" IN ('exact', 'mapped', 'approximate', 'independent'))
);
--> statement-breakpoint
CREATE TABLE "libraries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"intended_domain" text,
	"content_type" "library_content_type" DEFAULT 'book',
	"enabled" boolean DEFAULT true NOT NULL,
	"storage_location_id" uuid,
	"organization_policy" jsonb DEFAULT '{"mode":"managed","template":"{author}/{series}/{title}"}'::jsonb,
	"normalization_policy" jsonb DEFAULT '{"epub":{"enabled":true,"target":"epub-3.3"}}'::jsonb,
	"supported_formats" text[] DEFAULT ARRAY['epub','pdf','mobi','azw3','cbz']::text[],
	"stats_cached" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "library_memberships" (
	"user_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "library_storage_locations" (
	"library_id" uuid NOT NULL,
	"storage_location_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "library_watch_roots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"storage_location_id" uuid NOT NULL,
	"target_library_id" uuid NOT NULL,
	"relative_path" text DEFAULT '' NOT NULL,
	"mode" text DEFAULT 'watch' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"preset_id" text,
	"options" jsonb,
	"last_scanned_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "library_watch_roots_mode_check" CHECK ("library_watch_roots"."mode" IN ('scan', 'watch'))
);
--> statement-breakpoint
CREATE TABLE "live_tv_channels" (
	"id" uuid PRIMARY KEY NOT NULL,
	"playlist_id" uuid NOT NULL,
	"name" text NOT NULL,
	"group_title" text,
	"logo_url" text,
	"stream_url" text NOT NULL,
	"tvg_id" text,
	"sort_order" bigint DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "live_tv_playlists" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"source_kind" text NOT NULL,
	"source_url" text,
	"epg_url" text,
	"source_config" jsonb,
	"credentials_encrypted" text,
	"sync_in_progress" boolean DEFAULT false NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "live_tv_playlists_source_kind_check" CHECK ("live_tv_playlists"."source_kind" IN ('m3u', 'manual'))
);
--> statement-breakpoint
CREATE TABLE "live_tv_programs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"channel_id" uuid NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "maintenance_alert_states" (
	"task" text NOT NULL,
	"scope_key" text NOT NULL,
	"signature" text NOT NULL,
	"generation" bigint DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	CONSTRAINT "maintenance_alert_states_task_scope_key_pk" PRIMARY KEY("task","scope_key")
);
--> statement-breakpoint
CREATE TABLE "maintenance_directories" (
	"run_id" uuid NOT NULL,
	"storage_id" uuid NOT NULL,
	"relative_path" text NOT NULL,
	"complete" boolean DEFAULT false NOT NULL,
	CONSTRAINT "maintenance_directories_run_id_storage_id_relative_path_pk" PRIMARY KEY("run_id","storage_id","relative_path")
);
--> statement-breakpoint
CREATE TABLE "maintenance_findings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"finding_key" text NOT NULL,
	"reason" text NOT NULL,
	"subject_type" text,
	"subject_id" text,
	CONSTRAINT "maintenance_findings_run_id_finding_key_reason_unique" UNIQUE("run_id","finding_key","reason")
);
--> statement-breakpoint
CREATE TABLE "maintenance_reports" (
	"run_id" uuid PRIMARY KEY NOT NULL,
	"scope" jsonb NOT NULL,
	"checkpoint" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"examined" bigint DEFAULT 0 NOT NULL,
	"updated" bigint DEFAULT 0 NOT NULL,
	"skipped" bigint DEFAULT 0 NOT NULL,
	"unresolved" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "maintenance_scan_entries" (
	"run_id" uuid NOT NULL,
	"storage_id" uuid NOT NULL,
	"relative_path" text NOT NULL,
	CONSTRAINT "maintenance_scan_entries_run_id_storage_id_relative_path_pk" PRIMARY KEY("run_id","storage_id","relative_path")
);
--> statement-breakpoint
CREATE TABLE "media_order_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"stable_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_order_grants" (
	"order_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"can_edit" boolean DEFAULT true NOT NULL,
	CONSTRAINT "media_order_grants_order_id_user_id_pk" PRIMARY KEY("order_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "media_order_revision_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"revision_id" uuid NOT NULL,
	"order_entry_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"content" jsonb NOT NULL,
	"resolution" "media_order_resolution" DEFAULT 'unresolved' NOT NULL,
	"resolved_subject_type" text,
	"resolved_subject_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_order_revisions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"revision_number" integer NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"type" "media_order_type" DEFAULT 'custom' NOT NULL,
	"source" jsonb,
	"continuity" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "media_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"portable_id" text NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"current_revision_number" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metadata_custom_field_options" (
	"id" uuid PRIMARY KEY NOT NULL,
	"field_id" uuid NOT NULL,
	"option_key" text NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metadata_custom_fields" (
	"id" uuid PRIMARY KEY NOT NULL,
	"media_module" text NOT NULL,
	"entity_type" text NOT NULL,
	"field_key" text NOT NULL,
	"display_name" text NOT NULL,
	"field_type" text NOT NULL,
	"description" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metadata_dataset_activation_work" (
	"version_id" uuid PRIMARY KEY NOT NULL,
	"provider_key" text NOT NULL,
	"actor_user_id" uuid,
	"cursor_type" text,
	"cursor_id" text,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "metadata_dataset_keys" (
	"version_id" uuid NOT NULL,
	"lookup_key" text NOT NULL,
	"entity_id" text NOT NULL,
	CONSTRAINT "metadata_dataset_keys_pkey" PRIMARY KEY("version_id","lookup_key","entity_id")
);
--> statement-breakpoint
CREATE TABLE "metadata_dataset_records" (
	"version_id" uuid NOT NULL,
	"entity_id" text NOT NULL,
	"kind" text NOT NULL,
	"document" jsonb NOT NULL,
	CONSTRAINT "metadata_dataset_records_pkey" PRIMARY KEY("version_id","entity_id")
);
--> statement-breakpoint
CREATE TABLE "metadata_dataset_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"dataset_id" text NOT NULL,
	"version" text NOT NULL,
	"implementation_version" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"source" jsonb NOT NULL,
	"claim_token" uuid,
	"artifact" text,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"records" bigint DEFAULT 0 NOT NULL,
	"index_bytes" bigint DEFAULT 0 NOT NULL,
	"checkpoint" bigint DEFAULT 0 NOT NULL,
	"verification" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metadata_dataset_versions_status_check" CHECK ("metadata_dataset_versions"."status" IN ('queued','downloading','indexing','active','superseded','failed','cancelled','removed'))
);
--> statement-breakpoint
CREATE TABLE "metadata_datasets" (
	"id" text PRIMARY KEY NOT NULL,
	"provider_key" text NOT NULL,
	"dataset_key" text NOT NULL,
	"configuration" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"active_version" uuid,
	"available" jsonb,
	"checked_at" timestamp with time zone,
	CONSTRAINT "metadata_datasets_provider_key_dataset_key_key" UNIQUE("provider_key","dataset_key")
);
--> statement-breakpoint
CREATE TABLE "metadata_enrichment_control" (
	"id" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"next_run_at" timestamp with time zone,
	"run_id" uuid,
	"last_started_at" timestamp with time zone,
	"last_completed_at" timestamp with time zone,
	"last_outcomes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "metadata_enrichment_control_id_check" CHECK ("metadata_enrichment_control"."id")
);
--> statement-breakpoint
CREATE TABLE "metadata_enrichment_subjects" (
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"module" text NOT NULL,
	"requested_by" uuid,
	"state" text NOT NULL,
	"policy" jsonb NOT NULL,
	"embedded" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"needs_apply" boolean DEFAULT false NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"eligible_at" timestamp with time zone DEFAULT now() NOT NULL,
	"run_id" uuid,
	"execution_id" uuid,
	"reason" text,
	"outcomes" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metadata_enrichment_subjects_pkey" PRIMARY KEY("subject_type","subject_id"),
	CONSTRAINT "metadata_enrichment_subjects_state_check" CHECK ("metadata_enrichment_subjects"."state" IN ('not_required','pending','processing','completed','failed','disabled'))
);
--> statement-breakpoint
CREATE TABLE "metadata_field_provenance" (
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"field" text NOT NULL,
	"source_key" text NOT NULL,
	"source_category" text NOT NULL,
	"origin" text NOT NULL,
	"updated_by_user_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metadata_field_provenance_subject_type_subject_id_field_pk" PRIMARY KEY("subject_type","subject_id","field")
);
--> statement-breakpoint
CREATE TABLE "metadata_formatting_suggestions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"raw_value" text NOT NULL,
	"normalized_value" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"suggested_term_id" uuid,
	"suggestion_type" text NOT NULL,
	"context" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metadata_formatting_suggestions_kind_check" CHECK ("metadata_formatting_suggestions"."kind" IN ('genre', 'tag')),
	CONSTRAINT "metadata_formatting_suggestions_status_check" CHECK ("metadata_formatting_suggestions"."status" IN ('open', 'resolved', 'ignored')),
	CONSTRAINT "metadata_formatting_suggestions_type_check" CHECK ("metadata_formatting_suggestions"."suggestion_type" IN ('similar_name', 'suggest_alias', 'placement'))
);
--> statement-breakpoint
CREATE TABLE "metadata_matching_rules" (
	"media_module" text PRIMARY KEY NOT NULL,
	"rules" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metadata_policies" (
	"media_module" text NOT NULL,
	"field_id" text NOT NULL,
	"provider_source_order" jsonb NOT NULL,
	"import_source_order" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metadata_policies_media_module_field_id_pk" PRIMARY KEY("media_module","field_id")
);
--> statement-breakpoint
CREATE TABLE "metadata_provider_cache" (
	"cache_key" text PRIMARY KEY NOT NULL,
	"provider_key" text NOT NULL,
	"upstream_id" text NOT NULL,
	"state" text NOT NULL,
	"candidate" jsonb,
	"bytes" integer DEFAULT 0 NOT NULL,
	"claim_id" uuid,
	"lease_until" timestamp with time zone,
	"retrieved_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"retry_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metadata_provider_cache_state_check" CHECK ("metadata_provider_cache"."state" IN ('pending','positive','negative','failed')),
	CONSTRAINT "metadata_provider_cache_bytes_check" CHECK ("metadata_provider_cache"."bytes">=0),
	CONSTRAINT "metadata_provider_cache_claim_check" CHECK (("metadata_provider_cache"."state"='pending')=("metadata_provider_cache"."claim_id" IS NOT NULL AND "metadata_provider_cache"."lease_until" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "metadata_provider_control" (
	"upstream_id" text PRIMARY KEY NOT NULL,
	"window_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"day_started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"window_requests" integer DEFAULT 0 NOT NULL,
	"day_requests" integer DEFAULT 0 NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"next_request_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retry_at" timestamp with time zone,
	"circuit_until" timestamp with time zone,
	CONSTRAINT "metadata_provider_control_counts_check" CHECK ("metadata_provider_control"."window_requests">=0 AND "metadata_provider_control"."day_requests">=0 AND "metadata_provider_control"."failures">=0)
);
--> statement-breakpoint
CREATE TABLE "metadata_provider_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"upstream_id" text NOT NULL,
	"priority" text NOT NULL,
	"state" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_until" timestamp with time zone NOT NULL,
	CONSTRAINT "metadata_provider_requests_state_check" CHECK ("metadata_provider_requests"."state" IN ('waiting','active')),
	CONSTRAINT "metadata_provider_requests_priority_check" CHECK ("metadata_provider_requests"."priority" IN ('interactive','bulk'))
);
--> statement-breakpoint
CREATE TABLE "metadata_providers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"contract_version" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"config_encrypted" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metadata_providers_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "metadata_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider_key" text NOT NULL,
	"external_id" text,
	"subject_type" text,
	"subject_id" text,
	"payload" jsonb NOT NULL,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "metadata_vocabulary_aliases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"term_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"alias" text NOT NULL,
	"normalized_alias" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metadata_vocabulary_aliases_kind_check" CHECK ("metadata_vocabulary_aliases"."kind" IN ('genre', 'tag'))
);
--> statement-breakpoint
CREATE TABLE "metadata_vocabulary_terms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"normalized_name" text NOT NULL,
	"slug" text NOT NULL,
	"parent_id" uuid,
	"media_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"sort_order" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "metadata_vocabulary_terms_kind_check" CHECK ("metadata_vocabulary_terms"."kind" IN ('genre', 'tag'))
);
--> statement-breakpoint
CREATE TABLE "movie_collection_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"collection_id" varchar(6) NOT NULL,
	"movie_id" varchar(6) NOT NULL,
	"sort_order" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "movie_collections" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "movie_collections_slug_unique" UNIQUE("slug"),
	CONSTRAINT "movie_collections_id_format" CHECK ("movie_collections"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "movie_collections_slug_status_check" CHECK ("movie_collections"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "movie_credits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"movie_id" varchar(6) NOT NULL,
	"person_id" varchar(6) NOT NULL,
	"role" text NOT NULL,
	"character" text,
	"sort_order" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "movie_genres" (
	"id" uuid PRIMARY KEY NOT NULL,
	"movie_id" varchar(6) NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "movie_people" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"name" text NOT NULL,
	"sort_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "movie_people_slug_unique" UNIQUE("slug"),
	CONSTRAINT "movie_people_id_format" CHECK ("movie_people"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "movie_people_slug_status_check" CHECK ("movie_people"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "movies" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"description" text,
	"release_date" text,
	"runtime_seconds" integer,
	"studio" text,
	"content_rating" text,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "movies_slug_unique" UNIQUE("slug"),
	CONSTRAINT "movies_id_format" CHECK ("movies"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "movies_slug_status_check" CHECK ("movies"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "music_artists" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"name" text NOT NULL,
	"sort_name" text,
	"people_id" varchar(6),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "music_artists_slug_unique" UNIQUE("slug"),
	CONSTRAINT "music_artists_id_format" CHECK ("music_artists"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "music_artists_slug_status_check" CHECK ("music_artists"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "music_playlist_tracks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"playlist_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"position" bigint DEFAULT 0 NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "music_playlists" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "music_tracks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"album_id" varchar(6) NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"disc_number" integer,
	"track_number" integer,
	"duration_seconds" integer,
	"representation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notification_types" (
	"key" text PRIMARY KEY NOT NULL,
	"label_key" text NOT NULL,
	"description" text NOT NULL,
	"category" text NOT NULL,
	"default_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"recipient_user_id" uuid NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"href" text,
	"actor_user_id" uuid,
	"subject_type" text,
	"subject_id" text,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"dedupe_key" text,
	"aggregate_key" text,
	"aggregated_count" integer DEFAULT 1 NOT NULL,
	"read_at" timestamp with time zone,
	"seen_at" timestamp with time zone,
	"hidden" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oidc_auth_states" (
	"id" uuid PRIMARY KEY NOT NULL,
	"state" text NOT NULL,
	"nonce" text NOT NULL,
	"code_verifier" text NOT NULL,
	"mode" text NOT NULL,
	"user_id" uuid,
	"return_to" text,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "oidc_auth_states_state_unique" UNIQUE("state")
);
--> statement-breakpoint
CREATE TABLE "operational_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"severity" text NOT NULL,
	"component" text NOT NULL,
	"event" text NOT NULL,
	"repetitions" integer DEFAULT 1 NOT NULL,
	"context" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "operational_logs_severity_check" CHECK ("operational_logs"."severity" IN ('info','warn','error'))
);
--> statement-breakpoint
CREATE TABLE "password_reset_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "password_reset_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "people" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"entity_type" "people_entity_type" DEFAULT 'person' NOT NULL,
	"name" text NOT NULL,
	"sort_name" text NOT NULL,
	"alternate_names" text[] DEFAULT '{}'::text[] NOT NULL,
	"bio" text,
	"pronouns" text,
	"personal_url" text,
	"birth_date" date,
	"death_date" date,
	"birth_place" text,
	"death_place" text,
	"photo_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_slug_unique" UNIQUE("slug"),
	CONSTRAINT "people_id_format" CHECK ("people"."id" ~ '^[a-z0-9]{6}$')
);
--> statement-breakpoint
CREATE TABLE "permissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"description" text,
	CONSTRAINT "permissions_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "person_credits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"people_id" varchar(6) NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"role" text NOT NULL,
	"character" text,
	"sort_order" bigint DEFAULT 0 NOT NULL,
	"credit_provenance" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "person_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"people_id" varchar(6) NOT NULL,
	"kind" text NOT NULL,
	"label" text,
	"url" text NOT NULL,
	"sort_order" bigint DEFAULT 0 NOT NULL,
	"provenance" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "person_provider_identifiers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"people_id" varchar(6) NOT NULL,
	"provider" text NOT NULL,
	"identifier" text NOT NULL,
	"provenance" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "person_relationships" (
	"id" uuid PRIMARY KEY NOT NULL,
	"people_id" varchar(6) NOT NULL,
	"related_people_id" varchar(6) NOT NULL,
	"relationship_type" text NOT NULL,
	"sort_order" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "personal_tags" (
	"user_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"tags" text[] NOT NULL,
	CONSTRAINT "personal_tags_user_id_subject_type_subject_id_pk" PRIMARY KEY("user_id","subject_type","subject_id"),
	CONSTRAINT "personal_tags_tags_check" CHECK (cardinality("personal_tags"."tags") BETWEEN 1 AND 32)
);
--> statement-breakpoint
CREATE TABLE "physical_copies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"holding_id" uuid NOT NULL,
	"manifestation_id" uuid,
	"format" text,
	"edition" text,
	"location" text,
	"condition" text,
	"is_signed" boolean DEFAULT false NOT NULL,
	"signer" text,
	"copy_number" integer,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "physical_copy_loans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"copy_id" uuid NOT NULL,
	"borrower_name" text NOT NULL,
	"borrower_user_id" uuid,
	"lent_at" timestamp with time zone NOT NULL,
	"expected_return_at" timestamp with time zone,
	"returned_at" timestamp with time zone,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "physical_holdings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"work_type" text DEFAULT 'book' NOT NULL,
	"work_id" varchar(6) NOT NULL,
	"manifestation_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "physical_holdings_work_type_check" CHECK ("physical_holdings"."work_type" IN ('book'))
);
--> statement-breakpoint
CREATE TABLE "podcast_episodes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"show_id" varchar(6) NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"guid" text NOT NULL,
	"published_at" timestamp with time zone,
	"duration_seconds" integer,
	"episode_number" integer,
	"season_number" integer,
	"enclosure_url" text,
	"enclosure_mime" text,
	"enclosure_bytes" bigint,
	"cover_file_id" uuid,
	"representation_id" uuid,
	"prepare_status" text DEFAULT 'none' NOT NULL,
	"prepare_error" text,
	"unavailable_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "podcast_episodes_prepare_status_check" CHECK ("podcast_episodes"."prepare_status" IN ('none', 'pending', 'ready', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "podcast_feeds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"show_id" varchar(6) NOT NULL,
	"feed_url" text NOT NULL,
	"etag" text,
	"last_modified" text,
	"last_fetched_at" timestamp with time zone,
	"last_error" text,
	"sync_in_progress" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "podcast_feeds_feed_url_unique" UNIQUE("feed_url")
);
--> statement-breakpoint
CREATE TABLE "podcast_shows" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"local_owner_id" uuid,
	"title" text NOT NULL,
	"description" text,
	"author" text,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "podcast_shows_slug_unique" UNIQUE("slug"),
	CONSTRAINT "podcast_shows_id_format" CHECK ("podcast_shows"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "podcast_shows_slug_status_check" CHECK ("podcast_shows"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "podcast_subscriptions" (
	"user_id" uuid NOT NULL,
	"show_id" varchar(6) NOT NULL,
	"subscribed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "presence_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" "presence_kind" NOT NULL,
	"work_type" text NOT NULL,
	"work_id" text NOT NULL,
	"expression_id" uuid,
	"manifestation_id" uuid,
	"representation_id" uuid,
	"source" "presence_source" NOT NULL,
	"source_instance" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_engaged_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_heartbeat_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "presence_sessions_kind_check" CHECK ("presence_sessions"."work_type" <> '' AND "presence_sessions"."work_id" <> '')
);
--> statement-breakpoint
CREATE TABLE "profile_guestbook_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"profile_user_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "profile_obsessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"note" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"pinned_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quest_edges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"graph_id" uuid NOT NULL,
	"from_node_id" uuid NOT NULL,
	"to_node_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quest_edges_no_self" CHECK ("quest_edges"."from_node_id" <> "quest_edges"."to_node_id")
);
--> statement-breakpoint
CREATE TABLE "quest_graphs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"challenge_id" uuid NOT NULL,
	"style_key" text DEFAULT 'default' NOT NULL,
	"presentation" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quest_graphs_challenge_id_unique" UNIQUE("challenge_id")
);
--> statement-breakpoint
CREATE TABLE "quest_nodes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"graph_id" uuid NOT NULL,
	"node_key" text NOT NULL,
	"kind" text DEFAULT 'objective' NOT NULL,
	"label" text NOT NULL,
	"optional" boolean DEFAULT false NOT NULL,
	"join" text DEFAULT 'any' NOT NULL,
	"pos_x" double precision DEFAULT 0 NOT NULL,
	"pos_y" double precision DEFAULT 0 NOT NULL,
	"objective_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quest_nodes_kind" CHECK ("quest_nodes"."kind" IN ('start', 'objective', 'junction', 'finish')),
	CONSTRAINT "quest_nodes_join" CHECK ("quest_nodes"."join" IN ('any', 'all'))
);
--> statement-breakpoint
CREATE TABLE "reading_activity" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"representation_id" uuid NOT NULL,
	"session_id" uuid,
	"locator_json" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"duration" integer DEFAULT 0 NOT NULL,
	"device_id" uuid,
	"client_id" text,
	"idempotency_key" text
);
--> statement-breakpoint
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
	CONSTRAINT "reading_occurrence_status_check" CHECK ("reading_occurrences"."status" IN ('reading', 'paused', 'completed', 'abandoned'))
);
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
	CONSTRAINT "reading_position_mapping_quality_check" CHECK ("reading_positions"."mapping_quality" IN ('exact', 'mapped', 'approximate', 'independent'))
);
--> statement-breakpoint
CREATE TABLE "reading_progress" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"representation_id" uuid NOT NULL,
	"work_type" text NOT NULL,
	"work_id" text NOT NULL,
	"locator_json" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"client_updated_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"completion_source" text,
	"version" integer DEFAULT 1 NOT NULL,
	"last_device_id" uuid,
	"last_client_id" text,
	"last_idempotency_key" text
);
--> statement-breakpoint
CREATE TABLE "reading_progress_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"representation_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"previous_locator_json" jsonb,
	"locator_json" jsonb NOT NULL,
	"client_updated_at" timestamp with time zone,
	"device_id" uuid,
	"client_id" text,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reading_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"representation_id" uuid NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"active_duration" integer DEFAULT 0 NOT NULL,
	"starting_locator_json" jsonb,
	"ending_locator_json" jsonb,
	"device_id" uuid,
	"client_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"qualified_at" timestamp with time zone,
	"last_heartbeat_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_heartbeat_idempotency_key" text
);
--> statement-breakpoint
CREATE TABLE "representation_files" (
	"representation_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"role" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"linked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "representation_sync_identifiers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"representation_id" uuid NOT NULL,
	"scheme" text NOT NULL,
	"identifier" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "representations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"manifestation_id" uuid,
	"format" text NOT NULL,
	"domain_module" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"unavailable_at" timestamp with time zone,
	"removed_at" timestamp with time zone,
	"replaced_by_representation_id" uuid,
	"historical_snapshot_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "representations_status_check" CHECK ("representations"."status" IN ('active', 'superseded', 'removed'))
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_id" uuid NOT NULL,
	"permission_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_name_unique" UNIQUE("name")
);
--> statement-breakpoint
CREATE TABLE "search_documents" (
	"indexed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"title" text NOT NULL,
	"body" text,
	"tsv" text
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"user_agent" text,
	"ip_address" text,
	"device_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "shelf_excluded_items" (
	"shelf_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"excluded_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shelf_grants" (
	"shelf_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"can_edit" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shelf_items" (
	"shelf_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "shelf_orders" (
	"shelf_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shelf_orders_shelf_id_order_id_pk" PRIMARY KEY("shelf_id","order_id")
);
--> statement-breakpoint
CREATE TABLE "shelf_relationships" (
	"parent_shelf_id" uuid NOT NULL,
	"child_shelf_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shelf_relationships_pkey" PRIMARY KEY("parent_shelf_id","child_shelf_id"),
	CONSTRAINT "shelf_relationships_not_self_check" CHECK ("shelf_relationships"."parent_shelf_id" <> "shelf_relationships"."child_shelf_id")
);
--> statement-breakpoint
CREATE TABLE "shelves" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"kind" "shelf_kind" DEFAULT 'basic' NOT NULL,
	"scope" text DEFAULT 'global' NOT NULL,
	"icon" text DEFAULT 'books' NOT NULL,
	"artwork_mode" text DEFAULT 'icon' NOT NULL,
	"artwork_file_id" uuid,
	"artwork_subject_type" text,
	"artwork_subject_id" text,
	"visibility" "shelf_visibility" DEFAULT 'private' NOT NULL,
	"club_id" uuid,
	"rules" jsonb,
	"membership_expression" jsonb,
	"sort_levels" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shelves_artwork_contract_check" CHECK ((
        ("shelves"."artwork_mode" IN ('icon','automatic') AND "shelves"."artwork_file_id" IS NULL AND "shelves"."artwork_subject_type" IS NULL AND "shelves"."artwork_subject_id" IS NULL)
        OR ("shelves"."artwork_mode" = 'upload' AND "shelves"."artwork_subject_type" IS NULL AND "shelves"."artwork_subject_id" IS NULL)
        OR ("shelves"."artwork_mode" = 'media' AND "shelves"."artwork_file_id" IS NULL AND "shelves"."artwork_subject_type" IS NOT NULL AND "shelves"."artwork_subject_id" IS NOT NULL)
      )),
	CONSTRAINT "shelves_artwork_mode_check" CHECK ("shelves"."artwork_mode" IN ('icon','upload','media','automatic'))
);
--> statement-breakpoint
CREATE TABLE "storage_locations" (
	"processing_enabled" boolean DEFAULT true NOT NULL,
	"external_manager" text,
	"revision" integer DEFAULT 0 NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" "storage_kind" DEFAULT 'managed' NOT NULL,
	"root_path" text NOT NULL,
	"watch_enabled" boolean DEFAULT false NOT NULL,
	"hash_enabled" boolean DEFAULT true NOT NULL,
	"operations" jsonb DEFAULT '{"write":true,"move":true,"delete":true,"hardlink":false}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "storage_managed_hash_required" CHECK ("storage_locations"."kind" <> 'managed' OR "storage_locations"."hash_enabled")
);
--> statement-breakpoint
CREATE TABLE "system_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "task_schedule_occurrences" (
	"schedule_id" uuid NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"run_id" uuid,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_schedule_occurrences_schedule_id_scheduled_at_pk" PRIMARY KEY("schedule_id","scheduled_at")
);
--> statement-breakpoint
CREATE TABLE "task_schedules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"task" text NOT NULL,
	"definition_version" integer NOT NULL,
	"trigger_kind" text NOT NULL,
	"cron" text,
	"interval_minutes" integer,
	"timezone" text NOT NULL,
	"enabled" boolean NOT NULL,
	"missed" text NOT NULL,
	"payload" jsonb NOT NULL,
	"configuration" jsonb NOT NULL,
	"actor_user_id" uuid,
	"revision" integer DEFAULT 0 NOT NULL,
	"next_run" timestamp with time zone NOT NULL,
	"last_run" timestamp with time zone,
	"reason" text,
	"preset_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_schedules_preset_key_unique" UNIQUE("preset_key")
);
--> statement-breakpoint
CREATE TABLE "task_workers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"heartbeat_at" timestamp with time zone NOT NULL,
	"handlers" jsonb NOT NULL,
	"draining" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "track_artists" (
	"id" uuid PRIMARY KEY NOT NULL,
	"track_id" uuid NOT NULL,
	"artist_id" varchar(6) NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	"sort_order" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ttrpg_publication_contexts" (
	"user_id" uuid NOT NULL,
	"book_id" varchar(6) NOT NULL,
	"library_id" uuid NOT NULL,
	"resource_type" text DEFAULT 'publication' NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ttrpg_publication_contexts_user_id_book_id_library_id_pk" PRIMARY KEY("user_id","book_id","library_id"),
	CONSTRAINT "ttrpg_publication_contexts_resource_type_check" CHECK ("ttrpg_publication_contexts"."resource_type" IN ('core-rulebook','adventure','supplement','setting','bestiary','map','handout','publication')),
	CONSTRAINT "ttrpg_publication_contexts_metadata_check" CHECK (jsonb_typeof("ttrpg_publication_contexts"."metadata")='object')
);
--> statement-breakpoint
CREATE TABLE "tv_credits" (
	"id" uuid PRIMARY KEY NOT NULL,
	"show_id" varchar(6) NOT NULL,
	"person_id" varchar(6) NOT NULL,
	"role" text NOT NULL,
	"character" text,
	"sort_order" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tv_episodes" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"show_id" varchar(6) NOT NULL,
	"season_id" uuid NOT NULL,
	"episode_number" integer NOT NULL,
	"sort_order" bigint DEFAULT 0 NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"air_date" text,
	"runtime_seconds" integer,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tv_episodes_id_format" CHECK ("tv_episodes"."id" ~ '^[a-z0-9]{6}$')
);
--> statement-breakpoint
CREATE TABLE "tv_genres" (
	"id" uuid PRIMARY KEY NOT NULL,
	"show_id" varchar(6) NOT NULL,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tv_people" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"name" text NOT NULL,
	"sort_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tv_people_slug_unique" UNIQUE("slug"),
	CONSTRAINT "tv_people_id_format" CHECK ("tv_people"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "tv_people_slug_status_check" CHECK ("tv_people"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "tv_seasons" (
	"id" uuid PRIMARY KEY NOT NULL,
	"show_id" varchar(6) NOT NULL,
	"season_number" integer NOT NULL,
	"title" text,
	"description" text,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tv_shows" (
	"id" varchar(6) PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"slug_status" text NOT NULL,
	"title" text NOT NULL,
	"subtitle" text,
	"description" text,
	"premiere_date" text,
	"studio" text,
	"content_rating" text,
	"cover_file_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tv_shows_slug_unique" UNIQUE("slug"),
	CONSTRAINT "tv_shows_id_format" CHECK ("tv_shows"."id" ~ '^[a-z0-9]{6}$'),
	CONSTRAINT "tv_shows_slug_status_check" CHECK ("tv_shows"."slug_status" IN ('pending', 'canonical'))
);
--> statement-breakpoint
CREATE TABLE "user_achievements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"achievement_definition_id" uuid NOT NULL,
	"earned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source_type" text NOT NULL,
	"source_id" text NOT NULL,
	"source_label" text,
	"reason_type" text,
	"reason_id" text,
	"reason_label" text,
	"snapshot" jsonb,
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_annotations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"representation_id" uuid,
	"locator_json" jsonb NOT NULL,
	"highlight_text" text,
	"note" text,
	"color" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_bookmarks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"representation_id" uuid,
	"label" text,
	"locator_json" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_external_post_credentials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"provider_key" text NOT NULL,
	"token_encrypted" text NOT NULL,
	"status" text DEFAULT 'authorized' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_favorites" (
	"user_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_follows" (
	"follower_user_id" uuid NOT NULL,
	"followed_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_follows_follower_user_id_followed_user_id_pk" PRIMARY KEY("follower_user_id","followed_user_id")
);
--> statement-breakpoint
CREATE TABLE "user_history" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_notification_preferences" (
	"user_id" uuid NOT NULL,
	"type_key" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"email_enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_notification_preferences_user_id_type_key_pk" PRIMARY KEY("user_id","type_key")
);
--> statement-breakpoint
CREATE TABLE "user_oidc_identities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"provider_key" text DEFAULT 'default' NOT NULL,
	"issuer" text NOT NULL,
	"subject" text NOT NULL,
	"email" text,
	"display_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_login_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "user_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"progress_sync_enabled" boolean DEFAULT true NOT NULL,
	"notifications_paused" boolean DEFAULT false NOT NULL,
	"library_view" text DEFAULT 'grid',
	"library_sort" text DEFAULT 'title',
	"privacy_activity" text DEFAULT 'private',
	"settings_json" jsonb DEFAULT '{}'::jsonb
);
--> statement-breakpoint
CREATE TABLE "user_presence_state" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"availability_mode" text DEFAULT 'auto' NOT NULL,
	"custom_status_text" text,
	"custom_status_emoji" text,
	"custom_status_expires_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_profile_artifacts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"artifact_type" text NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"size" text DEFAULT 'medium' NOT NULL,
	"is_visible" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_profile_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"label" text NOT NULL,
	"url" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"pronouns" text,
	"banner_file_id" uuid,
	"accent" text,
	"card_style" text,
	"hero_treatment" text,
	"surface_treatment" text,
	"custom_css" text,
	"cosmetics" jsonb DEFAULT '{"usernameStyle":"default","usernameColor":null,"usernameAccentColor":null}'::jsonb NOT NULL,
	"guestbook_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_progress" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"locator_json" jsonb NOT NULL,
	"representation_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_ratings" (
	"user_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"rating" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_reader_preferences" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"typography" jsonb,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_release_tracks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_release_tracks_subject_type_check" CHECK ("user_release_tracks"."subject_type" IN ('person', 'book_series', 'audiobook_series'))
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_stat_facts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"media_type" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"value" double precision DEFAULT 0 NOT NULL,
	"unit" text DEFAULT 'count' NOT NULL,
	"rating_scale" integer,
	"snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"visibility" text DEFAULT 'private' NOT NULL,
	"source" text NOT NULL,
	"source_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user_work_reader_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"work_type" text NOT NULL,
	"work_id" text NOT NULL,
	"preferences" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_work_reader_prefs_unique" UNIQUE("user_id","work_type","work_id")
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"username" text NOT NULL,
	"display_name" text NOT NULL,
	"password_hash" text,
	"locale" text DEFAULT 'en' NOT NULL,
	"theme" text DEFAULT 'system' NOT NULL,
	"bio" text,
	"avatar_file_id" uuid,
	"profile_visibility" text DEFAULT 'public' NOT NULL,
	"profile_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"username_changed_at" timestamp with time zone,
	"disabled_at" timestamp with time zone,
	"disabled_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_username_unique" UNIQUE("username")
);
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
	CONSTRAINT "work_reading_record_status_check" CHECK ("work_reading_records"."status" IN ('to_read', 'reading', 'paused', 'finished', 'abandoned'))
);
--> statement-breakpoint
ALTER TABLE "achievement_definitions" ADD CONSTRAINT "achievement_definitions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_events" ADD CONSTRAINT "activity_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "album_artists" ADD CONSTRAINT "album_artists_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "public"."albums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "album_artists" ADD CONSTRAINT "album_artists_artist_id_music_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."music_artists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "album_genres" ADD CONSTRAINT "album_genres_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "public"."albums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "albums" ADD CONSTRAINT "albums_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_authors" ADD CONSTRAINT "audiobook_authors_audiobook_id_audiobooks_id_fk" FOREIGN KEY ("audiobook_id") REFERENCES "public"."audiobooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_authors" ADD CONSTRAINT "audiobook_authors_people_id_people_id_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_genres" ADD CONSTRAINT "audiobook_genres_audiobook_id_audiobooks_id_fk" FOREIGN KEY ("audiobook_id") REFERENCES "public"."audiobooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_narrators" ADD CONSTRAINT "audiobook_narrators_audiobook_id_audiobooks_id_fk" FOREIGN KEY ("audiobook_id") REFERENCES "public"."audiobooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_narrators" ADD CONSTRAINT "audiobook_narrators_people_id_people_id_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_series_members" ADD CONSTRAINT "audiobook_series_members_series_id_audiobook_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."audiobook_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobook_series_members" ADD CONSTRAINT "audiobook_series_members_audiobook_id_audiobooks_id_fk" FOREIGN KEY ("audiobook_id") REFERENCES "public"."audiobooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audiobooks" ADD CONSTRAINT "audiobooks_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bingo_boards" ADD CONSTRAINT "bingo_boards_challenge_id_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."challenges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bingo_squares" ADD CONSTRAINT "bingo_squares_board_id_bingo_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."bingo_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bingo_squares" ADD CONSTRAINT "bingo_squares_objective_id_challenge_objectives_id_fk" FOREIGN KEY ("objective_id") REFERENCES "public"."challenge_objectives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_authors" ADD CONSTRAINT "book_authors_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_authors" ADD CONSTRAINT "book_authors_people_id_people_id_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_contributors" ADD CONSTRAINT "book_contributors_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_genres" ADD CONSTRAINT "book_genres_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_rating_dimensions" ADD CONSTRAINT "book_rating_dimensions_genre_definition_id_book_rating_genre_definitions_id_fk" FOREIGN KEY ("genre_definition_id") REFERENCES "public"."book_rating_genre_definitions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_rating_genre_definitions" ADD CONSTRAINT "book_rating_genre_definitions_genre_term_id_metadata_vocabulary_terms_id_fk" FOREIGN KEY ("genre_term_id") REFERENCES "public"."metadata_vocabulary_terms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_reviews" ADD CONSTRAINT "book_reviews_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_reviews" ADD CONSTRAINT "book_reviews_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_members" ADD CONSTRAINT "book_series_members_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_series_members" ADD CONSTRAINT "book_series_members_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "book_tags" ADD CONSTRAINT "book_tags_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "books" ADD CONSTRAINT "books_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_resources" ADD CONSTRAINT "campaign_resources_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign_resources" ADD CONSTRAINT "campaign_resources_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_invites" ADD CONSTRAINT "challenge_invites_challenge_id_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."challenges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_invites" ADD CONSTRAINT "challenge_invites_inviter_user_id_users_id_fk" FOREIGN KEY ("inviter_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_invites" ADD CONSTRAINT "challenge_invites_invitee_user_id_users_id_fk" FOREIGN KEY ("invitee_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_objectives" ADD CONSTRAINT "challenge_objectives_challenge_id_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."challenges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_participants" ADD CONSTRAINT "challenge_participants_challenge_id_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."challenges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenge_participants" ADD CONSTRAINT "challenge_participants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenges" ADD CONSTRAINT "challenges_creator_user_id_users_id_fk" FOREIGN KEY ("creator_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "challenges" ADD CONSTRAINT "challenges_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_content_mentions" ADD CONSTRAINT "club_content_mentions_topic_id_club_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."club_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_content_mentions" ADD CONSTRAINT "club_content_mentions_post_id_club_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."club_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_content_mentions" ADD CONSTRAINT "club_content_mentions_mentioned_user_id_users_id_fk" FOREIGN KEY ("mentioned_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_invites" ADD CONSTRAINT "club_invites_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_invites" ADD CONSTRAINT "club_invites_inviter_user_id_users_id_fk" FOREIGN KEY ("inviter_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_invites" ADD CONSTRAINT "club_invites_invitee_user_id_users_id_fk" FOREIGN KEY ("invitee_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_members" ADD CONSTRAINT "club_members_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_members" ADD CONSTRAINT "club_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_occurrence_check_ins" ADD CONSTRAINT "club_occurrence_check_ins_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_occurrence_check_ins" ADD CONSTRAINT "club_occurrence_check_ins_occurrence_id_club_schedule_occurrences_id_fk" FOREIGN KEY ("occurrence_id") REFERENCES "public"."club_schedule_occurrences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_occurrence_check_ins" ADD CONSTRAINT "club_occurrence_check_ins_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_orders" ADD CONSTRAINT "club_orders_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_orders" ADD CONSTRAINT "club_orders_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_orders" ADD CONSTRAINT "club_orders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_poll_options" ADD CONSTRAINT "club_poll_options_poll_id_club_polls_id_fk" FOREIGN KEY ("poll_id") REFERENCES "public"."club_polls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_poll_votes" ADD CONSTRAINT "club_poll_votes_poll_id_club_polls_id_fk" FOREIGN KEY ("poll_id") REFERENCES "public"."club_polls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_poll_votes" ADD CONSTRAINT "club_poll_votes_option_id_club_poll_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."club_poll_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_poll_votes" ADD CONSTRAINT "club_poll_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_polls" ADD CONSTRAINT "club_polls_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_polls" ADD CONSTRAINT "club_polls_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_post_reactions" ADD CONSTRAINT "club_post_reactions_post_id_club_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "public"."club_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_post_reactions" ADD CONSTRAINT "club_post_reactions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_posts" ADD CONSTRAINT "club_posts_topic_id_club_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."club_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_posts" ADD CONSTRAINT "club_posts_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_posts" ADD CONSTRAINT "club_posts_deleted_by_user_id_users_id_fk" FOREIGN KEY ("deleted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_quotes" ADD CONSTRAINT "club_quotes_club_read_id_club_reads_id_fk" FOREIGN KEY ("club_read_id") REFERENCES "public"."club_reads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_quotes" ADD CONSTRAINT "club_quotes_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_quotes" ADD CONSTRAINT "club_quotes_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_quotes" ADD CONSTRAINT "club_quotes_source_annotation_id_user_annotations_id_fk" FOREIGN KEY ("source_annotation_id") REFERENCES "public"."user_annotations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_reads" ADD CONSTRAINT "club_reads_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_reads" ADD CONSTRAINT "club_reads_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_reads" ADD CONSTRAINT "club_reads_selection_round_id_club_selection_rounds_id_fk" FOREIGN KEY ("selection_round_id") REFERENCES "public"."club_selection_rounds"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_reads" ADD CONSTRAINT "club_reads_legacy_club_work_id_club_works_id_fk" FOREIGN KEY ("legacy_club_work_id") REFERENCES "public"."club_works"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_schedule_occurrences" ADD CONSTRAINT "club_schedule_occurrences_schedule_id_club_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."club_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_schedule_occurrences" ADD CONSTRAINT "club_schedule_occurrences_media_order_entry_id_media_order_entries_id_fk" FOREIGN KEY ("media_order_entry_id") REFERENCES "public"."media_order_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_schedule_occurrences" ADD CONSTRAINT "club_schedule_occurrences_club_read_id_club_reads_id_fk" FOREIGN KEY ("club_read_id") REFERENCES "public"."club_reads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_schedule_occurrences" ADD CONSTRAINT "club_schedule_occurrences_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_schedules" ADD CONSTRAINT "club_schedules_media_order_id_media_orders_id_fk" FOREIGN KEY ("media_order_id") REFERENCES "public"."media_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_schedules" ADD CONSTRAINT "club_schedules_club_read_id_club_reads_id_fk" FOREIGN KEY ("club_read_id") REFERENCES "public"."club_reads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_schedules" ADD CONSTRAINT "club_schedules_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_schedules" ADD CONSTRAINT "club_schedules_club_work_id_club_works_id_fk" FOREIGN KEY ("club_work_id") REFERENCES "public"."club_works"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_schedules" ADD CONSTRAINT "club_schedules_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_selection_ballots" ADD CONSTRAINT "club_selection_ballots_round_id_club_selection_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."club_selection_rounds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_selection_ballots" ADD CONSTRAINT "club_selection_ballots_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_selection_candidates" ADD CONSTRAINT "club_selection_candidates_round_id_club_selection_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."club_selection_rounds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_selection_nominations" ADD CONSTRAINT "club_selection_nominations_round_id_club_selection_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."club_selection_rounds"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_selection_nominations" ADD CONSTRAINT "club_selection_nominations_candidate_id_club_selection_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."club_selection_candidates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_selection_nominations" ADD CONSTRAINT "club_selection_nominations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_selection_rounds" ADD CONSTRAINT "club_selection_rounds_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_selection_rounds" ADD CONSTRAINT "club_selection_rounds_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_shelves" ADD CONSTRAINT "club_shelves_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_shelves" ADD CONSTRAINT "club_shelves_shelf_id_shelves_id_fk" FOREIGN KEY ("shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_shelves" ADD CONSTRAINT "club_shelves_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_topic_read_state" ADD CONSTRAINT "club_topic_read_state_topic_id_club_topics_id_fk" FOREIGN KEY ("topic_id") REFERENCES "public"."club_topics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_topic_read_state" ADD CONSTRAINT "club_topic_read_state_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_topics" ADD CONSTRAINT "club_topics_shared_quote_id_club_quotes_id_fk" FOREIGN KEY ("shared_quote_id") REFERENCES "public"."club_quotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_topics" ADD CONSTRAINT "club_topics_club_read_id_club_reads_id_fk" FOREIGN KEY ("club_read_id") REFERENCES "public"."club_reads"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_topics" ADD CONSTRAINT "club_topics_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_topics" ADD CONSTRAINT "club_topics_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_topics" ADD CONSTRAINT "club_topics_schedule_occurrence_id_club_schedule_occurrences_id_fk" FOREIGN KEY ("schedule_occurrence_id") REFERENCES "public"."club_schedule_occurrences"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_works" ADD CONSTRAINT "club_works_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "club_works" ADD CONSTRAINT "club_works_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clubs" ADD CONSTRAINT "clubs_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clubs" ADD CONSTRAINT "clubs_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_work_manifestations" ADD CONSTRAINT "creative_work_manifestations_expression_id_creative_work_expressions_id_fk" FOREIGN KEY ("expression_id") REFERENCES "public"."creative_work_expressions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_work_manifestations" ADD CONSTRAINT "creative_work_manifestations_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_field_id_metadata_custom_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."metadata_custom_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "custom_field_values" ADD CONSTRAINT "custom_field_values_set_by_user_id_users_id_fk" FOREIGN KEY ("set_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "database_backups" ADD CONSTRAINT "database_backups_run_id_job_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."job_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "database_backups" ADD CONSTRAINT "database_backups_storage_id_storage_locations_id_fk" FOREIGN KEY ("storage_id") REFERENCES "public"."storage_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "database_backups" ADD CONSTRAINT "database_backups_verification_run_id_job_runs_id_fk" FOREIGN KEY ("verification_run_id") REFERENCES "public"."job_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "downloads" ADD CONSTRAINT "downloads_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "downloads" ADD CONSTRAINT "downloads_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "downloads" ADD CONSTRAINT "downloads_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "field_overrides" ADD CONSTRAINT "field_overrides_set_by_user_id_users_id_fk" FOREIGN KEY ("set_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_technical_metadata" ADD CONSTRAINT "file_technical_metadata_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_storage_location_id_storage_locations_id_fk" FOREIGN KEY ("storage_location_id") REFERENCES "public"."storage_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "font_contributions" ADD CONSTRAINT "font_contributions_face_id_font_faces_id_fk" FOREIGN KEY ("face_id") REFERENCES "public"."font_faces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "font_contributions" ADD CONSTRAINT "font_contributions_contributor_user_id_users_id_fk" FOREIGN KEY ("contributor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "font_faces" ADD CONSTRAINT "font_faces_family_id_font_families_id_fk" FOREIGN KEY ("family_id") REFERENCES "public"."font_families"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "font_faces" ADD CONSTRAINT "font_faces_font_file_id_font_files_id_fk" FOREIGN KEY ("font_file_id") REFERENCES "public"."font_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "font_files" ADD CONSTRAINT "font_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goodreads_import_staging" ADD CONSTRAINT "goodreads_import_staging_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_activity" ADD CONSTRAINT "import_activity_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "import_activity" ADD CONSTRAINT "import_activity_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_execution_attempts" ADD CONSTRAINT "job_execution_attempts_run_id_job_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."job_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_parent_run_id_job_runs_id_fk" FOREIGN KEY ("parent_run_id") REFERENCES "public"."job_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_occurrence_id_reading_occurrences_id_fk" FOREIGN KEY ("occurrence_id") REFERENCES "public"."reading_occurrences"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "libraries" ADD CONSTRAINT "libraries_storage_location_id_storage_locations_id_fk" FOREIGN KEY ("storage_location_id") REFERENCES "public"."storage_locations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_memberships" ADD CONSTRAINT "library_memberships_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_storage_locations" ADD CONSTRAINT "library_storage_locations_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_storage_locations" ADD CONSTRAINT "library_storage_locations_storage_location_id_storage_locations_id_fk" FOREIGN KEY ("storage_location_id") REFERENCES "public"."storage_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_watch_roots" ADD CONSTRAINT "library_watch_roots_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_watch_roots" ADD CONSTRAINT "library_watch_roots_storage_location_id_storage_locations_id_fk" FOREIGN KEY ("storage_location_id") REFERENCES "public"."storage_locations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "library_watch_roots" ADD CONSTRAINT "library_watch_roots_target_library_id_libraries_id_fk" FOREIGN KEY ("target_library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_tv_channels" ADD CONSTRAINT "live_tv_channels_playlist_id_live_tv_playlists_id_fk" FOREIGN KEY ("playlist_id") REFERENCES "public"."live_tv_playlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_tv_programs" ADD CONSTRAINT "live_tv_programs_channel_id_live_tv_channels_id_fk" FOREIGN KEY ("channel_id") REFERENCES "public"."live_tv_channels"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_directories" ADD CONSTRAINT "maintenance_directories_run_id_maintenance_reports_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."maintenance_reports"("run_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_directories" ADD CONSTRAINT "maintenance_directories_storage_id_storage_locations_id_fk" FOREIGN KEY ("storage_id") REFERENCES "public"."storage_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_findings" ADD CONSTRAINT "maintenance_findings_run_id_maintenance_reports_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."maintenance_reports"("run_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_reports" ADD CONSTRAINT "maintenance_reports_run_id_job_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."job_runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_scan_entries" ADD CONSTRAINT "maintenance_scan_entries_run_id_maintenance_reports_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."maintenance_reports"("run_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_scan_entries" ADD CONSTRAINT "maintenance_scan_entries_storage_id_storage_locations_id_fk" FOREIGN KEY ("storage_id") REFERENCES "public"."storage_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_entries" ADD CONSTRAINT "media_order_entries_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_grants" ADD CONSTRAINT "media_order_grants_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_grants" ADD CONSTRAINT "media_order_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_revision_entries" ADD CONSTRAINT "media_order_revision_entries_revision_id_media_order_revisions_id_fk" FOREIGN KEY ("revision_id") REFERENCES "public"."media_order_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_revision_entries" ADD CONSTRAINT "media_order_revision_entries_order_entry_id_media_order_entries_id_fk" FOREIGN KEY ("order_entry_id") REFERENCES "public"."media_order_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_revisions" ADD CONSTRAINT "media_order_revisions_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_order_revisions" ADD CONSTRAINT "media_order_revisions_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media_orders" ADD CONSTRAINT "media_orders_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_custom_field_options" ADD CONSTRAINT "metadata_custom_field_options_field_id_metadata_custom_fields_id_fk" FOREIGN KEY ("field_id") REFERENCES "public"."metadata_custom_fields"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_dataset_activation_work" ADD CONSTRAINT "metadata_dataset_activation_work_version_id_metadata_dataset_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."metadata_dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_dataset_activation_work" ADD CONSTRAINT "metadata_dataset_activation_work_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_dataset_keys" ADD CONSTRAINT "metadata_dataset_keys_version_id_entity_id_fkey" FOREIGN KEY ("version_id","entity_id") REFERENCES "public"."metadata_dataset_records"("version_id","entity_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_dataset_records" ADD CONSTRAINT "metadata_dataset_records_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "public"."metadata_dataset_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_dataset_versions" ADD CONSTRAINT "metadata_dataset_versions_dataset_id_fkey" FOREIGN KEY ("dataset_id") REFERENCES "public"."metadata_datasets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_datasets" ADD CONSTRAINT "metadata_datasets_active_version_fk" FOREIGN KEY ("active_version") REFERENCES "public"."metadata_dataset_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_enrichment_control" ADD CONSTRAINT "metadata_enrichment_control_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."job_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_enrichment_subjects" ADD CONSTRAINT "metadata_enrichment_subjects_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_enrichment_subjects" ADD CONSTRAINT "metadata_enrichment_subjects_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "public"."job_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_field_provenance" ADD CONSTRAINT "metadata_field_provenance_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_formatting_suggestions" ADD CONSTRAINT "metadata_formatting_suggestions_suggested_term_id_metadata_vocabulary_terms_id_fk" FOREIGN KEY ("suggested_term_id") REFERENCES "public"."metadata_vocabulary_terms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_provider_requests" ADD CONSTRAINT "metadata_provider_requests_upstream_id_metadata_provider_control_upstream_id_fk" FOREIGN KEY ("upstream_id") REFERENCES "public"."metadata_provider_control"("upstream_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_vocabulary_aliases" ADD CONSTRAINT "metadata_vocabulary_aliases_term_id_metadata_vocabulary_terms_id_fk" FOREIGN KEY ("term_id") REFERENCES "public"."metadata_vocabulary_terms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata_vocabulary_terms" ADD CONSTRAINT "metadata_vocabulary_terms_parent_id_metadata_vocabulary_terms_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."metadata_vocabulary_terms"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movie_collection_items" ADD CONSTRAINT "movie_collection_items_collection_id_movie_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."movie_collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movie_collection_items" ADD CONSTRAINT "movie_collection_items_movie_id_movies_id_fk" FOREIGN KEY ("movie_id") REFERENCES "public"."movies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movie_collections" ADD CONSTRAINT "movie_collections_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movie_credits" ADD CONSTRAINT "movie_credits_movie_id_movies_id_fk" FOREIGN KEY ("movie_id") REFERENCES "public"."movies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movie_credits" ADD CONSTRAINT "movie_credits_person_id_movie_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."movie_people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movie_genres" ADD CONSTRAINT "movie_genres_movie_id_movies_id_fk" FOREIGN KEY ("movie_id") REFERENCES "public"."movies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "movies" ADD CONSTRAINT "movies_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_artists" ADD CONSTRAINT "music_artists_people_id_people_id_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_playlist_tracks" ADD CONSTRAINT "music_playlist_tracks_playlist_id_music_playlists_id_fk" FOREIGN KEY ("playlist_id") REFERENCES "public"."music_playlists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_playlist_tracks" ADD CONSTRAINT "music_playlist_tracks_track_id_music_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."music_tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_playlists" ADD CONSTRAINT "music_playlists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_tracks" ADD CONSTRAINT "music_tracks_album_id_albums_id_fk" FOREIGN KEY ("album_id") REFERENCES "public"."albums"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "music_tracks" ADD CONSTRAINT "music_tracks_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_recipient_user_id_users_id_fk" FOREIGN KEY ("recipient_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_type_notification_types_key_fk" FOREIGN KEY ("type") REFERENCES "public"."notification_types"("key") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oidc_auth_states" ADD CONSTRAINT "oidc_auth_states_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_photo_file_id_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_credits" ADD CONSTRAINT "person_credits_people_id_people_id_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_links" ADD CONSTRAINT "person_links_people_id_people_id_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_provider_identifiers" ADD CONSTRAINT "person_provider_identifiers_people_id_people_id_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_relationships" ADD CONSTRAINT "person_relationships_people_id_people_id_fk" FOREIGN KEY ("people_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "person_relationships" ADD CONSTRAINT "person_relationships_related_people_id_people_id_fk" FOREIGN KEY ("related_people_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "personal_tags" ADD CONSTRAINT "personal_tags_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_copies" ADD CONSTRAINT "physical_copies_holding_id_physical_holdings_id_fk" FOREIGN KEY ("holding_id") REFERENCES "public"."physical_holdings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_copies" ADD CONSTRAINT "physical_copies_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_copy_loans" ADD CONSTRAINT "physical_copy_loans_copy_id_physical_copies_id_fk" FOREIGN KEY ("copy_id") REFERENCES "public"."physical_copies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_copy_loans" ADD CONSTRAINT "physical_copy_loans_borrower_user_id_users_id_fk" FOREIGN KEY ("borrower_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_holdings" ADD CONSTRAINT "physical_holdings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_holdings" ADD CONSTRAINT "physical_holdings_work_id_books_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "physical_holdings" ADD CONSTRAINT "physical_holdings_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_episodes" ADD CONSTRAINT "podcast_episodes_show_id_podcast_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."podcast_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_episodes" ADD CONSTRAINT "podcast_episodes_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_episodes" ADD CONSTRAINT "podcast_episodes_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_feeds" ADD CONSTRAINT "podcast_feeds_show_id_podcast_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."podcast_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_shows" ADD CONSTRAINT "podcast_shows_local_owner_id_users_id_fk" FOREIGN KEY ("local_owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_shows" ADD CONSTRAINT "podcast_shows_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_subscriptions" ADD CONSTRAINT "podcast_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "podcast_subscriptions" ADD CONSTRAINT "podcast_subscriptions_show_id_podcast_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."podcast_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presence_sessions" ADD CONSTRAINT "presence_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presence_sessions" ADD CONSTRAINT "presence_sessions_expression_id_creative_work_expressions_id_fk" FOREIGN KEY ("expression_id") REFERENCES "public"."creative_work_expressions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presence_sessions" ADD CONSTRAINT "presence_sessions_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "presence_sessions" ADD CONSTRAINT "presence_sessions_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_guestbook_entries" ADD CONSTRAINT "profile_guestbook_entries_profile_user_id_users_id_fk" FOREIGN KEY ("profile_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_guestbook_entries" ADD CONSTRAINT "profile_guestbook_entries_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_obsessions" ADD CONSTRAINT "profile_obsessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quest_edges" ADD CONSTRAINT "quest_edges_graph_id_quest_graphs_id_fk" FOREIGN KEY ("graph_id") REFERENCES "public"."quest_graphs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quest_edges" ADD CONSTRAINT "quest_edges_from_node_id_quest_nodes_id_fk" FOREIGN KEY ("from_node_id") REFERENCES "public"."quest_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quest_edges" ADD CONSTRAINT "quest_edges_to_node_id_quest_nodes_id_fk" FOREIGN KEY ("to_node_id") REFERENCES "public"."quest_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quest_graphs" ADD CONSTRAINT "quest_graphs_challenge_id_challenges_id_fk" FOREIGN KEY ("challenge_id") REFERENCES "public"."challenges"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quest_nodes" ADD CONSTRAINT "quest_nodes_graph_id_quest_graphs_id_fk" FOREIGN KEY ("graph_id") REFERENCES "public"."quest_graphs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quest_nodes" ADD CONSTRAINT "quest_nodes_objective_id_challenge_objectives_id_fk" FOREIGN KEY ("objective_id") REFERENCES "public"."challenge_objectives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_activity" ADD CONSTRAINT "reading_activity_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_activity" ADD CONSTRAINT "reading_activity_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_activity" ADD CONSTRAINT "reading_activity_session_id_reading_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."reading_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_activity" ADD CONSTRAINT "reading_activity_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_occurrences" ADD CONSTRAINT "reading_occurrences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_occurrences" ADD CONSTRAINT "reading_occurrences_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_occurrences" ADD CONSTRAINT "reading_occurrences_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_positions" ADD CONSTRAINT "reading_positions_occurrence_id_reading_occurrences_id_fk" FOREIGN KEY ("occurrence_id") REFERENCES "public"."reading_occurrences"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_positions" ADD CONSTRAINT "reading_positions_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_positions" ADD CONSTRAINT "reading_positions_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_progress" ADD CONSTRAINT "reading_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_progress" ADD CONSTRAINT "reading_progress_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_progress" ADD CONSTRAINT "reading_progress_last_device_id_devices_id_fk" FOREIGN KEY ("last_device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_progress_events" ADD CONSTRAINT "reading_progress_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_progress_events" ADD CONSTRAINT "reading_progress_events_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_progress_events" ADD CONSTRAINT "reading_progress_events_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD CONSTRAINT "reading_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD CONSTRAINT "reading_sessions_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reading_sessions" ADD CONSTRAINT "reading_sessions_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "representation_files" ADD CONSTRAINT "representation_files_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "representation_files" ADD CONSTRAINT "representation_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "representation_sync_identifiers" ADD CONSTRAINT "representation_sync_identifiers_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "representations" ADD CONSTRAINT "representations_manifestation_id_creative_work_manifestations_id_fk" FOREIGN KEY ("manifestation_id") REFERENCES "public"."creative_work_manifestations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."permissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_excluded_items" ADD CONSTRAINT "shelf_excluded_items_shelf_id_shelves_id_fk" FOREIGN KEY ("shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_grants" ADD CONSTRAINT "shelf_grants_shelf_id_shelves_id_fk" FOREIGN KEY ("shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_grants" ADD CONSTRAINT "shelf_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_items" ADD CONSTRAINT "shelf_items_shelf_id_shelves_id_fk" FOREIGN KEY ("shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_orders" ADD CONSTRAINT "shelf_orders_shelf_id_shelves_id_fk" FOREIGN KEY ("shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_orders" ADD CONSTRAINT "shelf_orders_order_id_media_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."media_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_orders" ADD CONSTRAINT "shelf_orders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_relationships" ADD CONSTRAINT "shelf_relationships_parent_shelf_id_shelves_id_fk" FOREIGN KEY ("parent_shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelf_relationships" ADD CONSTRAINT "shelf_relationships_child_shelf_id_shelves_id_fk" FOREIGN KEY ("child_shelf_id") REFERENCES "public"."shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelves" ADD CONSTRAINT "shelves_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelves" ADD CONSTRAINT "shelves_artwork_file_id_files_id_fk" FOREIGN KEY ("artwork_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shelves" ADD CONSTRAINT "shelves_club_id_clubs_id_fk" FOREIGN KEY ("club_id") REFERENCES "public"."clubs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_schedule_occurrences" ADD CONSTRAINT "task_schedule_occurrences_schedule_id_task_schedules_id_fk" FOREIGN KEY ("schedule_id") REFERENCES "public"."task_schedules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_schedule_occurrences" ADD CONSTRAINT "task_schedule_occurrences_run_id_job_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."job_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_schedules" ADD CONSTRAINT "task_schedules_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_artists" ADD CONSTRAINT "track_artists_track_id_music_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."music_tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_artists" ADD CONSTRAINT "track_artists_artist_id_music_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."music_artists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ttrpg_publication_contexts" ADD CONSTRAINT "ttrpg_publication_contexts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ttrpg_publication_contexts" ADD CONSTRAINT "ttrpg_publication_contexts_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ttrpg_publication_contexts" ADD CONSTRAINT "ttrpg_publication_contexts_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_credits" ADD CONSTRAINT "tv_credits_show_id_tv_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."tv_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_credits" ADD CONSTRAINT "tv_credits_person_id_tv_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."tv_people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD CONSTRAINT "tv_episodes_show_id_tv_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."tv_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD CONSTRAINT "tv_episodes_season_id_tv_seasons_id_fk" FOREIGN KEY ("season_id") REFERENCES "public"."tv_seasons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_episodes" ADD CONSTRAINT "tv_episodes_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_genres" ADD CONSTRAINT "tv_genres_show_id_tv_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."tv_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_seasons" ADD CONSTRAINT "tv_seasons_show_id_tv_shows_id_fk" FOREIGN KEY ("show_id") REFERENCES "public"."tv_shows"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_seasons" ADD CONSTRAINT "tv_seasons_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_shows" ADD CONSTRAINT "tv_shows_cover_file_id_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_achievements" ADD CONSTRAINT "user_achievements_achievement_definition_id_achievement_definitions_id_fk" FOREIGN KEY ("achievement_definition_id") REFERENCES "public"."achievement_definitions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_annotations" ADD CONSTRAINT "user_annotations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_annotations" ADD CONSTRAINT "user_annotations_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_bookmarks" ADD CONSTRAINT "user_bookmarks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_bookmarks" ADD CONSTRAINT "user_bookmarks_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_external_post_credentials" ADD CONSTRAINT "user_external_post_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_favorites" ADD CONSTRAINT "user_favorites_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_follows" ADD CONSTRAINT "user_follows_follower_user_id_users_id_fk" FOREIGN KEY ("follower_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_follows" ADD CONSTRAINT "user_follows_followed_user_id_users_id_fk" FOREIGN KEY ("followed_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_history" ADD CONSTRAINT "user_history_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_notification_preferences" ADD CONSTRAINT "user_notification_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_notification_preferences" ADD CONSTRAINT "user_notification_preferences_type_key_notification_types_key_fk" FOREIGN KEY ("type_key") REFERENCES "public"."notification_types"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_oidc_identities" ADD CONSTRAINT "user_oidc_identities_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_preferences" ADD CONSTRAINT "user_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_presence_state" ADD CONSTRAINT "user_presence_state_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profile_artifacts" ADD CONSTRAINT "user_profile_artifacts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profile_links" ADD CONSTRAINT "user_profile_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_banner_file_id_files_id_fk" FOREIGN KEY ("banner_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_progress" ADD CONSTRAINT "user_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_progress" ADD CONSTRAINT "user_progress_representation_id_representations_id_fk" FOREIGN KEY ("representation_id") REFERENCES "public"."representations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_ratings" ADD CONSTRAINT "user_ratings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_reader_preferences" ADD CONSTRAINT "user_reader_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_release_tracks" ADD CONSTRAINT "user_release_tracks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_stat_facts" ADD CONSTRAINT "user_stat_facts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_work_reader_preferences" ADD CONSTRAINT "user_work_reader_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_avatar_file_id_files_id_fk" FOREIGN KEY ("avatar_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_disabled_by_user_id_users_id_fk" FOREIGN KEY ("disabled_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_reading_records" ADD CONSTRAINT "work_reading_records_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_reading_records" ADD CONSTRAINT "work_reading_records_current_occurrence_id_reading_occurrences_id_fk" FOREIGN KEY ("current_occurrence_id") REFERENCES "public"."reading_occurrences"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "achievement_definition_source_key_unique" ON "achievement_definitions" USING btree ("source_type","source_id","key");--> statement-breakpoint
CREATE INDEX "achievement_definition_source_idx" ON "achievement_definitions" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "achievement_definition_state_idx" ON "achievement_definitions" USING btree ("state");--> statement-breakpoint
CREATE UNIQUE INDEX "album_artist_unique" ON "album_artists" USING btree ("album_id","artist_id","role");--> statement-breakpoint
CREATE INDEX "album_artists_album_idx" ON "album_artists" USING btree ("album_id");--> statement-breakpoint
CREATE INDEX "album_artists_artist_idx" ON "album_artists" USING btree ("artist_id");--> statement-breakpoint
CREATE UNIQUE INDEX "album_genre_unique" ON "album_genres" USING btree ("album_id","name");--> statement-breakpoint
CREATE INDEX "album_genres_album_idx" ON "album_genres" USING btree ("album_id");--> statement-breakpoint
CREATE INDEX "audiobook_authors_audiobook_idx" ON "audiobook_authors" USING btree ("audiobook_id");--> statement-breakpoint
CREATE INDEX "audiobook_authors_people_idx" ON "audiobook_authors" USING btree ("people_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audiobook_genre_unique" ON "audiobook_genres" USING btree ("audiobook_id","name");--> statement-breakpoint
CREATE INDEX "audiobook_genres_audiobook_idx" ON "audiobook_genres" USING btree ("audiobook_id");--> statement-breakpoint
CREATE INDEX "audiobook_narrators_audiobook_idx" ON "audiobook_narrators" USING btree ("audiobook_id");--> statement-breakpoint
CREATE INDEX "audiobook_narrators_people_idx" ON "audiobook_narrators" USING btree ("people_id");--> statement-breakpoint
CREATE UNIQUE INDEX "audiobook_series_member_unique" ON "audiobook_series_members" USING btree ("series_id","audiobook_id");--> statement-breakpoint
CREATE INDEX "audiobook_series_members_audiobook_idx" ON "audiobook_series_members" USING btree ("audiobook_id");--> statement-breakpoint
CREATE INDEX "audit_events_page" ON "audit_events" USING btree ("created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_events_actor_page" ON "audit_events" USING btree ("actor_user_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "bingo_boards_challenge_idx" ON "bingo_boards" USING btree ("challenge_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bingo_squares_board_position_unique" ON "bingo_squares" USING btree ("board_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "bingo_squares_board_objective_unique" ON "bingo_squares" USING btree ("board_id","objective_id") WHERE "bingo_squares"."objective_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "bingo_squares_board_idx" ON "bingo_squares" USING btree ("board_id");--> statement-breakpoint
CREATE INDEX "book_authors_book_idx" ON "book_authors" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "book_authors_people_idx" ON "book_authors" USING btree ("people_id");--> statement-breakpoint
CREATE INDEX "book_authors_book_sort_idx" ON "book_authors" USING btree ("book_id","sort_order");--> statement-breakpoint
CREATE INDEX "book_contributors_book_idx" ON "book_contributors" USING btree ("book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "book_genre_unique" ON "book_genres" USING btree ("book_id","name");--> statement-breakpoint
CREATE INDEX "book_genres_book_idx" ON "book_genres" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "book_genres_lower_name_book_idx" ON "book_genres" USING btree (lower("name"),"book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "book_rating_core_dimension_key_unique" ON "book_rating_dimensions" USING btree ("key") WHERE "book_rating_dimensions"."scope" = 'core';--> statement-breakpoint
CREATE UNIQUE INDEX "book_rating_genre_dimension_key_unique" ON "book_rating_dimensions" USING btree ("genre_definition_id","key") WHERE "book_rating_dimensions"."scope" = 'genre';--> statement-breakpoint
CREATE INDEX "book_rating_dimensions_genre_def_idx" ON "book_rating_dimensions" USING btree ("genre_definition_id");--> statement-breakpoint
CREATE INDEX "book_rating_genre_definitions_term_idx" ON "book_rating_genre_definitions" USING btree ("genre_term_id");--> statement-breakpoint
CREATE UNIQUE INDEX "book_rating_genre_definitions_term_media_unique" ON "book_rating_genre_definitions" USING btree ("genre_term_id","media_type");--> statement-breakpoint
CREATE UNIQUE INDEX "book_reviews_user_book_unique" ON "book_reviews" USING btree ("user_id","book_id");--> statement-breakpoint
CREATE INDEX "book_reviews_book_idx" ON "book_reviews" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "book_reviews_user_idx" ON "book_reviews" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "book_series_member_unique" ON "book_series_members" USING btree ("series_id","book_id");--> statement-breakpoint
CREATE INDEX "book_series_members_book_idx" ON "book_series_members" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "book_series_members_series_pos_idx" ON "book_series_members" USING btree ("series_id","position","book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "book_tag_unique" ON "book_tags" USING btree ("book_id","name");--> statement-breakpoint
CREATE INDEX "book_tags_book_idx" ON "book_tags" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "books_lower_title_id_idx" ON "books" USING btree (lower("title"),"id");--> statement-breakpoint
CREATE INDEX "books_updated_id_idx" ON "books" USING btree ("updated_at","id");--> statement-breakpoint
CREATE INDEX "campaign_resources_order" ON "campaign_resources" USING btree ("club_id","sort_order");--> statement-breakpoint
CREATE INDEX "campaign_resources_book" ON "campaign_resources" USING btree ("book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "challenge_invites_challenge_invitee_unique" ON "challenge_invites" USING btree ("challenge_id","invitee_user_id");--> statement-breakpoint
CREATE INDEX "challenge_invites_invitee_idx" ON "challenge_invites" USING btree ("invitee_user_id");--> statement-breakpoint
CREATE INDEX "challenge_invites_challenge_idx" ON "challenge_invites" USING btree ("challenge_id");--> statement-breakpoint
CREATE INDEX "challenge_objectives_challenge_idx" ON "challenge_objectives" USING btree ("challenge_id");--> statement-breakpoint
CREATE INDEX "challenge_participants_user_idx" ON "challenge_participants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "challenge_participants_challenge_state_idx" ON "challenge_participants" USING btree ("challenge_id","state");--> statement-breakpoint
CREATE INDEX "challenges_creator_idx" ON "challenges" USING btree ("creator_user_id");--> statement-breakpoint
CREATE INDEX "challenges_club_idx" ON "challenges" USING btree ("club_id");--> statement-breakpoint
CREATE INDEX "challenges_state_idx" ON "challenges" USING btree ("state");--> statement-breakpoint
CREATE INDEX "challenges_visibility_idx" ON "challenges" USING btree ("visibility");--> statement-breakpoint
CREATE INDEX "club_content_mentions_topic_idx" ON "club_content_mentions" USING btree ("topic_id");--> statement-breakpoint
CREATE INDEX "club_content_mentions_post_idx" ON "club_content_mentions" USING btree ("post_id");--> statement-breakpoint
CREATE INDEX "club_invites_club_idx" ON "club_invites" USING btree ("club_id");--> statement-breakpoint
CREATE INDEX "club_invites_invitee_idx" ON "club_invites" USING btree ("invitee_user_id");--> statement-breakpoint
CREATE INDEX "club_members_user_idx" ON "club_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "club_occurrence_check_ins_occurrence_user_unique" ON "club_occurrence_check_ins" USING btree ("occurrence_id","user_id");--> statement-breakpoint
CREATE INDEX "club_occurrence_check_ins_club_idx" ON "club_occurrence_check_ins" USING btree ("club_id");--> statement-breakpoint
CREATE INDEX "club_occurrence_check_ins_occurrence_idx" ON "club_occurrence_check_ins" USING btree ("occurrence_id");--> statement-breakpoint
CREATE INDEX "club_orders_order_idx" ON "club_orders" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "club_poll_options_poll_idx" ON "club_poll_options" USING btree ("poll_id","sort_order");--> statement-breakpoint
CREATE INDEX "club_poll_votes_option_idx" ON "club_poll_votes" USING btree ("option_id");--> statement-breakpoint
CREATE INDEX "club_polls_club_status_idx" ON "club_polls" USING btree ("club_id","status");--> statement-breakpoint
CREATE INDEX "club_post_reactions_post_idx" ON "club_post_reactions" USING btree ("post_id");--> statement-breakpoint
CREATE INDEX "club_posts_topic_created_idx" ON "club_posts" USING btree ("topic_id","created_at");--> statement-breakpoint
CREATE INDEX "club_quotes_club_created_idx" ON "club_quotes" USING btree ("club_id","created_at");--> statement-breakpoint
CREATE INDEX "club_quotes_read_idx" ON "club_quotes" USING btree ("club_read_id");--> statement-breakpoint
CREATE INDEX "club_quotes_read_created_idx" ON "club_quotes" USING btree ("club_read_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "club_quotes_club_annotation_unique" ON "club_quotes" USING btree ("club_id","source_annotation_id") WHERE "club_quotes"."source_annotation_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "club_reads_club_date_idx" ON "club_reads" USING btree ("club_id","created_at");--> statement-breakpoint
CREATE INDEX "club_reads_completed_history_idx" ON "club_reads" USING btree ("club_id",COALESCE("completed_at","target_end_date","start_date",'-infinity'::timestamptz) DESC,"id" DESC NULLS LAST) WHERE "club_reads"."status"='completed';--> statement-breakpoint
CREATE UNIQUE INDEX "club_reads_one_active" ON "club_reads" USING btree ("club_id") WHERE "club_reads"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "club_reads_one_scheduled" ON "club_reads" USING btree ("club_id") WHERE "club_reads"."status" = 'scheduled';--> statement-breakpoint
CREATE INDEX "club_schedule_occurrences_club_scheduled_idx" ON "club_schedule_occurrences" USING btree ("club_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "club_schedule_occurrences_schedule_idx" ON "club_schedule_occurrences" USING btree ("schedule_id","sequence_number");--> statement-breakpoint
CREATE INDEX "club_schedule_occurrences_order_entry_idx" ON "club_schedule_occurrences" USING btree ("media_order_entry_id","media_order_revision_number");--> statement-breakpoint
CREATE INDEX "club_schedule_occurrences_opens_idx" ON "club_schedule_occurrences" USING btree ("opens_at","status");--> statement-breakpoint
CREATE INDEX "club_schedule_occurrences_read_idx" ON "club_schedule_occurrences" USING btree ("club_read_id");--> statement-breakpoint
CREATE INDEX "club_schedules_club_status_idx" ON "club_schedules" USING btree ("club_id","status");--> statement-breakpoint
CREATE INDEX "club_schedules_read_idx" ON "club_schedules" USING btree ("club_read_id");--> statement-breakpoint
CREATE INDEX "club_schedules_order_idx" ON "club_schedules" USING btree ("media_order_id","media_order_revision_number");--> statement-breakpoint
CREATE INDEX "club_selection_candidates_round_idx" ON "club_selection_candidates" USING btree ("round_id");--> statement-breakpoint
CREATE INDEX "club_selection_candidates_page_idx" ON "club_selection_candidates" USING btree ("round_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "club_selection_nomination_unique" ON "club_selection_nominations" USING btree ("round_id","candidate_id","user_id");--> statement-breakpoint
CREATE INDEX "club_selection_nominations_user_idx" ON "club_selection_nominations" USING btree ("round_id","user_id");--> statement-breakpoint
CREATE INDEX "club_selection_nominations_candidate_created_idx" ON "club_selection_nominations" USING btree ("candidate_id","created_at","id");--> statement-breakpoint
CREATE INDEX "club_selection_rounds_club_idx" ON "club_selection_rounds" USING btree ("club_id","created_at");--> statement-breakpoint
CREATE INDEX "club_shelves_shelf_idx" ON "club_shelves" USING btree ("shelf_id");--> statement-breakpoint
CREATE INDEX "club_topic_read_state_user_idx" ON "club_topic_read_state" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "club_topics_club_activity_idx" ON "club_topics" USING btree ("club_id","pinned","last_activity_at");--> statement-breakpoint
CREATE INDEX "club_topics_read_idx" ON "club_topics" USING btree ("club_read_id");--> statement-breakpoint
CREATE INDEX "club_topics_read_activity_idx" ON "club_topics" USING btree ("club_read_id","last_activity_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "club_work_unique" ON "club_works" USING btree ("club_id","work_subject_type","work_subject_id");--> statement-breakpoint
CREATE INDEX "club_works_club_status_idx" ON "club_works" USING btree ("club_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "club_works_one_current" ON "club_works" USING btree ("club_id") WHERE "club_works"."status" = 'current';--> statement-breakpoint
CREATE INDEX "expressions_work_idx" ON "creative_work_expressions" USING btree ("work_type","work_id");--> statement-breakpoint
CREATE UNIQUE INDEX "creative_work_identifiers_unique" ON "creative_work_identifiers" USING btree ("subject_type","subject_id","identifier_type","value");--> statement-breakpoint
CREATE INDEX "creative_work_identifiers_subject_idx" ON "creative_work_identifiers" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "creative_work_identifiers_lookup_idx" ON "creative_work_identifiers" USING btree ("identifier_type","value");--> statement-breakpoint
CREATE INDEX "manifestations_expression_idx" ON "creative_work_manifestations" USING btree ("expression_id");--> statement-breakpoint
CREATE INDEX "manifestations_external_idx" ON "creative_work_manifestations" USING btree ("external_id_type","external_id");--> statement-breakpoint
CREATE INDEX "manifestations_cover_file_idx" ON "creative_work_manifestations" USING btree ("cover_file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "creative_work_rel_unique" ON "creative_work_relationships" USING btree ("source_type","source_id","target_type","target_id","relationship_type");--> statement-breakpoint
CREATE INDEX "creative_work_rel_source_idx" ON "creative_work_relationships" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "creative_work_rel_target_idx" ON "creative_work_relationships" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "custom_field_values_field_subject_unique" ON "custom_field_values" USING btree ("field_id","subject_id");--> statement-breakpoint
CREATE INDEX "custom_field_values_subject_idx" ON "custom_field_values" USING btree ("subject_id");--> statement-breakpoint
CREATE INDEX "database_backups_retention" ON "database_backups" USING btree ("storage_id","state","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "override_unique" ON "field_overrides" USING btree ("subject_type","subject_id","field");--> statement-breakpoint
CREATE UNIQUE INDEX "file_location_path_unique" ON "files" USING btree ("storage_location_id","relative_path");--> statement-breakpoint
CREATE INDEX "files_checksum_idx" ON "files" USING btree ("checksum");--> statement-breakpoint
CREATE INDEX "files_missing_idx" ON "files" USING btree ("missing_at");--> statement-breakpoint
CREATE INDEX "files_external_identity_idx" ON "files" USING btree ("storage_location_id",("source_evidence"->'identity'->>'dev'),("source_evidence"->'identity'->>'ino')) WHERE "files"."source_evidence" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "font_contributions_face_idx" ON "font_contributions" USING btree ("face_id");--> statement-breakpoint
CREATE INDEX "font_contributions_batch_idx" ON "font_contributions" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "font_faces_family_idx" ON "font_faces" USING btree ("family_id");--> statement-breakpoint
CREATE INDEX "font_families_source_status" ON "font_families" USING btree ("source","status");--> statement-breakpoint
CREATE INDEX "goodreads_import_staging_created_at_idx" ON "goodreads_import_staging" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "import_activity_user_created_idx" ON "import_activity" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "import_activity_created_idx" ON "import_activity" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "job_execution_history" ON "job_execution_attempts" USING btree ("run_id","started_at");--> statement-breakpoint
CREATE INDEX "job_attempt_observation" ON "job_execution_attempts" USING btree ("started_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "job_attempt_retention" ON "job_execution_attempts" USING btree ("finished_at") WHERE "job_execution_attempts"."outcome"='success';--> statement-breakpoint
CREATE UNIQUE INDEX "job_operation_key" ON "job_runs" USING btree ("type","operation_key");--> statement-breakpoint
CREATE UNIQUE INDEX "job_active_singleton" ON "job_runs" USING btree ("type","singleton_key") WHERE "job_runs"."status" IN ('queued','running');--> statement-breakpoint
CREATE INDEX "job_dispatch_ready" ON "job_runs" USING btree ("eligible_at","created_at") WHERE "job_runs"."status" = 'queued';--> statement-breakpoint
CREATE INDEX "job_running_lease" ON "job_runs" USING btree ("lease_until") WHERE "job_runs"."status" = 'running';--> statement-breakpoint
CREATE INDEX "job_runs_type_task_key_created_idx" ON "job_runs" USING btree ("type","task_key","created_at");--> statement-breakpoint
CREATE INDEX "job_children_page" ON "job_runs" USING btree ("parent_run_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "journal_entry_source_record_unique" ON "journal_entries" USING btree ("user_id","source_type","source_record_id") WHERE "journal_entries"."source_record_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "journal_entry_user_subject_created_idx" ON "journal_entries" USING btree ("user_id","subject_type","subject_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "library_membership_unique" ON "library_memberships" USING btree ("user_id","target_type","target_id");--> statement-breakpoint
CREATE INDEX "library_memberships_target_idx" ON "library_memberships" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "library_memberships_user_type_added_idx" ON "library_memberships" USING btree ("user_id","target_type","added_at","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "library_storage_unique" ON "library_storage_locations" USING btree ("library_id","storage_location_id");--> statement-breakpoint
CREATE INDEX "library_watch_roots_owner_idx" ON "library_watch_roots" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "library_watch_roots_storage_idx" ON "library_watch_roots" USING btree ("storage_location_id");--> statement-breakpoint
CREATE INDEX "live_tv_channels_playlist_idx" ON "live_tv_channels" USING btree ("playlist_id");--> statement-breakpoint
CREATE INDEX "live_tv_channels_playlist_sort_idx" ON "live_tv_channels" USING btree ("playlist_id","sort_order");--> statement-breakpoint
CREATE INDEX "live_tv_programs_channel_idx" ON "live_tv_programs" USING btree ("channel_id");--> statement-breakpoint
CREATE INDEX "live_tv_programs_channel_starts_idx" ON "live_tv_programs" USING btree ("channel_id","starts_at");--> statement-breakpoint
CREATE INDEX "maintenance_findings_page" ON "maintenance_findings" USING btree ("run_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_order_entry_stable_id_unique" ON "media_order_entries" USING btree ("order_id","stable_id");--> statement-breakpoint
CREATE INDEX "media_order_entries_order_idx" ON "media_order_entries" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "media_order_grants_user_idx" ON "media_order_grants" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "media_order_revision_entry_position_unique" ON "media_order_revision_entries" USING btree ("revision_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "media_order_revision_entry_unique" ON "media_order_revision_entries" USING btree ("revision_id","order_entry_id");--> statement-breakpoint
CREATE INDEX "media_order_revision_entries_entry_idx" ON "media_order_revision_entries" USING btree ("order_entry_id");--> statement-breakpoint
CREATE INDEX "media_order_revision_entries_subject_idx" ON "media_order_revision_entries" USING btree ("resolved_subject_type","resolved_subject_id","revision_id","position") WHERE "media_order_revision_entries"."resolution" = 'resolved';--> statement-breakpoint
CREATE UNIQUE INDEX "media_order_revision_number_unique" ON "media_order_revisions" USING btree ("order_id","revision_number");--> statement-breakpoint
CREATE INDEX "media_order_revisions_order_idx" ON "media_order_revisions" USING btree ("order_id","revision_number");--> statement-breakpoint
CREATE UNIQUE INDEX "media_orders_portable_id_unique" ON "media_orders" USING btree ("portable_id");--> statement-breakpoint
CREATE INDEX "media_orders_owner_idx" ON "media_orders" USING btree ("owner_user_id","archived_at");--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_custom_field_options_field_key_unique" ON "metadata_custom_field_options" USING btree ("field_id","option_key");--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_custom_fields_scope_key_unique" ON "metadata_custom_fields" USING btree ("media_module","entity_type","field_key");--> statement-breakpoint
CREATE INDEX "metadata_custom_fields_scope_idx" ON "metadata_custom_fields" USING btree ("media_module","entity_type");--> statement-breakpoint
CREATE INDEX "metadata_dataset_keys_entity" ON "metadata_dataset_keys" USING btree ("version_id","entity_id");--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_dataset_versions_active" ON "metadata_dataset_versions" USING btree ("dataset_id") WHERE "metadata_dataset_versions"."status"='active';--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_dataset_versions_pending" ON "metadata_dataset_versions" USING btree ("dataset_id") WHERE "metadata_dataset_versions"."status" IN ('queued','downloading','indexing');--> statement-breakpoint
CREATE INDEX "metadata_dataset_versions_status" ON "metadata_dataset_versions" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "metadata_enrichment_subjects_eligible" ON "metadata_enrichment_subjects" USING btree ("state","module","eligible_at","created_at");--> statement-breakpoint
CREATE INDEX "metadata_enrichment_subjects_run" ON "metadata_enrichment_subjects" USING btree ("run_id") WHERE "metadata_enrichment_subjects"."state"='processing';--> statement-breakpoint
CREATE INDEX "metadata_formatting_suggestions_kind_status_idx" ON "metadata_formatting_suggestions" USING btree ("kind","status");--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_formatting_suggestions_open_unique" ON "metadata_formatting_suggestions" USING btree ("kind","normalized_value") WHERE "metadata_formatting_suggestions"."status" = 'open';--> statement-breakpoint
CREATE INDEX "metadata_provider_cache_retention_idx" ON "metadata_provider_cache" USING btree ("upstream_id","updated_at");--> statement-breakpoint
CREATE INDEX "metadata_provider_cache_expiry_idx" ON "metadata_provider_cache" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "metadata_provider_requests_admission_idx" ON "metadata_provider_requests" USING btree ("upstream_id","state","priority","created_at");--> statement-breakpoint
CREATE INDEX "metadata_provider_requests_lease_idx" ON "metadata_provider_requests" USING btree ("lease_until");--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_vocabulary_aliases_kind_normalized" ON "metadata_vocabulary_aliases" USING btree ("kind","normalized_alias");--> statement-breakpoint
CREATE INDEX "metadata_vocabulary_aliases_term_idx" ON "metadata_vocabulary_aliases" USING btree ("term_id");--> statement-breakpoint
CREATE INDEX "metadata_vocabulary_terms_kind_parent_idx" ON "metadata_vocabulary_terms" USING btree ("kind","parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_vocabulary_terms_unique_name" ON "metadata_vocabulary_terms" USING btree ("kind",COALESCE("parent_id"::text, ''),"normalized_name");--> statement-breakpoint
CREATE UNIQUE INDEX "metadata_vocabulary_terms_kind_slug_unique" ON "metadata_vocabulary_terms" USING btree ("kind","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "movie_collection_item_unique" ON "movie_collection_items" USING btree ("collection_id","movie_id");--> statement-breakpoint
CREATE INDEX "movie_collection_items_collection_idx" ON "movie_collection_items" USING btree ("collection_id");--> statement-breakpoint
CREATE INDEX "movie_collection_items_movie_idx" ON "movie_collection_items" USING btree ("movie_id");--> statement-breakpoint
CREATE UNIQUE INDEX "movie_credit_unique" ON "movie_credits" USING btree ("movie_id","person_id","role");--> statement-breakpoint
CREATE INDEX "movie_credits_movie_idx" ON "movie_credits" USING btree ("movie_id");--> statement-breakpoint
CREATE INDEX "movie_credits_person_idx" ON "movie_credits" USING btree ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "movie_genre_unique" ON "movie_genres" USING btree ("movie_id","name");--> statement-breakpoint
CREATE INDEX "movie_genres_movie_idx" ON "movie_genres" USING btree ("movie_id");--> statement-breakpoint
CREATE INDEX "music_artists_people_idx" ON "music_artists" USING btree ("people_id");--> statement-breakpoint
CREATE UNIQUE INDEX "music_playlist_track_unique" ON "music_playlist_tracks" USING btree ("playlist_id","track_id");--> statement-breakpoint
CREATE INDEX "music_playlist_tracks_playlist_idx" ON "music_playlist_tracks" USING btree ("playlist_id");--> statement-breakpoint
CREATE UNIQUE INDEX "music_playlists_user_slug_unique" ON "music_playlists" USING btree ("user_id","slug");--> statement-breakpoint
CREATE INDEX "music_playlists_user_idx" ON "music_playlists" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "music_tracks_album_slug_unique" ON "music_tracks" USING btree ("album_id","slug");--> statement-breakpoint
CREATE INDEX "music_tracks_album_idx" ON "music_tracks" USING btree ("album_id");--> statement-breakpoint
CREATE INDEX "music_tracks_album_order_idx" ON "music_tracks" USING btree ("album_id","disc_number","track_number");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_recipient_dedupe_idx" ON "notifications" USING btree ("recipient_user_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "notifications_recipient_created_idx" ON "notifications" USING btree ("recipient_user_id","created_at");--> statement-breakpoint
CREATE INDEX "notifications_recipient_unread_idx" ON "notifications" USING btree ("recipient_user_id") WHERE "notifications"."read_at" is null;--> statement-breakpoint
CREATE INDEX "oidc_auth_states_state_idx" ON "oidc_auth_states" USING btree ("state");--> statement-breakpoint
CREATE INDEX "oidc_auth_states_expires_idx" ON "oidc_auth_states" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "operational_logs_page" ON "operational_logs" USING btree ("observed_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "operational_logs_run" ON "operational_logs" USING btree (("context"->>'runId'),"observed_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "password_reset_tokens_expires_idx" ON "password_reset_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "people_sort_name_idx" ON "people" USING btree ("sort_name");--> statement-breakpoint
CREATE INDEX "people_entity_type_idx" ON "people" USING btree ("entity_type");--> statement-breakpoint
CREATE INDEX "people_type_sort_idx" ON "people" USING btree ("entity_type","sort_name");--> statement-breakpoint
CREATE INDEX "person_credits_people_idx" ON "person_credits" USING btree ("people_id");--> statement-breakpoint
CREATE INDEX "person_credits_target_idx" ON "person_credits" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "person_credits_target_type_idx" ON "person_credits" USING btree ("target_type");--> statement-breakpoint
CREATE UNIQUE INDEX "person_credit_unique" ON "person_credits" USING btree ("people_id","target_type","target_id","role");--> statement-breakpoint
CREATE INDEX "person_credits_target_sort_idx" ON "person_credits" USING btree ("target_type","target_id","sort_order");--> statement-breakpoint
CREATE INDEX "person_links_people_idx" ON "person_links" USING btree ("people_id");--> statement-breakpoint
CREATE INDEX "person_links_kind_idx" ON "person_links" USING btree ("kind");--> statement-breakpoint
CREATE UNIQUE INDEX "person_provider_identifier_unique" ON "person_provider_identifiers" USING btree ("provider","identifier");--> statement-breakpoint
CREATE INDEX "person_provider_people_idx" ON "person_provider_identifiers" USING btree ("people_id");--> statement-breakpoint
CREATE INDEX "person_rel_people_idx" ON "person_relationships" USING btree ("people_id");--> statement-breakpoint
CREATE INDEX "person_rel_related_idx" ON "person_relationships" USING btree ("related_people_id");--> statement-breakpoint
CREATE UNIQUE INDEX "person_rel_unique" ON "person_relationships" USING btree ("people_id","related_people_id","relationship_type");--> statement-breakpoint
CREATE INDEX "physical_copies_holding_idx" ON "physical_copies" USING btree ("holding_id");--> statement-breakpoint
CREATE INDEX "physical_copies_edition_idx" ON "physical_copies" USING btree ("edition");--> statement-breakpoint
CREATE INDEX "physical_copy_loans_copy_idx" ON "physical_copy_loans" USING btree ("copy_id");--> statement-breakpoint
CREATE INDEX "physical_copy_loans_active_idx" ON "physical_copy_loans" USING btree ("copy_id") WHERE "physical_copy_loans"."returned_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "physical_copy_loans_active_loan_unique_idx" ON "physical_copy_loans" USING btree ("copy_id") WHERE "physical_copy_loans"."returned_at" is null;--> statement-breakpoint
CREATE INDEX "physical_copy_loans_borrower_idx" ON "physical_copy_loans" USING btree ("borrower_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "physical_holding_user_work_unique" ON "physical_holdings" USING btree ("user_id","work_type","work_id");--> statement-breakpoint
CREATE INDEX "physical_holdings_user_idx" ON "physical_holdings" USING btree ("user_id","work_type","work_id");--> statement-breakpoint
CREATE INDEX "physical_holdings_work_idx" ON "physical_holdings" USING btree ("work_type","work_id");--> statement-breakpoint
CREATE INDEX "physical_holdings_manifestation_idx" ON "physical_holdings" USING btree ("manifestation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "podcast_episodes_show_guid_unique" ON "podcast_episodes" USING btree ("show_id","guid");--> statement-breakpoint
CREATE UNIQUE INDEX "podcast_episodes_show_slug_unique" ON "podcast_episodes" USING btree ("show_id","slug");--> statement-breakpoint
CREATE INDEX "podcast_episodes_show_idx" ON "podcast_episodes" USING btree ("show_id");--> statement-breakpoint
CREATE INDEX "podcast_episodes_published_idx" ON "podcast_episodes" USING btree ("show_id","published_at");--> statement-breakpoint
CREATE INDEX "podcast_feeds_show_idx" ON "podcast_feeds" USING btree ("show_id");--> statement-breakpoint
CREATE INDEX "podcast_local_owner" ON "podcast_shows" USING btree ("local_owner_id","id") WHERE "podcast_shows"."local_owner_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "podcast_subscriptions_pkey" ON "podcast_subscriptions" USING btree ("user_id","show_id");--> statement-breakpoint
CREATE INDEX "podcast_subscriptions_show_idx" ON "podcast_subscriptions" USING btree ("show_id");--> statement-breakpoint
CREATE INDEX "presence_sessions_user_idx" ON "presence_sessions" USING btree ("user_id","last_engaged_at");--> statement-breakpoint
CREATE INDEX "presence_sessions_user_kind_idx" ON "presence_sessions" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX "presence_sessions_user_work_idx" ON "presence_sessions" USING btree ("user_id","work_type","work_id");--> statement-breakpoint
CREATE INDEX "presence_sessions_source_idx" ON "presence_sessions" USING btree ("source","source_instance");--> statement-breakpoint
CREATE INDEX "presence_sessions_expires_idx" ON "presence_sessions" USING btree ("ended_at","expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "presence_sessions_active_source_uidx" ON "presence_sessions" USING btree ("user_id","source","source_instance") WHERE "presence_sessions"."ended_at" IS NULL AND "presence_sessions"."source_instance" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "profile_guestbook_profile_created_idx" ON "profile_guestbook_entries" USING btree ("profile_user_id","created_at");--> statement-breakpoint
CREATE INDEX "profile_guestbook_author_idx" ON "profile_guestbook_entries" USING btree ("author_user_id");--> statement-breakpoint
CREATE INDEX "profile_obsessions_user_sort_idx" ON "profile_obsessions" USING btree ("user_id","sort_order");--> statement-breakpoint
CREATE INDEX "profile_obsessions_user_idx" ON "profile_obsessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quest_edges_graph_pair_unique" ON "quest_edges" USING btree ("graph_id","from_node_id","to_node_id");--> statement-breakpoint
CREATE INDEX "quest_edges_graph_idx" ON "quest_edges" USING btree ("graph_id");--> statement-breakpoint
CREATE INDEX "quest_edges_from_idx" ON "quest_edges" USING btree ("from_node_id");--> statement-breakpoint
CREATE INDEX "quest_edges_to_idx" ON "quest_edges" USING btree ("to_node_id");--> statement-breakpoint
CREATE INDEX "quest_graphs_challenge_idx" ON "quest_graphs" USING btree ("challenge_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quest_nodes_graph_key_unique" ON "quest_nodes" USING btree ("graph_id","node_key");--> statement-breakpoint
CREATE UNIQUE INDEX "quest_nodes_graph_objective_unique" ON "quest_nodes" USING btree ("graph_id","objective_id") WHERE "quest_nodes"."objective_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "quest_nodes_graph_idx" ON "quest_nodes" USING btree ("graph_id");--> statement-breakpoint
CREATE INDEX "reading_activity_user_started_idx" ON "reading_activity" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE INDEX "reading_activity_user_rep_started_idx" ON "reading_activity" USING btree ("user_id","representation_id","started_at");--> statement-breakpoint
CREATE INDEX "reading_activity_rep_started_idx" ON "reading_activity" USING btree ("representation_id","started_at");--> statement-breakpoint
CREATE INDEX "reading_activity_session_idx" ON "reading_activity" USING btree ("session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "reading_activity_user_idempotency_unique" ON "reading_activity" USING btree ("user_id","idempotency_key") WHERE "reading_activity"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "reading_occurrence_source_record_unique" ON "reading_occurrences" USING btree ("user_id","source_type","source_record_id") WHERE "reading_occurrences"."source_record_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "reading_occurrence_user_work_idx" ON "reading_occurrences" USING btree ("user_id","work_type","work_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reading_position_occurrence_source_unique" ON "reading_positions" USING btree ("occurrence_id","source_type","source_key");--> statement-breakpoint
CREATE INDEX "reading_position_occurrence_observed_idx" ON "reading_positions" USING btree ("occurrence_id","observed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "reading_progress_user_rep_unique" ON "reading_progress" USING btree ("user_id","representation_id");--> statement-breakpoint
CREATE INDEX "reading_progress_user_work_idx" ON "reading_progress" USING btree ("user_id","work_type","work_id");--> statement-breakpoint
CREATE INDEX "reading_progress_rep_idx" ON "reading_progress" USING btree ("representation_id");--> statement-breakpoint
CREATE INDEX "reading_progress_user_updated_idx" ON "reading_progress" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE INDEX "reading_progress_events_user_rep_occurred_idx" ON "reading_progress_events" USING btree ("user_id","representation_id","occurred_at");--> statement-breakpoint
CREATE INDEX "reading_sessions_user_started_idx" ON "reading_sessions" USING btree ("user_id","started_at");--> statement-breakpoint
CREATE INDEX "reading_sessions_user_rep_started_idx" ON "reading_sessions" USING btree ("user_id","representation_id","started_at");--> statement-breakpoint
CREATE INDEX "reading_sessions_rep_started_idx" ON "reading_sessions" USING btree ("representation_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "representation_file_unique" ON "representation_files" USING btree ("representation_id","file_id");--> statement-breakpoint
CREATE INDEX "representation_files_file_idx" ON "representation_files" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "representation_files_sort_idx" ON "representation_files" USING btree ("representation_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "representation_sync_identifiers_scheme_id_unique" ON "representation_sync_identifiers" USING btree ("scheme","identifier");--> statement-breakpoint
CREATE INDEX "representation_sync_identifiers_rep_idx" ON "representation_sync_identifiers" USING btree ("representation_id");--> statement-breakpoint
CREATE INDEX "representations_manifestation_idx" ON "representations" USING btree ("manifestation_id");--> statement-breakpoint
CREATE INDEX "representations_domain_idx" ON "representations" USING btree ("domain_module");--> statement-breakpoint
CREATE INDEX "representations_status_idx" ON "representations" USING btree ("domain_module","status");--> statement-breakpoint
CREATE UNIQUE INDEX "role_permission_unique" ON "role_permissions" USING btree ("role_id","permission_id");--> statement-breakpoint
CREATE UNIQUE INDEX "search_doc_unique" ON "search_documents" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "sessions_token_hash_idx" ON "sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "sessions_expires_idx" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shelf_excluded_item_unique" ON "shelf_excluded_items" USING btree ("shelf_id","subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shelf_grant_unique" ON "shelf_grants" USING btree ("shelf_id","user_id");--> statement-breakpoint
CREATE INDEX "shelf_items_subject_shelf_idx" ON "shelf_items" USING btree ("subject_type","subject_id","shelf_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shelf_item_unique" ON "shelf_items" USING btree ("shelf_id","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "shelf_orders_order_idx" ON "shelf_orders" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "shelf_relationships_parent_order_idx" ON "shelf_relationships" USING btree ("parent_shelf_id","sort_order","child_shelf_id");--> statement-breakpoint
CREATE INDEX "shelf_relationships_child_idx" ON "shelf_relationships" USING btree ("child_shelf_id");--> statement-breakpoint
CREATE INDEX "shelves_club_visibility_idx" ON "shelves" USING btree ("club_id","visibility");--> statement-breakpoint
CREATE INDEX "shelves_artwork_file_idx" ON "shelves" USING btree ("artwork_file_id");--> statement-breakpoint
CREATE UNIQUE INDEX "track_artist_unique" ON "track_artists" USING btree ("track_id","artist_id","role");--> statement-breakpoint
CREATE INDEX "track_artists_track_idx" ON "track_artists" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "ttrpg_context_library" ON "ttrpg_publication_contexts" USING btree ("user_id","library_id","resource_type","book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tv_credit_unique" ON "tv_credits" USING btree ("show_id","person_id","role");--> statement-breakpoint
CREATE INDEX "tv_credits_show_idx" ON "tv_credits" USING btree ("show_id");--> statement-breakpoint
CREATE INDEX "tv_credits_person_idx" ON "tv_credits" USING btree ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tv_episode_order_unique" ON "tv_episodes" USING btree ("season_id","episode_number","sort_order");--> statement-breakpoint
CREATE INDEX "tv_episodes_show_idx" ON "tv_episodes" USING btree ("show_id");--> statement-breakpoint
CREATE INDEX "tv_episodes_season_idx" ON "tv_episodes" USING btree ("season_id");--> statement-breakpoint
CREATE INDEX "tv_episodes_season_order_idx" ON "tv_episodes" USING btree ("season_id","episode_number","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "tv_genre_unique" ON "tv_genres" USING btree ("show_id","name");--> statement-breakpoint
CREATE INDEX "tv_genres_show_idx" ON "tv_genres" USING btree ("show_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tv_season_unique" ON "tv_seasons" USING btree ("show_id","season_number");--> statement-breakpoint
CREATE INDEX "tv_seasons_show_idx" ON "tv_seasons" USING btree ("show_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_achievement_definition_unique" ON "user_achievements" USING btree ("user_id","achievement_definition_id");--> statement-breakpoint
CREATE INDEX "user_achievement_user_earned_idx" ON "user_achievements" USING btree ("user_id","earned_at");--> statement-breakpoint
CREATE INDEX "user_achievement_definition_idx" ON "user_achievements" USING btree ("achievement_definition_id");--> statement-breakpoint
CREATE INDEX "user_achievement_source_idx" ON "user_achievements" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE INDEX "user_annotations_user_idx" ON "user_annotations" USING btree ("user_id","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "user_bookmarks_user_idx" ON "user_bookmarks" USING btree ("user_id","subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_external_post_credentials_user_provider_unique" ON "user_external_post_credentials" USING btree ("user_id","provider_key");--> statement-breakpoint
CREATE INDEX "user_external_post_credentials_provider_idx" ON "user_external_post_credentials" USING btree ("provider_key");--> statement-breakpoint
CREATE UNIQUE INDEX "user_favorite_unique" ON "user_favorites" USING btree ("user_id","subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_follows_unique" ON "user_follows" USING btree ("follower_user_id","followed_user_id");--> statement-breakpoint
CREATE INDEX "user_follows_follower_idx" ON "user_follows" USING btree ("follower_user_id");--> statement-breakpoint
CREATE INDEX "user_follows_followed_idx" ON "user_follows" USING btree ("followed_user_id");--> statement-breakpoint
CREATE INDEX "user_history_user_idx" ON "user_history" USING btree ("user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "user_history_subject_idx" ON "user_history" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_oidc_identities_provider_issuer_subject_idx" ON "user_oidc_identities" USING btree ("provider_key","issuer","subject");--> statement-breakpoint
CREATE UNIQUE INDEX "user_oidc_identities_user_provider_idx" ON "user_oidc_identities" USING btree ("user_id","provider_key");--> statement-breakpoint
CREATE INDEX "user_oidc_identities_user_id_idx" ON "user_oidc_identities" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_profile_artifacts_user_sort_idx" ON "user_profile_artifacts" USING btree ("user_id","sort_order");--> statement-breakpoint
CREATE INDEX "user_profile_artifacts_user_idx" ON "user_profile_artifacts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_profile_links_user_sort_idx" ON "user_profile_links" USING btree ("user_id","sort_order");--> statement-breakpoint
CREATE INDEX "user_profile_links_user_idx" ON "user_profile_links" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_progress_unique" ON "user_progress" USING btree ("user_id","subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_rating_unique" ON "user_ratings" USING btree ("user_id","subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_release_track_unique" ON "user_release_tracks" USING btree ("user_id","subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "user_release_tracks_subject_idx" ON "user_release_tracks" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_role_unique" ON "user_roles" USING btree ("user_id","role_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_stat_facts_source_unique" ON "user_stat_facts" USING btree ("user_id","kind","source","source_key");--> statement-breakpoint
CREATE INDEX "user_stat_facts_user_occurred_idx" ON "user_stat_facts" USING btree ("user_id","occurred_at");--> statement-breakpoint
CREATE INDEX "user_stat_facts_user_type_occurred_idx" ON "user_stat_facts" USING btree ("user_id","media_type","occurred_at");--> statement-breakpoint
CREATE INDEX "user_stat_facts_user_kind_idx" ON "user_stat_facts" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX "user_stat_facts_user_visibility_idx" ON "user_stat_facts" USING btree ("user_id","visibility");--> statement-breakpoint
CREATE INDEX "user_work_reader_prefs_user_idx" ON "user_work_reader_preferences" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_reading_record_user_work_unique" ON "work_reading_records" USING btree ("user_id","work_type","work_id");