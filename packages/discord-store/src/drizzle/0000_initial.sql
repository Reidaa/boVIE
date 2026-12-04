CREATE TABLE "deliveries" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"attempts" integer NOT NULL,
	"available_at" timestamp with time zone NOT NULL,
	"claim_token" uuid,
	"lease_until" timestamp with time zone,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "inbox" (
	"event_id" uuid PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "deliveries_available_at" ON "deliveries" USING btree ("available_at") WHERE "deliveries"."completed_at" IS NULL;
