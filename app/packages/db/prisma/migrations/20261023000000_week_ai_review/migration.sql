-- разбор недели ИИ-тренером для занимающегося сам (Pro): один на неделю
CREATE TABLE "WeekAiReview" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "weekStart" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "model" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WeekAiReview_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WeekAiReview_clientId_weekStart_key" ON "WeekAiReview"("clientId", "weekStart");

ALTER TABLE "WeekAiReview" ADD CONSTRAINT "WeekAiReview_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
