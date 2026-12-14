CREATE TYPE "public"."vault_card_status" AS ENUM('AVAILABLE', 'SOLD', 'VOIDED', 'EXPIRED');--> statement-breakpoint
CREATE TABLE "store_brand" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"colour" text NOT NULL,
	"product_id" integer,
	"low_stock_threshold" integer DEFAULT 5 NOT NULL,
	"low_stock_notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_card" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"face_value_inr" numeric(20, 2) NOT NULL,
	"price_inr" numeric(20, 2) NOT NULL,
	"cost_inr" numeric(20, 2) NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"secret_nonce" text NOT NULL,
	"secret_tag" text NOT NULL,
	"secret_key_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"expires_at" timestamp with time zone,
	"status" "vault_card_status" DEFAULT 'AVAILABLE' NOT NULL,
	"exposed_at" timestamp with time zone,
	"sold_order_id" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" text,
	"batch_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gift_card_order" ALTER COLUMN "product_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "gift_card_order" ALTER COLUMN "pack_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "vault_card" ADD CONSTRAINT "vault_card_brand_id_store_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."store_brand"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_card" ADD CONSTRAINT "vault_card_sold_order_id_gift_card_order_id_fk" FOREIGN KEY ("sold_order_id") REFERENCES "public"."gift_card_order"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "store_brand_slug_key" ON "store_brand" USING btree ("slug");--> statement-breakpoint
CREATE UNIQUE INDEX "vault_card_fingerprint_key" ON "vault_card" USING btree ("fingerprint");--> statement-breakpoint
CREATE INDEX "vault_card_claim_idx" ON "vault_card" USING btree ("brand_id","face_value_inr","status","expires_at");--> statement-breakpoint
CREATE INDEX "vault_card_sold_order_idx" ON "vault_card" USING btree ("sold_order_id");