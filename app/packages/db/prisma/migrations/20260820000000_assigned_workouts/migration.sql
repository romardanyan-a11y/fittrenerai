-- Дистанционные тренировки: тренер назначает тренировку клиенту, тот выполняет
-- сам со своим таймером. 'inperson' — обычная очная (тренер ведёт), 'online' —
-- клиент ведёт у себя.
ALTER TABLE "Workout" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'inperson';

-- Быстрый поиск назначенных, но ещё не начатых тренировок клиента.
CREATE INDEX "Workout_tenantId_clientId_status_idx" ON "Workout"("tenantId", "clientId", "status");
