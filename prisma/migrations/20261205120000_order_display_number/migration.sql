-- Fix List 7.3: a short order number for the team (#1042), next to the long Paymob-facing orderNumber.
CREATE SEQUENCE "Order_displayNumber_seq" START WITH 1001;
ALTER TABLE "Order" ADD COLUMN "displayNumber" INTEGER NOT NULL DEFAULT nextval('"Order_displayNumber_seq"');
ALTER SEQUENCE "Order_displayNumber_seq" OWNED BY "Order"."displayNumber";
CREATE UNIQUE INDEX "Order_displayNumber_key" ON "Order"("displayNumber");
