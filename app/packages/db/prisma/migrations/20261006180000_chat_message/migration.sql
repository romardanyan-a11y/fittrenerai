-- Переписка клиента с тренером
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ChatMessage_tenantId_clientId_createdAt_idx" ON "ChatMessage"("tenantId", "clientId", "createdAt");

ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- сообщения тренера клиенту, отправленные раньше из заметок, — в переписку (прочитанными)
INSERT INTO "ChatMessage" ("id", "tenantId", "clientId", "author", "text", "createdAt", "readAt")
SELECT "id", "tenantId", "clientId", 'coach', "text", "createdAt", "createdAt" FROM "ClientNote" WHERE "toClient" = true;
