-- ИИ-генератор v2: силовые клиента (1ПМ по базовым движениям) и параметры
-- составленной программы (срок, цель, от каких цифр посчитаны веса).
ALTER TABLE "Client" ADD COLUMN "strengthBaselines" JSONB;
ALTER TABLE "ClientProgram" ADD COLUMN "meta" JSONB;
