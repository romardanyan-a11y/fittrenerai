-- Аватарки: telegramPhotoUrl из initData (бесплатно, автоматически), avatarFileId —
-- своя загруженная фотка в Telegram (тот же способ хранения, что фото прогресса).
ALTER TABLE "User" ADD COLUMN "telegramPhotoUrl" TEXT;
ALTER TABLE "User" ADD COLUMN "avatarFileId" TEXT;
ALTER TABLE "Client" ADD COLUMN "avatarFileId" TEXT;
