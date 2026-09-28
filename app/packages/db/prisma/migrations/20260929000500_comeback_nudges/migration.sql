-- «Вернись»: бот зовёт на тренировку того, кто занимается сам и пропал на несколько дней.
-- comebackNudges — выключатель в «Я» (по умолчанию включено), comebackNudgedAt — когда звали
-- в последний раз: не больше двух напоминаний за один перерыв.
ALTER TABLE "CoachProfile" ADD COLUMN "comebackNudges" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Client" ADD COLUMN "comebackNudgedAt" TIMESTAMP(3);
