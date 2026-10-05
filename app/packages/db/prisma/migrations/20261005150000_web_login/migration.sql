-- Вход на сайт через бота (WebLogin)
CREATE TABLE "WebLogin" (
    "id" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "device" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "telegramUserId" TEXT,
    "displayName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebLogin_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "WebLogin_expiresAt_idx" ON "WebLogin"("expiresAt");
