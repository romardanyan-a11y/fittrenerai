-- Пара слов тренера о сделанной тренировке («💬» из ленты на «Сегодня»)
ALTER TABLE "Workout" ADD COLUMN "coachComment" TEXT;
ALTER TABLE "Workout" ADD COLUMN "coachCommentedAt" TIMESTAMP(3);
