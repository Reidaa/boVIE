CREATE TABLE "checkpoints" (
	"scan" varchar(64) PRIMARY KEY NOT NULL,
	"offset" integer NOT NULL,
	"results_seen_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "offers" (
	"source_offer_id" varchar(255) PRIMARY KEY NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"event_id" uuid NOT NULL,
	"payload" jsonb NOT NULL,
	"content_hash" char(64) NOT NULL,
	"last_seen_at" timestamp with time zone NOT NULL,
	CONSTRAINT "offers_event_id_unique" UNIQUE("event_id")
);
--> statement-breakpoint
CREATE TABLE "raw_responses" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "raw_responses_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"run_id" uuid NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	"method" varchar(16) NOT NULL,
	"url" text NOT NULL,
	"request_body" text,
	"status" smallint NOT NULL,
	"body" text
);
--> statement-breakpoint
CREATE INDEX "raw_responses_fetched_at" ON "raw_responses" USING btree ("fetched_at");
