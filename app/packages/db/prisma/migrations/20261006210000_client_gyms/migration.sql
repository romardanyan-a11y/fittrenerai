-- Залы клиента: веса тренажёров у каждого зала свои
ALTER TABLE "Client" ADD COLUMN "homeGymId" TEXT;
ALTER TABLE "Client" ADD COLUMN "currentGymId" TEXT;
ALTER TABLE "Workout" ADD COLUMN "gymId" TEXT;

CREATE TABLE "ClientGym" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientGym_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClientGym_tenantId_clientId_idx" ON "ClientGym"("tenantId", "clientId");

ALTER TABLE "ClientGym" ADD CONSTRAINT "ClientGym_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
