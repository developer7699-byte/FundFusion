CREATE TYPE "public"."gift_card_sourcing_status" AS ENUM('BROADCAST', 'ACCEPTED', 'DELIVERED', 'CANCELLED');--> statement-breakpoint
ALTER TYPE "public"."capability_key" ADD VALUE 'GIFT_CARD_SOURCE' BEFORE 'UTILITY';--> statement-breakpoint
ALTER TYPE "public"."gift_card_order_status" ADD VALUE 'SOURCING';--> statement-breakpoint
ALTER TYPE "public"."gift_card_order_status" ADD VALUE 'CANCELLED';--> statement-breakpoint
CREATE TABLE "gift_card_sourcing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"merchant_user_id" uuid,
	"merchant_account_id" uuid,
	"payout_usdt" numeric(38, 18),
	"bond_usdt" numeric(38, 18),
	"status" "gift_card_sourcing_status" DEFAULT 'BROADCAST' NOT NULL,
	"accept_deadline_at" timestamp with time zone NOT NULL,
	"deliver_deadline_at" timestamp with time zone,
	"complaint_window_ends_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"bond_released_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gift_card_sourcing" ADD CONSTRAINT "gift_card_sourcing_order_id_gift_card_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."gift_card_order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_card_sourcing" ADD CONSTRAINT "gift_card_sourcing_merchant_user_id_user_id_fk" FOREIGN KEY ("merchant_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_card_sourcing" ADD CONSTRAINT "gift_card_sourcing_merchant_account_id_wallet_account_id_fk" FOREIGN KEY ("merchant_account_id") REFERENCES "public"."wallet_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gift_card_sourcing_order_key" ON "gift_card_sourcing" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "gift_card_sourcing_status_idx" ON "gift_card_sourcing" USING btree ("status","accept_deadline_at");--> statement-breakpoint
CREATE INDEX "gift_card_sourcing_merchant_idx" ON "gift_card_sourcing" USING btree ("merchant_user_id","status");