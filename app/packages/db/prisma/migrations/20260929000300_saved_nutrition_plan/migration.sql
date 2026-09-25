-- Последний сохранённый AI-план питания клиента (один на клиента).
-- CreateTable
CREATE TABLE "SavedNutritionPlan" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "plan" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedNutritionPlan_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SavedNutritionPlan_clientId_key" ON "SavedNutritionPlan"("clientId");

-- CreateIndex
CREATE INDEX "SavedNutritionPlan_tenantId_idx" ON "SavedNutritionPlan"("tenantId");
