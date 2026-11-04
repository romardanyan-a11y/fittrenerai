-- Незавершённая тренировка: запись тренера, начатая самим клиентом, спасается как своя; автосохранение
-- занятие не списывает. Только новые столбцы с умолчанием: старый код их не замечает, у прежних тренировок false.
ALTER TABLE "Workout" ADD COLUMN "startedByClient" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Workout" ADD COLUMN "autoSaved" BOOLEAN NOT NULL DEFAULT false;
