-- Дневник питания: приём пищи, порция и источник записи (фото, текст, вручную).
ALTER TABLE "NutritionEntry" ADD COLUMN "meal" TEXT;
ALTER TABLE "NutritionEntry" ADD COLUMN "grams" INTEGER;
ALTER TABLE "NutritionEntry" ADD COLUMN "source" TEXT;
