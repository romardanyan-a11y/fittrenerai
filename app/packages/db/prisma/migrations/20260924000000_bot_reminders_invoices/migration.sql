-- Утренний план тренеру в Telegram (вкл/выкл + отметка «за сегодня уже ушёл»)
-- и реквизиты для счетов клиентам.
ALTER TABLE "CoachProfile" ADD COLUMN "morningPlan" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "morningPlanSentOn" TEXT,
ADD COLUMN "paymentDetails" TEXT;

-- Напоминание накануне с кнопками «Приду / Перенести» и ответ клиента.
ALTER TABLE "Workout" ADD COLUMN "dayBeforeSentAt" TIMESTAMP(3),
ADD COLUMN "clientResponse" TEXT,
ADD COLUMN "clientRespondedAt" TIMESTAMP(3);

-- Счёт клиенту за пакет: оплата переводом, подтверждение тренером.
CREATE TABLE "PackageInvoice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "totalSessions" INTEGER NOT NULL,
    "priceRub" INTEGER NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'sent',
    "packageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PackageInvoice_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PackageInvoice_tenantId_clientId_status_idx" ON "PackageInvoice"("tenantId", "clientId", "status");

ALTER TABLE "PackageInvoice" ADD CONSTRAINT "PackageInvoice_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
