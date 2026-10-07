-- Автопродление тарифа: напоминание о годовом и попытки списания сохранённым способом оплаты
ALTER TABLE "Subscription" ADD COLUMN "renewNoticeAt" TIMESTAMP(3);
ALTER TABLE "Subscription" ADD COLUMN "renewTries" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Subscription" ADD COLUMN "renewTriedAt" TIMESTAMP(3);
