-- Согласие на обработку сведений о здоровье (152-ФЗ, ст. 10): когда дано и по какой редакции политики
ALTER TABLE "User" ADD COLUMN "healthConsentAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN "healthConsentVersion" TEXT;
