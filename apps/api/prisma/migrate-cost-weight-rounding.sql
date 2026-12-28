-- Apply before deploying the API that reads cost-table weight rounding.
-- Existing cost tables retain their current calculation until configured.
ALTER TABLE "SupplierCostVersion"
  ADD COLUMN IF NOT EXISTS "weightRoundingStepKg" DECIMAL(12, 3);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'SupplierCostVersion_weightRoundingStepKg_check'
      AND conrelid = '"SupplierCostVersion"'::regclass
  ) THEN
    ALTER TABLE "SupplierCostVersion"
      ADD CONSTRAINT "SupplierCostVersion_weightRoundingStepKg_check"
      CHECK ("weightRoundingStepKg" > 0);
  END IF;
END $$;
