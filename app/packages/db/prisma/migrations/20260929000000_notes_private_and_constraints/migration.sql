-- Заметки тренера стали личными: клиент видит только то, что тренер явно отправил ему
-- («Сообщение клиенту»). Все прежние записи писались как «видны только вам» — они и
-- остаются личными (false по умолчанию).
ALTER TABLE "ClientNote" ADD COLUMN "toClient" BOOLEAN NOT NULL DEFAULT false;

-- «Ограничения / травмы», которые тренер вписывал в карточку, хранились в Client.notes,
-- а генератор программ и красная карточка в профиле читают ClientConstraint — травмы
-- до ИИ не доходили. Переносим текст в ограничения; Client.notes не трогаем (не теряем данные).
INSERT INTO "ClientConstraint" ("id", "tenantId", "clientId", "type", "description", "active", "createdAt")
SELECT gen_random_uuid()::text, "tenantId", "id", 'limitation', btrim("notes"), true, now()
FROM "Client"
WHERE "notes" IS NOT NULL AND btrim("notes") <> '';
