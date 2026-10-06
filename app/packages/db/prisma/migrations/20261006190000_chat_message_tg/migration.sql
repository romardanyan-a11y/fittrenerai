-- Ответ на сообщение бота «💬 …» прямо в Telegram попадает в ту же переписку
ALTER TABLE "ChatMessage" ADD COLUMN "tgChatId" TEXT;
ALTER TABLE "ChatMessage" ADD COLUMN "tgMessageId" INTEGER;
CREATE INDEX "ChatMessage_tgChatId_tgMessageId_idx" ON "ChatMessage"("tgChatId", "tgMessageId");
