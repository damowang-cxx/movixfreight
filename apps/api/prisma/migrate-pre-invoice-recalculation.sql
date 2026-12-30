-- Estimates before invoice import belong to the order alone.
ALTER TABLE "OrderPriceRecalculation" ALTER COLUMN "reconciliationId" DROP NOT NULL;
