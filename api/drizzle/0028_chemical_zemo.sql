ALTER TABLE "gift_card_order" ADD COLUMN "delivery_type" text;--> statement-breakpoint
-- Backfill what the provider told us at the time and we discarded.
--
-- A sealed secret is proof a code was delivered, whatever the order's
-- `gaming_uid` says — that is exactly the case this column exists for, and
-- the orders that motivated it are `free-fire-diamonds` rows carrying both a
-- player ID and a Google Play code. Everything else that reached COMPLETED
-- with a player ID and no secret really was a direct top-up.
--
-- Orders still in flight are left null: settlement writes the real value when
-- the provider answers, and a guess here would outrank it.
UPDATE "gift_card_order"
   SET "delivery_type" = 'VOUCHER'
 WHERE "delivery_type" IS NULL
   AND "secret_ciphertext" IS NOT NULL;--> statement-breakpoint
UPDATE "gift_card_order"
   SET "delivery_type" = 'DIRECT_TOPUP'
 WHERE "delivery_type" IS NULL
   AND "status" = 'COMPLETED'
   AND "gaming_uid" IS NOT NULL
   AND "secret_ciphertext" IS NULL;
