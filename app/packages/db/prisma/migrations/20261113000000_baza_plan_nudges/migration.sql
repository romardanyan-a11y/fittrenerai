-- «Система жима» (13.11.2026): уровень девушек по женской таблице StrengthLog, дожим после бесплатного файла.
ALTER TABLE "BazaPlan" ADD COLUMN "female" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BazaPlan" ADD COLUMN "remindedAt" TIMESTAMP(3);
ALTER TABLE "BazaLead" ADD COLUMN "planNudge" INTEGER NOT NULL DEFAULT 0;
