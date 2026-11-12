-- Персональная «Система жима»: заказы и данные для предложения. Новые поля и таблица, старый код их не трогает.
ALTER TABLE "BazaLead" ADD COLUMN "benchInput" TEXT,
ADD COLUMN "benchTier" TEXT,
ADD COLUMN "levelFileAt" TIMESTAMP(3),
ADD COLUMN "planOfferAt" TIMESTAMP(3);

CREATE TABLE "BazaPlan" (
    "id" TEXT NOT NULL,
    "tgId" TEXT NOT NULL,
    "firstName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "step" TEXT,
    "bw" DOUBLE PRECISION,
    "weight" DOUBLE PRECISION,
    "reps" INTEGER,
    "days" INTEGER,
    "exp" TEXT,
    "weak" TEXT,
    "pain" TEXT,
    "weeks" INTEGER,
    "tier" TEXT,
    "priceRub" INTEGER,
    "paymentId" TEXT,
    "payUrl" TEXT,
    "widgetMsg" INTEGER,
    "gift" BOOLEAN NOT NULL DEFAULT false,
    "paidAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "tries" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BazaPlan_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BazaPlan_paymentId_key" ON "BazaPlan"("paymentId");
CREATE INDEX "BazaPlan_tgId_idx" ON "BazaPlan"("tgId");
CREATE INDEX "BazaPlan_status_idx" ON "BazaPlan"("status");
