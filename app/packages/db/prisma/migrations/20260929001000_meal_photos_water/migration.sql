-- Фото тарелок, комментарии тренера к приёмам пищи, вода, часовой пояс и вечернее напоминание о еде.
ALTER TABLE "NutritionEntry" ADD COLUMN "photoId" TEXT;

CREATE TABLE "MealPhoto" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "telegramFileId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MealPhoto_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MealPhoto_tenantId_clientId_createdAt_idx" ON "MealPhoto"("tenantId", "clientId", "createdAt");

CREATE TABLE "MealComment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "meal" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MealComment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MealComment_clientId_date_meal_key" ON "MealComment"("clientId", "date", "meal");
CREATE INDEX "MealComment_tenantId_clientId_date_idx" ON "MealComment"("tenantId", "clientId", "date");

ALTER TABLE "ClientHabitDay" ADD COLUMN "water" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Client" ADD COLUMN "timeZone" TEXT;
ALTER TABLE "Client" ADD COLUMN "foodReminders" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Client" ADD COLUMN "foodReminderAt" TIMESTAMP(3);
