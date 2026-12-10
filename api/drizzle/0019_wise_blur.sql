-- Hand-edited: drizzle-kit generated a plain `ALTER TYPE ... ADD VALUE`
-- for both new labels, but that statement cannot be followed, in the SAME
-- transaction, by anything that uses the new value — Postgres refuses:
--
--   ERROR:  unsafe use of new value "GIFT_CARD" of enum type capability_key
--   HINT:  New enum values must be committed before they can be used.
--
-- drizzle-kit's own `migrate` runs every pending migration file inside ONE
-- transaction (see PgDialect.migrate), not one transaction per file, so
-- splitting the grant INSERT into a second migration file does not avoid
-- this: a fresh database (exactly what CI's postgres service is, every
-- run) would apply 0000-0019 together and hit the identical error the
-- first time this migration's value is used.
--
-- Migration 0002 already solved this for role_name by recreating the type
-- instead of ALTER-ing it in place: CREATE TYPE's labels are available
-- immediately, because they were never "added" to an existing type inside
-- this transaction. The same recreate-and-swap is used here, which also
-- lets the CUSTOMER/GIFT_CARD grant (PRD-equivalent of the role_name
-- re-seed above) land in this same migration instead of a second file.
ALTER TABLE "role_capability" ALTER COLUMN "capability" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "user_capability" ALTER COLUMN "capability" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."capability_key";--> statement-breakpoint
CREATE TYPE "public"."capability_key" AS ENUM('DEPOSIT', 'WITHDRAW', 'SEND', 'P2P_BUY', 'P2P_SELL', 'GIFT_CARD', 'UTILITY');--> statement-breakpoint
ALTER TABLE "role_capability" ALTER COLUMN "capability" SET DATA TYPE "public"."capability_key" USING "capability"::"public"."capability_key";--> statement-breakpoint
ALTER TABLE "user_capability" ALTER COLUMN "capability" SET DATA TYPE "public"."capability_key" USING "capability"::"public"."capability_key";--> statement-breakpoint
-- docs/decisions/2026-12-05-phase-2-store-and-recharge.md: GIFT_CARD is
-- granted to CUSTOMER only. UTILITY is granted to nobody until recharge
-- exists.
INSERT INTO role_capability (role, capability)
SELECT 'CUSTOMER', 'GIFT_CARD'
WHERE NOT EXISTS (
  SELECT 1 FROM role_capability WHERE role = 'CUSTOMER' AND capability = 'GIFT_CARD'
);
