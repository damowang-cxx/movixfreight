-- Apply before deploying the API version that selects 001/002 cost tables.
ALTER TABLE "SupplierCostVersion" ADD COLUMN IF NOT EXISTS "carrierServiceCode" TEXT;
CREATE INDEX IF NOT EXISTS "SupplierCostVersion_supplierConnectionId_carrierServiceCode_idx"
  ON "SupplierCostVersion" ("supplierConnectionId", "carrierServiceCode");
