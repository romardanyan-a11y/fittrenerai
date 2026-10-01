-- Отчёт клиента за неделю (weekly check-in) и ответ тренера
CREATE TABLE "WeeklyReport" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "weekStart" TEXT NOT NULL,
    "answers" JSONB NOT NULL,
    "coachReply" TEXT,
    "repliedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WeeklyReport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "WeeklyReport_clientId_weekStart_key" ON "WeeklyReport"("clientId", "weekStart");
CREATE INDEX "WeeklyReport_tenantId_createdAt_idx" ON "WeeklyReport"("tenantId", "createdAt");
ALTER TABLE "WeeklyReport" ADD CONSTRAINT "WeeklyReport_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
