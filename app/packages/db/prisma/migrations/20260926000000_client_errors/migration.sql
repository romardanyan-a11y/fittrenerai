-- Ошибки с телефонов пользователей и падения API: одна строка на отпечаток со счётчиком.
CREATE TABLE "ClientError" (
    "id" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "stack" TEXT,
    "url" TEXT,
    "userAgent" TEXT,
    "build" TEXT,
    "userId" TEXT,
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientError_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ClientError_fingerprint_key" ON "ClientError"("fingerprint");
CREATE INDEX "ClientError_lastSeenAt_idx" ON "ClientError"("lastSeenAt");
