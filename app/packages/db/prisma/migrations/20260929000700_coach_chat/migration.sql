-- ИИ-тренер в чате (для занимающихся сами): переписка человека с ИИ.
CREATE TABLE "CoachChatMessage" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CoachChatMessage_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CoachChatMessage_clientId_createdAt_idx" ON "CoachChatMessage"("clientId", "createdAt");
ALTER TABLE "CoachChatMessage" ADD CONSTRAINT "CoachChatMessage_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
