-- Произвольные зоны замеров: тренер сам решает, что мерить у клиента
-- (плечи, ягодицы, икры…). Стандартные пять полей остаются колонками,
-- значения нестандартных зон живут в JSON.
ALTER TABLE "BodyMeasurement" ADD COLUMN "extra" JSONB;

-- Набор зон настраивается на клиента: [{key,label,unit,step}]. NULL — набор по умолчанию.
ALTER TABLE "Client" ADD COLUMN "measurementZones" JSONB;
