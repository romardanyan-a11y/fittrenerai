-- Незавершённая тренировка: когда было последнее действие и когда бот о ней написал
ALTER TABLE "Workout" ADD COLUMN "lastActiveAt" TIMESTAMP(3);
ALTER TABLE "Workout" ADD COLUMN "unfinishedNoticeAt" TIMESTAMP(3);
