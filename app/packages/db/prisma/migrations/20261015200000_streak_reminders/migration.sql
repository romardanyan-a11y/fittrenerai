-- серия активных дней (как в Duolingo): вечернее «серия сгорит» — выключается кнопкой под сообщением
ALTER TABLE "Client" ADD COLUMN "streakReminders" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Client" ADD COLUMN "streakReminderOn" TEXT;
