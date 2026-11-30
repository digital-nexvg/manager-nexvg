ALTER TABLE "payments"
ADD COLUMN "structureGroupId" TEXT;

CREATE INDEX "payments_structureGroupId_idx"
ON "payments"("structureGroupId");
