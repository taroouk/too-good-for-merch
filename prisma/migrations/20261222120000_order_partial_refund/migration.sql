-- Partial refunds: how much of the order total has been sent back so far.
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "refundedCents" INTEGER NOT NULL DEFAULT 0;
-- Orders refunded before this column existed were always refunded in full.
UPDATE "Order" SET "refundedCents" = "totalCents" WHERE "paymentStatus" = 'REFUNDED' AND "refundedCents" = 0;
