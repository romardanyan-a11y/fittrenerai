-- Клиент сам решает, видно ли его имя другим клиентам тренера в лиге недели (по умолчанию — нет)
ALTER TABLE "Client" ADD COLUMN "leagueVisible" BOOLEAN NOT NULL DEFAULT false;
