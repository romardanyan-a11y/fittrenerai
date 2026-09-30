-- Поправка весов тренировки на самочувствие дня и восстановление мышц:
-- { pct, reasons, applied, original: {setId: kg}, adjusted: {setId: kg} }
ALTER TABLE "Workout" ADD COLUMN "loadAdjust" JSONB;
