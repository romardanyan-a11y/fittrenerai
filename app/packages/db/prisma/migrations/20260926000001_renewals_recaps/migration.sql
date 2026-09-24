-- Бот предлагает продление пакета и присылает клиентам итог недели.
ALTER TABLE "CoachProfile" ADD COLUMN "renewalOffers" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "CoachProfile" ADD COLUMN "weeklyRecaps" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ClientPackage" ADD COLUMN "renewalOfferedAt" TIMESTAMP(3);
ALTER TABLE "Client" ADD COLUMN "weeklyRecapSentOn" TEXT;
