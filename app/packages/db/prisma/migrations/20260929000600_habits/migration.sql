-- «Режим дня»: отметки привычек по дням (сон, белок, вода…) и выбор привычек человека.
CREATE TABLE "ClientHabitDay" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "done" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientHabitDay_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ClientHabitDay_clientId_date_key" ON "ClientHabitDay"("clientId", "date");
CREATE INDEX "ClientHabitDay_tenantId_clientId_idx" ON "ClientHabitDay"("tenantId", "clientId");
ALTER TABLE "ClientHabitDay" ADD CONSTRAINT "ClientHabitDay_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Client" ADD COLUMN "habitsConfig" JSONB;
