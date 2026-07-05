-- CreateTable
CREATE TABLE "ExerciseVideo" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "exerciseId" TEXT NOT NULL,
    "telegramFileId" TEXT NOT NULL,
    "telegramUniqueId" TEXT,
    "uploadedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExerciseVideo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExerciseVideo_tenantId_idx" ON "ExerciseVideo"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "ExerciseVideo_tenantId_exerciseId_key" ON "ExerciseVideo"("tenantId", "exerciseId");

