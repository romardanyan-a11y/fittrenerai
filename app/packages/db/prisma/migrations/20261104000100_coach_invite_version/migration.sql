-- «Сменить ссылку» у тренера: версия входит в подпись приглашения. У всех 0: уже разосланные ссылки
-- продолжают работать, пока тренер сам не сменит.
ALTER TABLE "CoachProfile" ADD COLUMN "inviteVersion" INTEGER NOT NULL DEFAULT 0;
