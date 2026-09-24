-- «Продлить» нажимается один раз (двойной тап не выставляет два счёта),
-- остаток старого пакета при продлении переносится в новый.
ALTER TABLE "ClientPackage" ADD COLUMN "renewalAcceptedAt" TIMESTAMP(3);
ALTER TABLE "PackageInvoice" ADD COLUMN "carryOver" BOOLEAN NOT NULL DEFAULT false;

-- Давно заканчившиеся пакеты не должны получить предложение в первый же час после
-- выкладки (клиенты, которые уже не ходят): считаем, что им уже предлагали.
UPDATE "ClientPackage" SET "renewalOfferedAt" = NOW()
WHERE "renewalOfferedAt" IS NULL
  AND "totalSessions" - "usedSessions" <= 2
  AND "updatedAt" < NOW() - INTERVAL '7 days';
