CREATE TYPE "public"."recharge_order_status" AS ENUM('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED', 'MANUAL_REVIEW');--> statement-breakpoint
CREATE TABLE "recharge_order" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"provider_tx_id" text,
	"operator_ref" text,
	"operator_code" text NOT NULL,
	"operator_name" text NOT NULL,
	"circle_code" text DEFAULT '0' NOT NULL,
	"service_type" text NOT NULL,
	"number" text NOT NULL,
	"amount_inr" numeric(20, 2) NOT NULL,
	"provider_cost_inr" numeric(20, 2),
	"rate_inr" numeric(20, 2) NOT NULL,
	"usdt_amount" numeric(38, 18) NOT NULL,
	"submitted_at" timestamp with time zone,
	"status" "recharge_order_status" DEFAULT 'PENDING' NOT NULL,
	"error_code" text,
	"idempotency" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recharge_order_provider_tx_id_unique" UNIQUE("provider_tx_id")
);
--> statement-breakpoint
ALTER TABLE "recharge_order" ADD CONSTRAINT "recharge_order_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recharge_order" ADD CONSTRAINT "recharge_order_account_id_wallet_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."wallet_account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "recharge_order_idempotency_key" ON "recharge_order" USING btree ("idempotency");--> statement-breakpoint
CREATE INDEX "recharge_order_user_created_idx" ON "recharge_order" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "recharge_order_status_created_idx" ON "recharge_order" USING btree ("status","created_at");--> statement-breakpoint
-- Round `recharge-a1topup-r2` Q9: UTILITY is granted to CUSTOMER and to
-- nobody else. A merchant desk exists to provide liquidity, not to recharge
-- phones. Staff never buy (PRD §9.2). Per-user DENY in CapabilityService
-- already covers a risk hold, so no second mechanism is needed here.
--
-- Guarded the same way 0019 grants GIFT_CARD: the e2e suites TRUNCATE
-- role_capability and rebuild it through V1Service's seed, so this row also
-- lives there. Both are needed — the migration for a real deployment, the
-- seed for a database a test just emptied.
INSERT INTO role_capability (role, capability)
SELECT 'CUSTOMER', 'UTILITY'
WHERE NOT EXISTS (
  SELECT 1 FROM role_capability WHERE role = 'CUSTOMER' AND capability = 'UTILITY'
);
