ALTER TABLE "notification" ADD COLUMN "email_state" text DEFAULT 'NONE' NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "notification_email_state_next_attempt_at_idx" ON "notification" USING btree ("email_state","next_attempt_at");