CREATE TYPE "public"."gift_card_order_status" AS ENUM('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'MANUAL_REVIEW');--> statement-breakpoint
CREATE TABLE "gift_card_order" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"source" text DEFAULT 'PROVIDER' NOT NULL,
	"provider_order_id" text,
	"product_id" integer NOT NULL,
	"product_name" text NOT NULL,
	"pack_id" integer NOT NULL,
	"pack_label" text NOT NULL,
	"face_value_inr" numeric(20, 2) NOT NULL,
	"price_inr" numeric(20, 2) NOT NULL,
	"provider_cost_inr" numeric(20, 2) NOT NULL,
	"rate_inr" numeric(20, 2) NOT NULL,
	"usdt_amount" numeric(38, 18) NOT NULL,
	"status" "gift_card_order_status" DEFAULT 'PENDING' NOT NULL,
	"error_code" text,
	"secret_ciphertext" text,
	"secret_nonce" text,
	"secret_tag" text,
	"secret_key_id" text,
	"idempotency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gift_card_order_provider_order_id_unique" UNIQUE("provider_order_id")
);
--> statement-breakpoint
ALTER TABLE "gift_card_order" ADD CONSTRAINT "gift_card_order_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_card_order" ADD CONSTRAINT "gift_card_order_account_id_wallet_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."wallet_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gift_card_order_idempotency_key" ON "gift_card_order" USING btree ("idempotency");--> statement-breakpoint
CREATE INDEX "gift_card_order_user_id_created_at_idx" ON "gift_card_order" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "gift_card_order_status_created_at_idx" ON "gift_card_order" USING btree ("status","created_at");