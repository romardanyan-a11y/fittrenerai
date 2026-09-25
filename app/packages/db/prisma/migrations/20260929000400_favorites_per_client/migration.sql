-- Избранное было одно на тенант: клиент, ставя звёздочку в «Базе», правил список
-- тренера (и мог снять тренерские). Теперь у клиента своё избранное (userId), а
-- тренеры тенанта по-прежнему делят общий список (userId = '').
ALTER TABLE "ExerciseFavorite" ADD COLUMN "userId" TEXT NOT NULL DEFAULT '';
DROP INDEX "ExerciseFavorite_tenantId_exerciseId_key";
CREATE UNIQUE INDEX "ExerciseFavorite_tenantId_userId_exerciseId_key" ON "ExerciseFavorite"("tenantId", "userId", "exerciseId");
