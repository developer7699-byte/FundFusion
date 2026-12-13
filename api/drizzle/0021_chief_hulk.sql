-- Hand-edited: drizzle-kit generated this as one statement,
--
--   ALTER TABLE "gift_card_order" ADD COLUMN "product_keyword" text NOT NULL;
--
-- which PostgreSQL refuses on a table that already holds rows — there is no
-- default for it to write into them. `fundfusion_test` had a row when this
-- was generated, so CI's first `db:migrate:test` against a reused database
-- would have failed on it.
--
-- Split into add-nullable, backfill, set-not-null. The backfill value is
-- deliberately NOT a keyword the engine will accept: there is no truthful
-- source for an existing row's keyword — `product_name` is our own display
-- string and the provider's catalogue is not reachable from a migration —
-- so an in-flight order written before this column existed is refused by
-- the provider with a 4xx and refunded on the ordinary rejection path,
-- rather than quietly submitted against the wrong product.
ALTER TABLE "gift_card_order" ADD COLUMN "product_keyword" text;--> statement-breakpoint
UPDATE "gift_card_order" SET "product_keyword" = 'unknown' WHERE "product_keyword" IS NULL;--> statement-breakpoint
ALTER TABLE "gift_card_order" ALTER COLUMN "product_keyword" SET NOT NULL;
