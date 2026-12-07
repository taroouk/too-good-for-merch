-- Delivery estimate (working days) for the checkout date range (Fix List 5.5f).
ALTER TABLE "StoreSetting" ADD COLUMN IF NOT EXISTS "deliveryMinDays" INTEGER NOT NULL DEFAULT 3;
ALTER TABLE "StoreSetting" ADD COLUMN IF NOT EXISTS "deliveryMaxDays" INTEGER NOT NULL DEFAULT 5;
