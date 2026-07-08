-- CreateTable
CREATE TABLE "ExerciseFavorite" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "exerciseId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExerciseFavorite_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExerciseFavorite_tenantId_idx" ON "ExerciseFavorite"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ExerciseFavorite_tenantId_exerciseId_key" ON "ExerciseFavorite"("tenantId", "exerciseId");
