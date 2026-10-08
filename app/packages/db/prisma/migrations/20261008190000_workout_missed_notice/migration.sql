-- бот наутро спросил про пропущенную самостоятельную тренировку
ALTER TABLE "Workout" ADD COLUMN "missedNoticeAt" TIMESTAMP(3);
