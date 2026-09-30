-- Реакция тренера на сделанную клиентом тренировку («👏» из ленты на «Сегодня»)
ALTER TABLE "Workout" ADD COLUMN "coachReaction" TEXT;
ALTER TABLE "Workout" ADD COLUMN "coachReactedAt" TIMESTAMP(3);
