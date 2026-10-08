-- Абонемент на срок: месяцами или днями, действует до endsAt (владелец 08.10.2026)
ALTER TABLE "ClientPackage" ADD COLUMN "periodMonths" INTEGER;
ALTER TABLE "ClientPackage" ADD COLUMN "periodDays" INTEGER;
ALTER TABLE "ClientPackage" ADD COLUMN "endsAt" TIMESTAMP(3);
ALTER TABLE "PackageInvoice" ADD COLUMN "periodMonths" INTEGER;
ALTER TABLE "PackageInvoice" ADD COLUMN "periodDays" INTEGER;
