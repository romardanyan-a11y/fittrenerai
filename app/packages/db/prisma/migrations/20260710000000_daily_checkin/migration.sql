-- CreateTable
CREATE TABLE "DailyCheckIn" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "sleepQuality" INTEGER NOT NULL,
    "soreness" INTEGER NOT NULL,
    "energy" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DailyCheckIn_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DailyCheckIn_tenantId_clientId_idx" ON "DailyCheckIn"("tenantId", "clientId");

-- CreateIndex
CREATE UNIQUE INDEX "DailyCheckIn_tenantId_clientId_date_key" ON "DailyCheckIn"("tenantId", "clientId", "date");
