-- Структурированная техника выполнения вместо сплошного текста-полотна:
-- {steps: string[], mistakes: string[], tips: string[], breathing?: string}.
-- description (легаси-текст) остаётся колонкой — фолбэк там, где structured нет.
ALTER TABLE "ExerciseTechniqueMedia" ADD COLUMN "techniqueJson" JSONB;
