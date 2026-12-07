-- Checkout: optional company, and a separate billing address (Fix List 5.5c/5.5g).
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "shippingCompany" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billingSameAsShipping" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billingCountry" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billingAddressLine1" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billingAddressLine2" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billingCity" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billingRegion" TEXT;
ALTER TABLE "Order" ADD COLUMN IF NOT EXISTS "billingPostalCode" TEXT;
