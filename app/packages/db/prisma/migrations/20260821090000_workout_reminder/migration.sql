-- Напоминание клиенту о запланированной тренировке: отметка, что оно уже ушло.
ALTER TABLE "Workout" ADD COLUMN "reminderSentAt" TIMESTAMP(3);

-- Выборка рассылки: «запланировано и стартует в ближайшие N минут».
CREATE INDEX "Workout_status_scheduledAt_idx" ON "Workout"("status", "scheduledAt");
