-- Паузы в тренировках клиента [{from, until, reason}]: болел, травма, отпуск — серия недель не сгорает
ALTER TABLE "Client" ADD COLUMN "pauses" JSONB;
