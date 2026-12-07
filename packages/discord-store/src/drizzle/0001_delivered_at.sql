ALTER TABLE "inbox" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
-- Keep what discord-sender already posted. Pending rows stay undelivered, so a redelivery of
-- their stream message posts them.
UPDATE "inbox" SET "delivered_at" = "deliveries"."completed_at" FROM "deliveries" WHERE "deliveries"."event_id" = "inbox"."event_id" AND "deliveries"."completed_at" IS NOT NULL;--> statement-breakpoint
DROP TABLE "deliveries" CASCADE;
