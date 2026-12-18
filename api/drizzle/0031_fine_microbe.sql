ALTER TYPE "public"."ledger_account_type" ADD VALUE 'TREASURY';--> statement-breakpoint
-- Not part of the TREASURY change. 0030 was hand-rewritten to leave
-- audit_log.display_id nullable (its no-update trigger forbids the backfill the
-- other thirteen tables get), but the snapshot drizzle-kit saved alongside it
-- still records the column as NOT NULL. This resyncs the snapshot; against any
-- database that applied 0030 it is a no-op, because the column was never made
-- NOT NULL there.
ALTER TABLE "audit_log" ALTER COLUMN "display_id" DROP NOT NULL;
