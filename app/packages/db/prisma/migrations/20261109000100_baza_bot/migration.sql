-- Воронка «БАЗА»: лиды отдельного бота @roma_baza_bot и его настройки. Новые таблицы, старый код их не трогает.
CREATE TABLE "BazaLead" (
    "id" TEXT NOT NULL,
    "tgId" TEXT NOT NULL,
    "firstName" TEXT,
    "username" TEXT,
    "source" TEXT NOT NULL DEFAULT 'direct',
    "level" TEXT,
    "goal" TEXT,
    "step" INTEGER NOT NULL DEFAULT 1,
    "nextAt" TIMESTAMP(3),
    "wantsBookAt" TIMESTAMP(3),
    "boughtAt" TIMESTAMP(3),
    "coachStage" TEXT,
    "coachGoal" TEXT,
    "coachTried" TEXT,
    "coachAt" TIMESTAMP(3),
    "blockedAt" TIMESTAMP(3),
    "stoppedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BazaLead_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BazaLead_tgId_key" ON "BazaLead"("tgId");
CREATE INDEX "BazaLead_nextAt_idx" ON "BazaLead"("nextAt");

CREATE TABLE "BazaSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BazaSetting_pkey" PRIMARY KEY ("key")
);
