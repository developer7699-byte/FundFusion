-- display_id on the fourteen user-facing tables
-- (docs/decisions/2026-12-18-display-numbers-replace-uuids-on-screen.md).
--
-- Four statements per table, not one, ON PURPOSE. A NOT NULL column added with
-- a VOLATILE default in a single statement forces a full table rewrite and
-- holds ACCESS EXCLUSIVE for its duration. Nullable -> backfill -> NOT NULL ->
-- attach default avoids the rewrite. drizzle-kit generates the one-statement
-- form; it is rewritten here deliberately and must stay rewritten.

ALTER TABLE "user" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "user" SET "display_id" = gen_display_id('USR')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('USR');--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "ledger_transaction" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "ledger_transaction" SET "display_id" = gen_display_id('TXN')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "ledger_transaction" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "ledger_transaction" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('TXN');--> statement-breakpoint
ALTER TABLE "ledger_transaction" ADD CONSTRAINT "ledger_transaction_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "wallet_account" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "wallet_account" SET "display_id" = gen_display_id('ACC')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "wallet_account" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "wallet_account" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('ACC');--> statement-breakpoint
ALTER TABLE "wallet_account" ADD CONSTRAINT "wallet_account_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "deposit" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "deposit" SET "display_id" = gen_display_id('DEP')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "deposit" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "deposit" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('DEP');--> statement-breakpoint
ALTER TABLE "deposit" ADD CONSTRAINT "deposit_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "withdrawal" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "withdrawal" SET "display_id" = gen_display_id('WDR')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "withdrawal" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "withdrawal" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('WDR');--> statement-breakpoint
ALTER TABLE "withdrawal" ADD CONSTRAINT "withdrawal_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "p2p_order" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "p2p_order" SET "display_id" = gen_display_id('ORD')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "p2p_order" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "p2p_order" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('ORD');--> statement-breakpoint
ALTER TABLE "p2p_order" ADD CONSTRAINT "p2p_order_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "payment_method" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "payment_method" SET "display_id" = gen_display_id('PAY')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "payment_method" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_method" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('PAY');--> statement-breakpoint
ALTER TABLE "payment_method" ADD CONSTRAINT "payment_method_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
-- audit_log is the one table that keeps a NULLABLE display_id. Its
-- `audit_log_no_update` trigger refuses every per-row UPDATE, so the backfill
-- the other thirteen tables get cannot run here — and should not: writing a
-- code into a historical audit row rewrites the trail the trigger protects.
-- New rows get a code from the default; older ones stay NULL.
ALTER TABLE "audit_log" ADD COLUMN "display_id" text;--> statement-breakpoint
ALTER TABLE "audit_log" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('AUD');--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "dispute" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "dispute" SET "display_id" = gen_display_id('DSP')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "dispute" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "dispute" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('DSP');--> statement-breakpoint
ALTER TABLE "dispute" ADD CONSTRAINT "dispute_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "notification" SET "display_id" = gen_display_id('NTF')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "notification" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('NTF');--> statement-breakpoint
ALTER TABLE "notification" ADD CONSTRAINT "notification_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "gift_card_order" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "gift_card_order" SET "display_id" = gen_display_id('GFT')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "gift_card_order" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "gift_card_order" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('GFT');--> statement-breakpoint
ALTER TABLE "gift_card_order" ADD CONSTRAINT "gift_card_order_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "gift_card_sourcing" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "gift_card_sourcing" SET "display_id" = gen_display_id('SRC')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "gift_card_sourcing" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "gift_card_sourcing" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('SRC');--> statement-breakpoint
ALTER TABLE "gift_card_sourcing" ADD CONSTRAINT "gift_card_sourcing_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "vault_card" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "vault_card" SET "display_id" = gen_display_id('VLT')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "vault_card" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "vault_card" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('VLT');--> statement-breakpoint
ALTER TABLE "vault_card" ADD CONSTRAINT "vault_card_display_id_unique" UNIQUE("display_id");
--> statement-breakpoint
ALTER TABLE "recharge_order" ADD COLUMN "display_id" text;--> statement-breakpoint
UPDATE "recharge_order" SET "display_id" = gen_display_id('RCH')
  WHERE "display_id" IS NULL;--> statement-breakpoint
ALTER TABLE "recharge_order" ALTER COLUMN "display_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "recharge_order" ALTER COLUMN "display_id"
  SET DEFAULT gen_display_id('RCH');--> statement-breakpoint
ALTER TABLE "recharge_order" ADD CONSTRAINT "recharge_order_display_id_unique" UNIQUE("display_id");
