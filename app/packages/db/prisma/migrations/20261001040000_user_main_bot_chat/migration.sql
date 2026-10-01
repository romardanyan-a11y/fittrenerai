-- Переезд на новый адрес бота: когда человек начал чат с основным ботом
ALTER TABLE "User" ADD COLUMN "mainBotChatAt" TIMESTAMP(3);
